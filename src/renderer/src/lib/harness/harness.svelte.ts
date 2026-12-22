import { extensions, runExtensionHarness, type ExtensionToolRuntime } from '../extensions/registry';
import { agentFeed } from '../extensions/agentFeed';
import { platform } from '../platform';
import { SvelteSet } from 'svelte/reactivity';
import { getAppState } from '../stores/app.svelte';
import { docToText } from '../editor/markdown';
import { getAiSettings } from './config.svelte';
import { buildSystemPrompt, estimateTokens, today, type AttachedNote } from './context';
import { abortable, closeCalls } from './loop';
import { describeError } from './errors';
import { AbortError, ProviderError, chatCompletion } from './openai';
import { blockedReason, folderPrivacy, isHidden, isLocalOnly } from './privacy';
import {
	prepareDelete,
	prepareEdit,
	prepareWrite,
	type CurrentWriteTarget,
	type PreparedWrite
} from './apply';
import {
	DEVICE_DIR,
	forkTitle,
	hashText,
	notesRead,
	parseSession,
	serializeSession,
	sessionFileName,
	sessionPath,
	sessionToNote,
	SESSIONS_DIR,
	SESSIONS_IGNORE,
	sessionUsage,
	turnsToMessages,
	withDeviceIgnored,
	type Session,
	type Turn
} from './session';
import { cleanChatsFolder, cleanFolder, cleanName, remapPath } from '../../../../shared/paths';
import {
	BUILTIN_SKILLS,
	SEEDED_MARKER,
	SKILLS_DIR,
	loadSkillTree,
	serializeSkill,
	type Skill
} from './skills';
import { canWriteCurrent, toolsForRun, type ToolView, type WriteProposal } from './tools';
import { mapSummary } from './mapTools';
import { prepareMapReview, findMapName, type MapReviewDeps } from './mapReview';
import { reviewProposal, type Approval } from './approval';
import { listMaps, readMap, writeMap, deleteMap, guardMapRead, guardMapWrite } from '../maps/files';
import { parseFrontmatter, str } from './frontmatter';
import { addUsage, runRecord, type ChatUsage, type Usage, type UsageRecord } from './usage';
import { expandMentions, mentionKey, parseMentions, remapKey } from './mentions';
import { fetchPage, webSearch } from './web';
import type { QuestionItem } from './questions';
import {
	OPENCODE,
	OPENCODE_KEY_URL,
	SEARCH_KINDS,
	type ChatMessage,
	type ProviderProfile
} from './types';

/**
 * Harness runtime: tmux-like tabs, one session each. A run builds the system
 * prompt (skill + attached notes) on-device, drives the agent loop, streams
 * text into the transcript, and pauses for questions / write approvals.
 * Every session is mirrored to `.fr5a/sessions/device/<file>.md` after each
 * change. That folder is ignored by Git; only an explicit "Save to notes"
 * creates synced chat content.
 */

export type Entry =
	/** `mark`: history length before this message, so Retry can rewind to it. */
	| { kind: 'you'; text: string; mark?: number }
	/** `usage`: tokens and cost of the run this reply ended (live sessions only). */
	| {
			kind: 'ai';
			text: string;
			streaming: boolean;
			usage?: UsageRecord;
			/** The model's streamed reasoning, shown folded; not saved with the session. */
			reasoning?: string;
			/** How long it reasoned before answering (set once the answer starts). */
			thoughtMs?: number;
	  }
	| {
			kind: 'tool';
			/** The model's call id (live sessions only). */
			id?: string;
			name: string;
			args: string;
			result: string | null;
			/** write_note: the reviewed diff and whether it was applied. */
			write?: Approval & { applied: boolean };
			/** What an extension tool drew in the chat. */
			view?: ToolView;
	  }
	/** `status`: the provider's HTTP status, when there was one. */
	| { kind: 'error'; text: string; status?: number }
	| { kind: 'info'; text: string };

/** A pending ask_user call: one or more questions shown as one card. */
export interface Question {
	items: QuestionItem[];
}

export type { Approval };

const SAVE_DEBOUNCE = 400;
/** A tool result left out after the provider's content filter refused the chat with it. */
const WITHHELD =
	"Withheld: the provider's content filter refused the conversation with this result in it.";
/** Most notes inlined in one request; folder/tag mentions list the rest by id. */
const MAX_INLINE_NOTES = 25;

export class HarnessTab {
	session = $state<Session>() as Session;
	entries = $state<Entry[]>([]);
	/** Unsent composer text belongs to this tab, not the pane. */
	draft = $state('');
	/** Conversation sent to the model (no system message — rebuilt each run). */
	history: ChatMessage[] = [];
	running = $state(false);
	question = $state<Question | null>(null);
	approval = $state<Approval | null>(null);
	/** Attach the open note automatically. */
	useCurrent = $state(true);
	/** Mention keys attached with @: note ids, `@folder/`, `#tag` (see mentions.ts). */
	attached = $state<string[]>([]);
	/** Allow note tools beyond the open/mentioned notes. Per chat and off by default. */
	readAll = $state(false);
	providerId = $state<string | null>(null);
	/** A model picked in the pane for this chat; null = the provider's own. */
	model = $state<string | null>(null);
	skill = $state<string | null>(null);
	/** Working transcript is local-only. False only while migrating legacy sessions. */
	deviceOnly = $state(true);
	/** Decrypted note content entered the chat, so saving it should preserve encryption. */
	sensitive = $state(false);

	private answer: ((a: string[]) => void) | null = null;
	private decide: ((ok: boolean) => void) | null = null;
	private reject: ((e: Error) => void) | null = null;
	ctl: AbortController | null = null;
	/**
	 * The last run broke off (an error, Stop): entries from here on aren't in
	 * `history`, and Retry carries on from there instead of starting over.
	 */
	resumeAt: number | null = null;
	private saveTimer: ReturnType<typeof setTimeout> | null = null;
	/** Session file writes / moves, in order (a move must not race a save). */
	private writing: Promise<void> = Promise.resolve();
	/** Canonical contents already on disk; unchanged saves must not bump its mtime. */
	private savedText: string | null = null;
	/** The note/list snapshot used by a stopped run when Retry resumes it. */
	lastRunContext: RunContext | null = null;

	constructor(
		session: Session,
		history: ChatMessage[] = [],
		deviceOnly = false,
		persisted = false
	) {
		this.session = session;
		this.history = history;
		this.deviceOnly = deviceOnly;
		this.sensitive = session.sensitive ?? (deviceOnly && persisted);
		this.skill = session.skill || null;
		this.providerId = session.provider || null;
		this.model = session.model || null;
		this.attached = session.notes.filter((n) => n !== getAppState().activeId);
		this.readAll = session.readAll ?? false;
		this.entries = session.turns.map((t): Entry =>
			t.role === 'you'
				? { kind: 'you', text: t.text }
				: t.role === 'ai'
					? { kind: 'ai', text: t.text, streaming: false }
					: {
							kind: 'tool',
							name: t.tool ?? 'tool',
							args: '',
							result: t.text,
							...(t.view ? { view: t.view } : {})
						}
		);
		if (persisted) this.savedText = serializeSession(session);
	}

	get title(): string {
		return this.session.title;
	}

	/** Its entry in a session list: the file name, under `device/` when device-only. */
	get key(): string {
		return `${this.deviceOnly ? `${DEVICE_DIR}/` : ''}${this.session.file}`;
	}

	/** Wait for the user to answer an ask_user call (one answer per question). */
	ask(q: Question): Promise<string[]> {
		this.question = q;
		return new Promise((resolve, reject) => {
			this.answer = resolve;
			this.reject = reject;
		});
	}

	reply(answers: string[]): void {
		const a = this.answer;
		this.question = null;
		this.answer = null;
		this.reject = null;
		a?.(answers);
	}

	/** Wait for the user to accept / reject a write. */
	confirm(a: Approval): Promise<boolean> {
		this.approval = a;
		return new Promise((resolve, reject) => {
			this.decide = resolve;
			this.reject = reject;
		});
	}

	settle(ok: boolean): void {
		const d = this.decide;
		this.approval = null;
		this.decide = null;
		this.reject = null;
		d?.(ok);
	}

	stop(): void {
		this.ctl?.abort();
		const r = this.reject;
		this.question = null;
		this.approval = null;
		this.answer = this.decide = this.reject = null;
		r?.(new AbortError());
	}

	/** Replace the last step's tool results (model history and their rows) with a note. */
	withholdResults(): void {
		for (let i = this.history.length - 1; i >= 0; i--) {
			const m = this.history[i];
			if (m.role !== 'tool') break;
			this.history[i] = { ...m, content: WITHHELD };
			for (let k = this.entries.length - 1; k >= 0; k--) {
				const e = this.entries[k];
				if (e.kind === 'tool' && e.id === m.tool_call_id) {
					e.result = WITHHELD;
					break;
				}
			}
		}
	}

	turns(): Turn[] {
		const out: Turn[] = [];
		for (const e of this.entries) {
			if (e.kind === 'you') out.push({ role: 'you', text: e.text });
			else if (e.kind === 'ai' && e.text.trim()) out.push({ role: 'ai', text: e.text });
			else if (e.kind === 'tool' && e.result !== null)
				out.push({
					role: 'tool',
					tool: e.name,
					text: `${e.args}\n\n${e.result}`.trim(),
					...(e.view ? { view: e.view } : {})
				});
		}
		return out;
	}

	/** Debounced mirror of the transcript to `.fr5a/sessions/`. */
	scheduleSave(): void {
		if (this.saveTimer) clearTimeout(this.saveTimer);
		this.saveTimer = setTimeout(() => void this.save(), SAVE_DEBOUNCE);
	}

	async save(): Promise<void> {
		if (this.saveTimer) clearTimeout(this.saveTimer);
		this.saveTimer = null;
		const turns = this.turns();
		if (!turns.length) return;
		this.session.turns = turns;
		this.session.skill = this.skill ?? '';
		this.session.provider = this.providerId ?? '';
		this.session.model = this.model ?? undefined;
		this.session.sensitive = this.sensitive;
		if (this.readAll) this.session.readAll = true;
		else delete this.session.readAll;
		const text = serializeSession($state.snapshot(this.session));
		// Where it goes is decided when the write runs, after any earlier move.
		await this.queue(async () => {
			if (text === this.savedText) return;
			if (this.deviceOnly) await ensureDeviceIgnored();
			await platform.writeMeta(sessionPath(this.session.file, this.deviceOnly), text);
			this.savedText = text;
		});
	}

	/**
	 * Decrypted note text is about to enter the chat. Mark it so an explicit
	 * "Save to notes" preserves encryption. Legacy synced sessions also move local.
	 */
	keepOnDevice(): void {
		this.sensitive = true;
		if (this.deviceOnly) {
			this.scheduleSave();
			return;
		}
		this.deviceOnly = true;
		this.savedText = null;
		const file = this.session.file;
		void this.queue(() => platform.deleteMeta(sessionPath(file, false)));
	}

	private queue(job: () => Promise<void>): Promise<void> {
		this.writing = this.writing
			.then(job)
			.catch((err) => console.error('[harness] session save failed', err));
		return this.writing;
	}
}

interface RunContext {
	current: (CurrentWriteTarget & { content: string; encrypted: boolean }) | null;
	notes: ReturnType<typeof getAppState>['aiNotes'];
	tabIds: string[];
}

/** `sessions/.gitignore` lists the device folder before anything is written there. */
async function ensureDeviceIgnored(): Promise<void> {
	const next = withDeviceIgnored((await platform.readMeta(SESSIONS_IGNORE)) ?? '');
	if (next !== null) await platform.writeMeta(SESSIONS_IGNORE, next);
}

/** Now, as stored in a session's `created`. */
function stamp(): string {
	return new Date().toISOString();
}

function newSession(title = 'New session'): Session {
	return {
		file: sessionFileName(title),
		title,
		created: stamp(),
		provider: '',
		skill: '',
		notes: [],
		turns: [],
		sensitive: false
	};
}

/** A leading `/skill` plus `@note` / `@folder/` / `@#tag` mentions (see mentions.ts). */
export function parseInput(input: string): {
	skill: string | null;
	text: string;
	mentions: string[];
} {
	let text = input.trim();
	let skill: string | null = null;
	const m = /^\/([\w-]+)\s*/.exec(text);
	if (m) {
		skill = m[1];
		text = text.slice(m[0].length);
	}
	return { skill, text, mentions: parseMentions(text).map(mentionKey) };
}

class HarnessState {
	tabs = $state<HarnessTab[]>([]);
	active = $state(0);
	skills = $state.raw<Skill[]>([]);
	private diskSkills: Skill[] = [];
	/** Recent session files, newest first. */
	sessionFiles = $state.raw<string[]>([]);
	sessionsLoading = $state(false);
	sessionsError = $state<string | null>(null);
	ready = $state(false);

	get tab(): HarnessTab | undefined {
		return this.tabs[this.active];
	}

	async init(): Promise<void> {
		if (this.ready) return;
		// Attachments and saved-chat links follow notes / folders that move.
		getAppState().onMoved((from, to) => {
			for (const t of this.tabs) {
				t.attached = t.attached.map((k) => remapKey(k, from, to));
				const saved = t.session.saved && remapPath(t.session.saved, from, to);
				if (saved) {
					t.session.saved = saved;
					t.scheduleSave();
				}
			}
		});
		await getAiSettings().load();
		this.publishLocalRoster();
		// Prices for providers that don't report a cost (models.dev, cached).
		void getAiSettings().loadPrices();
		extensions.subscribe(() => this.syncSkills());
		await this.loadSkills().catch((err) => console.error('[harness] skills', err));
		await this.refreshSessions();
		if (!this.tabs.length) this.newTab();
		this.ready = true;
	}

	/**
	 * Load `.fr5a/skills/` (own files + packs cloned from git). The built-ins
	 * are written once; after that they're ordinary files you can edit/delete.
	 */
	async loadSkills(): Promise<void> {
		if ((await platform.readMeta(SEEDED_MARKER)) === null) {
			const have = await platform.listMeta(SKILLS_DIR).catch(() => [] as string[]);
			await Promise.all(
				BUILTIN_SKILLS.filter((s) => !have.includes(`${s.name}.md`)).map((s) =>
					platform.writeMeta(`${SKILLS_DIR}/${s.name}.md`, serializeSkill(s))
				)
			);
			await platform.writeMeta(SEEDED_MARKER, 'built-in skills seeded\n');
		}
		this.diskSkills = await loadSkillTree({
			list: (rel) => platform.listMeta(rel),
			read: (rel) => platform.readMeta(rel)
		});
		this.syncSkills();
	}

	private syncSkills(): void {
		const modes = extensions.modes();
		this.skills = [
			...this.diskSkills.filter((s) => !modes.some((m) => m.name === s.name)),
			...modes
		];
	}

	newTab(): void {
		const tab = new HarnessTab(newSession(), [], true);
		// Start on the model used last, not the default provider's own.
		const ai = getAiSettings();
		const last = ai.config.lastModel;
		const p = last && ai.config.providers.find((x) => x.id === last.provider);
		if (p && last && ai.usable(p)) {
			tab.providerId = p.id;
			tab.model = last.model === p.model ? null : last.model;
		}
		this.tabs.push(tab);
		this.active = this.tabs.length - 1;
	}

	closeTab(i: number): void {
		const t = this.tabs[i];
		if (!t) return;
		t.stop();
		void t.save();
		this.tabs.splice(i, 1);
		if (!this.tabs.length) this.newTab();
		this.active = Math.min(this.active, this.tabs.length - 1);
	}

	/**
	 * Copy a conversation into a new tab and continue there; the original
	 * session stays as it was. The copy keeps the model history, so it picks
	 * up exactly where the original stopped.
	 */
	fork(tab = this.tab): void {
		if (!tab || tab.running || !tab.entries.length) return;
		void tab.save();
		const title = forkTitle(tab.session.title);
		const source = $state.snapshot(tab.session);
		const copy = new HarnessTab(
			{
				...source,
				file: sessionFileName(title),
				title,
				created: stamp(),
				turns: tab.turns(),
				saved: undefined,
				savedHash: undefined,
				// What the original cost stays with the original.
				usage: undefined
			},
			// Plain JSON messages: a deep copy so the two tabs never share one.
			JSON.parse(JSON.stringify(tab.history)) as ChatMessage[],
			tab.deviceOnly
		);
		// Live entries keep what the files drop (diff cards, retry marks).
		copy.entries = $state.snapshot(tab.entries) as Entry[];
		copy.attached = [...tab.attached];
		copy.useCurrent = tab.useCurrent;
		copy.readAll = tab.readAll;
		copy.skill = tab.skill;
		copy.providerId = tab.providerId;
		copy.model = tab.model;
		copy.resumeAt = tab.resumeAt;
		copy.lastRunContext = tab.lastRunContext;
		this.tabs.splice(this.active + 1, 0, copy);
		this.active += 1;
		void copy.save().then(() => this.refreshSessions());
	}

	/**
	 * Write the chat as a readable note in the workspace (Settings → Chat & AI →
	 * saved chats folder), so it syncs with the notes. Saving again updates
	 * that note — after asking, if it was edited since. Returns a status line.
	 */
	async saveToNotes(tab = this.tab, asNew = false): Promise<string> {
		if (!tab) return '';
		const app = getAppState();
		const ai = getAiSettings();
		const turns = tab.turns();
		if (!turns.length) throw new Error('Nothing to save yet.');
		await tab.save();
		const session = { ...$state.snapshot(tab.session), turns };
		const provider = this.providerFor(tab);
		// A local-only chat that read notes hidden from cloud AI stays hidden.
		const touched = [...session.notes, ...notesRead(turns)];
		const local =
			!!provider?.local &&
			touched.some((id) => {
				const n = app.notes.find((x) => x.id === id);
				return !!n && app.hiddenFromAi(n);
			});
		const text = sessionToNote(session, {
			provider: provider ? `${provider.name} (${provider.model})` : '',
			local
		});

		const existing = asNew ? undefined : app.notes.find((n) => n.id === tab.session.saved);
		const folder = cleanChatsFolder(ai.config.chatsFolder ?? '');
		// A chat that read encrypted notes is saved encrypted, as is one going into an encrypted folder.
		const seal =
			!!app.vault?.hasKey &&
			(tab.sensitive || existing?.encrypted || (!existing && app.sealsNew(folder)));
		if (tab.sensitive && !seal) {
			const ok = await app.confirm({
				title: 'Save as plain text?',
				body: 'This chat read private or encrypted notes. The note is saved as plain text and syncs like any other.',
				confirm: 'Save'
			});
			if (!ok) return '';
		}
		const body = seal ? await app.vault!.encrypt(text) : text;
		let id: string;
		if (existing) {
			id = existing.id;
			if (id === app.activeId) await app.flush();
			const current = await platform.readNote(id);
			if (current === text) return `${id} is up to date`;
			if (tab.session.savedHash && hashText(current) !== tab.session.savedHash) {
				const ok = await app.confirm({
					title: 'Replace your edits?',
					body: `“${existing.title}” was edited after the chat was saved. Updating it replaces those edits with the whole chat. Cancel, then “Save as new note” to keep both.`,
					confirm: 'Replace',
					danger: true
				});
				if (!ok) return '';
			}
			await platform.writeNote(id, body);
			if (id === app.activeId) await app.reloadFromDisk();
		} else {
			const meta = await platform.createNote(cleanName(session.title) || 'AI chat', folder, body);
			id = meta.id;
		}
		tab.session.saved = id;
		tab.session.savedHash = hashText(text);
		await tab.save();
		await app.refresh();
		return existing ? `Updated ${id}` : `Saved to ${id}`;
	}

	/** Open a session by its list key (`<file>` or `device/<file>`). */
	async openSession(key: string): Promise<void> {
		const open = this.tabs.findIndex((t) => t.key === key);
		if (open !== -1) {
			this.active = open;
			return;
		}
		const text = await platform.readMeta(`${SESSIONS_DIR}/${key}`);
		if (text === null) return;
		const deviceOnly = key.startsWith(`${DEVICE_DIR}/`);
		const session = parseSession(key.slice(deviceOnly ? DEVICE_DIR.length + 1 : 0), text);
		const tab = new HarnessTab(session, turnsToMessages(session.turns), deviceOnly, true);
		// Reuse an untouched blank tab rather than piling up empties.
		if (this.tab && !this.tab.entries.length && !this.tab.running) this.tabs[this.active] = tab;
		else {
			this.tabs.push(tab);
			this.active = this.tabs.length - 1;
		}
	}

	/** Usage of every chat (open tabs as they are now), for the Usage window. */
	async loadUsage(): Promise<ChatUsage[]> {
		await this.refreshSessions();
		const chats = await Promise.all(
			this.sessionFiles.map(async (file): Promise<ChatUsage | null> => {
				const text = await platform.readMeta(`${SESSIONS_DIR}/${file}`).catch(() => null);
				if (!text) return null;
				const { data } = parseFrontmatter(text);
				return {
					file,
					title: str(data.title) || file.replace(/\.md$/, ''),
					records: sessionUsage(data.usage)
				};
			})
		);
		const out = chats.filter((c): c is ChatUsage => c !== null);
		for (const t of this.tabs) {
			const live = { file: t.key, title: t.title, records: t.session.usage ?? [] };
			const i = out.findIndex((c) => c.file === live.file);
			if (i === -1) out.push(live);
			else out[i] = live;
		}
		return out;
	}

	async deleteSession(key: string): Promise<void> {
		await platform.deleteMeta(`${SESSIONS_DIR}/${key}`);
		this.sessionFiles = this.sessionFiles.filter((f) => f !== key);
	}

	async refreshSessions(): Promise<void> {
		this.sessionsLoading = true;
		try {
			await ensureDeviceIgnored();
			const [synced, initialDevice] = await Promise.all([
				platform.listMeta(SESSIONS_DIR),
				platform.listMeta(`${SESSIONS_DIR}/${DEVICE_DIR}`).catch(() => [] as string[])
			]);
			const md = (f: string) => f.endsWith('.md');
			// Older versions wrote ordinary working sessions into Git. Move each one
			// behind the ignore boundary; a later sync records only their deletion.
			const device = initialDevice.filter(md);
			for (const file of synced.filter(md)) {
				const text = await platform.readMeta(`${SESSIONS_DIR}/${file}`);
				if (text === null) continue;
				let local = file;
				for (let n = 2; device.includes(local); n++)
					local = file.replace(/\.md$/, `-local-${n}.md`);
				await platform.writeMeta(sessionPath(local, true), text);
				await platform.deleteMeta(sessionPath(file, false));
				device.push(local);
			}
			this.sessionFiles = device
				.sort()
				.reverse()
				.map((f) => `${DEVICE_DIR}/${f}`);
			this.sessionsError = null;
		} catch (err) {
			// A missing folder just means no sessions yet.
			const msg = err instanceof Error ? err.message : String(err);
			if (/ENOENT|not exist|no such/i.test(msg)) {
				this.sessionFiles = [];
				this.sessionsError = null;
			} else this.sessionsError = msg;
		} finally {
			this.sessionsLoading = false;
		}
	}

	skill(name: string | null): Skill | null {
		return name ? (this.skills.find((s) => s.name === name) ?? null) : null;
	}

	/** The provider a tab will use: its pick, else the skill's, else the default (with the tab's model). */
	providerFor(tab: HarnessTab): ProviderProfile | null {
		const ai = getAiSettings();
		const p = ai.provider(tab.providerId ?? (this.skill(tab.skill)?.provider || null));
		// The model was picked with its provider: not carried over to another.
		return p && ai.withModel(p, p.id === tab.providerId ? tab.model : null);
	}

	/** Notes that will be inlined on the next send (open note first, folders/tags expanded). */
	context(tab: HarnessTab) {
		const app = getAppState();
		// Encrypted notes only while unlocked and allowed (`app.aiNotes`); see `keepOnDevice`.
		const first = tab.useCurrent && app.aiActiveId ? [app.aiActiveId] : [];
		return expandMentions(tab.attached, app.aiNotes, first, MAX_INLINE_NOTES, app.tabIds);
	}

	private captureRunContext(): RunContext {
		const app = getAppState();
		const hasCurrent = !app.aiBlocksActive && (!!app.activeId || app.draft);
		return {
			current: hasCurrent
				? {
						id: app.activeId,
						editorSession: app.editorSession,
						content: app.editor ? docToText(app.editor) : app.activeContent,
						encrypted: app.activeEncrypted
					}
				: null,
			notes: [...app.aiNotes],
			tabIds: [...app.tabIds]
		};
	}

	private async gatherNotes(
		tab: HarnessTab,
		profile: ProviderProfile,
		run: RunContext
	): Promise<AttachedNote[]> {
		const ai = getAiSettings();
		const first = tab.useCurrent && run.current?.id ? [run.current.id] : [];
		const ctx = expandMentions(tab.attached, run.notes, first, MAX_INLINE_NOTES, run.tabIds);
		if (ctx.missing.length) throw new Error(`Nothing matches ${ctx.missing.join(', ')}.`);
		const notes: AttachedNote[] = [];
		const skipped: string[] = [];
		const explicit = [
			...tab.attached,
			...(tab.useCurrent && run.current?.id ? [run.current.id] : [])
		];
		for (const id of ctx.ids) {
			const content = id === run.current?.id ? run.current.content : await platform.readNote(id);
			const meta = run.notes.find((n) => n.id === id);
			const why =
				!profile.local && meta && isHidden(meta, ai.config.localOnlyFolders)
					? `"${id}" is hidden from cloud AI and ${profile.name} is not a local provider.`
					: blockedReason(id, content, profile, ai.config);
			// A note named on its own is an error; one swept in by a folder/tag is just left out.
			if (why && explicit.includes(id))
				throw new Error(`${why} Pick a local provider or detach it.`);
			if (why) skipped.push(id);
			else {
				if (run.notes.find((n) => n.id === id)?.encrypted || getAppState().aiKeepsOnDevice(id))
					tab.keepOnDevice();
				notes.push({ id, content });
			}
		}
		// Folder / tag mentions also get an index, so the model can read_note the rest.
		for (const g of ctx.groups) {
			const listed = g.ids.filter(
				(id) =>
					!skipped.includes(id) &&
					(profile.local ||
						!isHidden(
							run.notes.find((n) => n.id === id)!,
							ai.config.localOnlyFolders
						))
			);
			notes.push({
				id: `index of ${g.key}`,
				content: `${listed.length} notes match ${g.key}:\n${listed.map((id) => `- ${id}`).join('\n')}`
			});
		}
		if (ctx.omitted || skipped.length)
			tab.entries.push({
				kind: 'info',
				text: [
					ctx.omitted
						? `${ctx.omitted} more notes listed but not inlined (the model can read them).`
						: '',
					skipped.length
						? `${skipped.length} ${skipped.length === 1 ? 'note' : 'notes'} hidden from cloud AI left out for ${profile.name}.`
						: ''
				]
					.filter(Boolean)
					.join(' ')
			});
		// An unsaved draft is still "the open note".
		if (tab.useCurrent && run.current?.id === null) {
			if (run.current.encrypted || getAppState().aiKeepsOnDevice(null)) tab.keepOnDevice();
			notes.unshift({ id: '(unsaved draft)', content: run.current.content });
		}
		return notes;
	}

	/** Rough size of what the next request would carry. */
	estimate(tab: HarnessTab): number {
		const app = getAppState();
		let n = estimateTokens(
			tab.history.map((m) => ('content' in m ? (m.content ?? '') : '')).join('\n')
		);
		if (tab.useCurrent && !app.aiBlocksActive) n += estimateTokens(app.activeContent);
		return n;
	}

	async send(input: string, tab = this.tab): Promise<void> {
		if (!tab || tab.running) return;
		const { skill: skillName, text, mentions } = parseInput(input);

		if (skillName) {
			if (!this.skill(skillName)) {
				tab.entries.push({ kind: 'error', text: `No skill “/${skillName}”.` });
				return;
			}
			tab.skill = skillName;
		}
		for (const key of mentions) if (!tab.attached.includes(key)) tab.attached.push(key);
		const skill = this.skill(tab.skill);
		const userText = text || (skill ? `Run /${skill.name} on the attached note.` : '');
		if (!userText) return;

		const profile = this.providerFor(tab);
		if (!profile) {
			tab.entries.push({
				kind: 'error',
				text: 'Add an AI provider in Settings → Chat & AI first.'
			});
			return;
		}
		if (tab.providerId) getAiSettings().rememberModel(tab.providerId, tab.model);

		const run = this.captureRunContext();
		tab.lastRunContext = run;
		if (!tab.history.length && tab.session.title === 'New session') {
			const base = skill
				? `${skill.name} ${run.notes.find((n) => n.id === run.current?.id)?.title ?? ''}`
				: userText;
			tab.session.title = base.trim().split('\n')[0].slice(0, 60) || 'Session';
			tab.session.file = sessionFileName(tab.session.title);
		}

		tab.entries.push({ kind: 'you', text: input.trim(), mark: tab.history.length });
		await this.run(tab, profile, userText, run);
	}

	/** Publish usable local/BYOK providers to the extension agent feed. */
	private publishLocalRoster(activeProviderId?: string, activeSkill?: Skill | null): void {
		const ai = getAiSettings();
		const usable = ai.config.providers.filter((p) => ai.usable(p));
		agentFeed.setRoster(
			'local',
			usable.map((p) => {
				const skill = p.id === activeProviderId ? activeSkill : null;
				return {
					id: `local:${p.id}`,
					name: skill ? `${p.name} (/${skill.name})` : p.name,
					role: skill
						? skill.description || skill.name
						: p.local
							? 'Local hardware model'
							: 'BYOK assistant',
					instructions: skill?.prompt || undefined,
					tools: skill?.tools ? [...skill.tools] : undefined,
					model: p.model,
					source: 'local' as const
				};
			})
		);
	}

	/**
	 * One run of the agent loop. With `userText` it starts a new turn; with
	 * null it carries on one that broke off, from its last finished tool call.
	 */
	private async run(
		tab: HarnessTab,
		profile: ProviderProfile,
		userText: string | null,
		run: RunContext
	): Promise<void> {
		const ai = getAiSettings();
		const skill = this.skill(tab.skill);
		this.publishLocalRoster(profile.id, skill);
		const runStart = tab.entries.length;
		/** Entries up to here are in the model history (see `resumeAt`). */
		let settled = runStart;
		/** Set once the history is handed to the loop: a failure after that can be resumed. */
		let messages: ChatMessage[] | null = null;
		/** Tokens of every model call in this run (tool steps included). */
		let used: Usage | null = null;
		tab.running = true;
		tab.resumeAt = null;
		tab.ctl = new AbortController();
		const signal = tab.ctl.signal;
		// Stable per chat and opaque (OpenCode routes and caches by it).
		const chatId = `fr5a-${hashText(tab.session.created || tab.session.file)}`;
		const feedAgentId = `local:${profile.id}`;
		const feedAgentName = skill ? `${profile.name} (/${skill.name})` : profile.name;
		let feedRunStatus = 'done';
		let lastDeltaEmit = 0;
		agentFeed.emit({
			kind: 'run.started',
			runId: chatId,
			agentId: feedAgentId,
			agentName: feedAgentName,
			text: (userText ?? tab.session.title ?? '').slice(0, 120),
			at: Date.now()
		});

		// Stream batching: one DOM update per frame, not per token.
		let current: Extract<Entry, { kind: 'ai' }> | null = null;
		let pending = '';
		let pendingThought = '';
		/** When the current request's reasoning began (0 = none yet). */
		let thinkStart = 0;
		let frame = 0;
		const flush = () => {
			frame = 0;
			if (current && pendingThought) current.reasoning = (current.reasoning ?? '') + pendingThought;
			if (current && pending) current.text += pending;
			pending = '';
			pendingThought = '';
		};
		/** Fixes the reasoning time once the answer (or the step) starts. */
		const endThinking = () => {
			if (current && thinkStart && current.thoughtMs === undefined)
				current.thoughtMs = Date.now() - thinkStart;
		};
		/** An entry with neither answer nor reasoning is dropped (a tools-only step). */
		const settleAi = (c: Extract<Entry, { kind: 'ai' }>) => {
			c.streaming = false;
			if (!c.text.trim() && !c.reasoning?.trim()) tab.entries.splice(tab.entries.indexOf(c), 1);
		};
		const startAi = () => {
			thinkStart = 0;
			tab.entries.push({ kind: 'ai', text: '', streaming: true });
			current = tab.entries[tab.entries.length - 1] as Extract<Entry, { kind: 'ai' }>;
		};

		try {
			const [notes, apiKey, searchKey] = await abortable(
				Promise.all([
					this.gatherNotes(tab, profile, run),
					ai.apiKey(profile.id),
					ai.searchKey(ai.config.search?.kind)
				]),
				signal
			);
			if (!apiKey && !profile.local && !extensions.adapter(profile.id)?.ownsAuthentication)
				throw new Error(
					profile.id === OPENCODE.id
						? `${profile.name} needs an API key: get one at ${OPENCODE_KEY_URL}, then paste it in Settings → Chat & AI.`
						: `${profile.name} has no API key. Add it in Settings → Chat & AI → Edit, or mark the provider as local.`
				);
			tab.session.notes = [
				...(run.current?.id && tab.useCurrent ? [run.current.id] : []),
				...tab.attached
			];
			const search = ai.config.search;
			const searchReady =
				!!search &&
				(!SEARCH_KINDS.find((kind) => kind.kind === search.kind)?.needsKey || !!searchKey?.trim());
			const first = tab.useCurrent && run.current?.id ? [run.current.id] : [];
			const mentioned = expandMentions(
				tab.attached,
				run.notes,
				first,
				MAX_INLINE_NOTES,
				run.tabIds
			);
			const allowedNoteIds = new SvelteSet([
				...mentioned.ids,
				...mentioned.groups.flatMap((group) => group.ids)
			]);
			const ext: ExtensionToolRuntime = {
				forTool: (toolName: string) => ({
					localProvider: profile.local,
					aiReadsEncrypted: getAppState().aiReadsEncrypted,
					canAccessFolder: (path: string): string | null => {
						const clean = cleanFolder(path);
						if (!profile.local && folderPrivacy(clean, ai.config.localOnlyFolders) !== null) {
							return `"${clean}" is hidden from cloud AI. Switch to a local provider to access it.`;
						}
						const app = getAppState();
						if (
							app.aiBlockedFolders.some((f) => clean === f || clean.startsWith(`${f}/`)) ||
							app.aiBlockedPath(clean)
						) {
							return `"${clean}" is kept out of AI chats by its extension.`;
						}
						if (app.folderEncrypted(clean)) {
							if (app.settings.encryption && !app.vault?.unlocked) {
								return `"${clean}" is encrypted and the vault is locked. Unlock encrypted notes first.`;
							}
							if (!app.aiReadsEncrypted) {
								return `"${clean}" is encrypted and AI access to encrypted notes is off.`;
							}
						}
						return null;
					},
					markSensitive: () => tab.keepOnDevice(),
					propose: (p) =>
						this.reviewChange(
							tab,
							toolName,
							'ext-action',
							async () => ({
								label: p.label,
								summary: p.summary,
								before: p.before ?? '',
								after: p.after ?? '',
								apply: () => p.apply()
							}),
							signal
						)
				})
			};
			const tools = toolsForRun(skill, {
				profile,
				config: ai.config,
				notes: () => run.notes,
				allowedNoteIds: tab.readAll ? null : allowedNoteIds,
				readNote: (id) => {
					if (run.notes.find((n) => n.id === id)?.encrypted || getAppState().aiKeepsOnDevice(id))
						tab.keepOnDevice();
					return id === run.current?.id
						? Promise.resolve(run.current.content)
						: platform.readNote(id);
				},
				ask: async (items) => {
					agentFeed.emit({
						kind: 'question.asked',
						runId: chatId,
						agentId: feedAgentId,
						agentName: feedAgentName,
						text: items[0]?.question?.slice(0, 120),
						at: Date.now()
					});
					try {
						return await tab.ask({ items });
					} finally {
						agentFeed.emit({
							kind: 'question.answered',
							runId: chatId,
							agentId: feedAgentId,
							agentName: feedAgentName,
							at: Date.now()
						});
					}
				},
				proposeWrite: (p) =>
					p.target === 'current' && !canWriteCurrent(tab.useCurrent, run.current)
						? Promise.resolve('Cannot change the current note: it was not attached to this chat.')
						: this.reviewWrite(tab, p, run.current, signal),
				proposeEdit: (p) =>
					p.target === 'current' && !canWriteCurrent(tab.useCurrent, run.current)
						? Promise.resolve('Cannot change the current note: it was not attached to this chat.')
						: this.reviewChange(
								tab,
								'edit_note',
								'edit',
								() =>
									prepareEdit({
										...p,
										target: p.target === 'current' ? (run.current?.id ?? '') : p.target
									}),
								signal
							),
				proposeDelete: (id) =>
					this.reviewChange(tab, 'delete_note', 'delete', () => prepareDelete(id), signal),
				maps: getAppState().settings.mindMaps
					? {
							list: () =>
								getAppState().settings.mindMaps
									? listMaps()
									: Promise.reject(new Error('Mind maps are disabled.')),
							read: async (name) => {
								const app = getAppState();
								if (!app.settings.mindMaps) return 'Map operation failed: Mind maps are disabled.';
								// Resolve the name as it exists on disk, like edit_map does.
								const target = findMapName(await listMaps(), name);
								if (!target) return `No map called “${name}”.`;
								await guardMapRead(target);
								const text = await readMap(target);
								return text === null
									? `No map called “${name}”.`
									: mapSummary(target, text, app.notes, {
											// A link is not a new chat permission: unmentioned titles stay hidden.
											allowedIds: tab.readAll ? null : allowedNoteIds,
											hidden: (file, n) =>
												app.aiBlockedNote(file) ||
												(!profile.local &&
													(n
														? isHidden(n, ai.config.localOnlyFolders)
														: isLocalOnly(file, null, ai.config))),
											encryptedReadable: app.aiReadsEncrypted
										});
							},
							create: (name, patch) => this.reviewMap(tab, 'create_map', name, patch, signal),
							edit: (name, patch) => this.reviewMap(tab, 'edit_map', name, patch, signal),
							delete: (name) => this.reviewMap(tab, 'delete_map', name, undefined, signal)
						}
					: undefined,
				search:
					searchReady && search ? (q) => webSearch(platform, search, searchKey, q) : undefined,
				fetchPage: search ? (url) => fetchPage(platform, url) : undefined,
				ext
			});
			const system = buildSystemPrompt({
				skillPrompt: skill?.prompt,
				notes,
				noteBudget: Math.floor(profile.contextTokens * 0.5),
				readAll: tab.readAll,
				tools,
				currentNoteAttached: tab.useCurrent && !!run.current,
				localProvider: profile.local,
				today: today(),
				extensionDocs: extensions.agentDocs()
			});
			// A new message answers calls a stopped run left open (the API wants one result each).
			if (userText !== null)
				tab.history = [...closeCalls(tab.history), { role: 'user', content: userText }];
			messages = [{ role: 'system', content: system }, ...tab.history];

			const outcome = await runExtensionHarness({
				profile,
				messages,
				tools,
				maxSteps: ai.config.maxSteps,
				signal,
				complete: async (req) => {
					startAi();
					const adapter = extensions.adapter(profile.id);
					const res = adapter
						? await adapter.complete(req)
						: await chatCompletion(platform, {
								...req,
								profile,
								apiKey,
								session: chatId,
								client: `fr5a/${__APP_VERSION__}`
							});
					if (res.usage) used = addUsage(used, res.usage);
					return res;
				},
				onDelta: (t) => {
					// A request that outlives Stop may still stream a little.
					if (signal.aborted) return;
					endThinking();
					pending += t;
					if (!frame) frame = requestAnimationFrame(flush);
					const now = Date.now();
					if (now - lastDeltaEmit >= 250) {
						lastDeltaEmit = now;
						agentFeed.emit({
							kind: 'text.delta',
							runId: chatId,
							agentId: feedAgentId,
							agentName: feedAgentName,
							text: t.slice(0, 60),
							at: now
						});
					}
				},
				onReasoning: (t) => {
					if (signal.aborted) return;
					thinkStart ||= Date.now();
					pendingThought += t;
					if (!frame) frame = requestAnimationFrame(flush);
				},
				onAssistant: (content) => {
					cancelAnimationFrame(frame);
					if (current && pendingThought)
						current.reasoning = (current.reasoning ?? '') + pendingThought;
					frame = 0;
					endThinking();
					if (current) {
						current.text = content;
						settleAi(current);
					}
					pending = '';
					pendingThought = '';
					current = null;
					settled = tab.entries.length;
					tab.scheduleSave();
				},
				onToolStart: (call) => {
					tab.entries.push({
						kind: 'tool',
						id: call.id,
						name: call.name,
						args: call.arguments,
						result: null
					});
					agentFeed.emit({
						kind: 'tool.started',
						runId: chatId,
						agentId: feedAgentId,
						agentName: feedAgentName,
						tool: call.name,
						at: Date.now()
					});
				},
				onToolResult: (call, result, view) => {
					for (let i = tab.entries.length - 1; i >= 0; i--) {
						const e = tab.entries[i];
						if (e.kind === 'tool' && e.id === call.id && e.result === null) {
							e.result = result;
							if (view) e.view = view;
							break;
						}
					}
					settled = tab.entries.length;
					tab.scheduleSave();
					agentFeed.emit({
						kind: 'tool.finished',
						runId: chatId,
						agentId: feedAgentId,
						agentName: feedAgentName,
						tool: call.name,
						text: result.slice(0, 120),
						at: Date.now()
					});
				}
			});
			tab.history = messages.slice(1);
			if (outcome === 'max-steps')
				tab.entries.push({
					kind: 'info',
					text: `Stopped after ${ai.config.maxSteps} steps. Send “continue” to keep going.`
				});
		} catch (err) {
			cancelAnimationFrame(frame);
			const c = current as Extract<Entry, { kind: 'ai' }> | null;
			if (c) {
				endThinking();
				settleAi(c);
			}
			// Keep what finished (answers, tool results) so Retry carries on from there.
			if (messages) tab.history = messages.slice(1);
			if (messages || userText === null) tab.resumeAt = Math.min(settled, tab.entries.length);
			if (err instanceof AbortError) {
				feedRunStatus = 'cancelled';
				tab.entries.push({ kind: 'info', text: 'Stopped.' });
			} else {
				feedRunStatus = 'failed';
				tab.entries.push({
					kind: 'error',
					text: err instanceof Error ? err.message : String(err),
					...(err instanceof ProviderError && err.status ? { status: err.status } : {})
				});
			}
		} finally {
			agentFeed.emit({
				kind: 'run.finished',
				runId: chatId,
				agentId: feedAgentId,
				agentName: feedAgentName,
				status: feedRunStatus,
				at: Date.now()
			});
			for (const e of tab.entries)
				if (e.kind === 'tool' && e.result === null) e.result = '(cancelled)';
			tab.running = false;
			tab.ctl = null;
			// Calls that finished cost money even when the run failed or was stopped.
			if (used) {
				const record = runRecord(used, profile, ai.priced(profile.id, profile.model));
				tab.session.usage = [...(tab.session.usage ?? []), record];
				for (let i = tab.entries.length - 1; i >= runStart; i--) {
					const e = tab.entries[i];
					if (e.kind === 'ai') {
						e.usage = record;
						break;
					}
				}
			}
			await tab.save();
			void this.refreshSessions();
		}
	}

	/**
	 * Retry. A run that broke off (a network or provider error, Stop) carries
	 * on from its last finished tool call, so answers already given stay; a
	 * question or change it was waiting on comes back. After a finished reply,
	 * the last message runs again for a fresh answer.
	 */
	async retry(tab = this.tab): Promise<void> {
		if (!tab || tab.running) return;
		if (tab.resumeAt !== null) {
			const profile = this.providerFor(tab);
			if (!profile) {
				tab.entries.push({
					kind: 'error',
					text: 'Add an AI provider in Settings → Chat & AI first.'
				});
				return;
			}
			const last = tab.entries[tab.entries.length - 1];
			// Sending the same thing again would trip the same filter: leave the latest results out.
			const filtered =
				last?.kind === 'error' && describeError(last.text, last.status).kind === 'content';
			// The error / "Stopped." note and whatever the history doesn't have (a cut-off reply).
			tab.entries.splice(tab.resumeAt);
			if (filtered) tab.withholdResults();
			const run = tab.lastRunContext ?? this.captureRunContext();
			tab.lastRunContext = run;
			await this.run(tab, profile, null, run);
			return;
		}
		let i = tab.entries.length - 1;
		while (i >= 0 && tab.entries[i].kind !== 'you') i--;
		if (i < 0) return;
		const you = tab.entries[i] as Extract<Entry, { kind: 'you' }>;
		let mark = you.mark;
		if (mark === undefined) {
			// Reopened sessions carry no marks: rewind to the last user message.
			mark = tab.history.length;
			while (mark > 0 && tab.history[mark - 1].role !== 'user') mark--;
			mark = Math.max(0, mark - 1);
		}
		tab.entries.splice(i);
		tab.history = tab.history.slice(0, mark);
		await this.send(you.text, tab);
	}

	/** write_note: show the diff card, apply on approval. */
	private async reviewWrite(
		tab: HarnessTab,
		p: WriteProposal,
		current: CurrentWriteTarget | null,
		signal?: AbortSignal
	): Promise<string> {
		return this.reviewChange(tab, 'write_note', p.mode, () => prepareWrite(p, current), signal);
	}

	private async reviewMap(
		tab: HarnessTab,
		tool: 'create_map' | 'edit_map' | 'delete_map',
		name: string,
		patch: unknown,
		signal?: AbortSignal
	): Promise<string> {
		const app = getAppState();
		const mode =
			tool === 'create_map' ? 'create-map' : tool === 'edit_map' ? 'edit-map' : 'delete-map';
		const deps: MapReviewDeps = {
			enabled: () => getAppState().settings.mindMaps,
			notes: () => getAppState().notes,
			list: listMaps,
			read: readMap,
			write: writeMap,
			remove: deleteMap,
			guard: guardMapWrite,
			confirmDelete: async (target, abort) => {
				const decision = app.confirm({
					title: 'Delete mind map permanently?',
					body: `“${target}” will be deleted. Linked notes are not deleted.`,
					confirm: 'Delete map',
					danger: true
				});
				const request = app.confirmRequest;
				const cancel = () => {
					if (request && app.confirmRequest === request) app.answerConfirm(false);
				};
				abort?.addEventListener('abort', cancel, { once: true });
				try {
					if (abort?.aborted) cancel();
					return await decision;
				} finally {
					abort?.removeEventListener('abort', cancel);
				}
			},
			forgot: (target) => app.forgotMindMap(target),
			changed: () => app.mapSyncVersion++
		};
		return this.reviewChange(
			tab,
			tool,
			mode,
			() => prepareMapReview(tool, name, patch, deps),
			signal
		);
	}

	private async reviewChange(
		tab: HarnessTab,
		name: string,
		mode: Approval['mode'],
		prepare: () => Promise<PreparedWrite>,
		signal?: AbortSignal
	): Promise<string> {
		const profile = this.providerFor(tab);
		const chatId = `fr5a-${hashText(tab.session.created || tab.session.file)}`;
		const agentId = profile ? `local:${profile.id}` : 'local:ai';
		agentFeed.emit({
			kind: 'approval.requested',
			runId: chatId,
			agentId,
			agentName: profile?.name,
			tool: name,
			at: Date.now()
		});
		try {
			return await reviewProposal(tab, name, mode, prepare, signal);
		} finally {
			agentFeed.emit({
				kind: 'approval.decided',
				runId: chatId,
				agentId,
				agentName: profile?.name,
				tool: name,
				at: Date.now()
			});
		}
	}

	/** Manual action on an AI reply (user clicked, so no approval card). */
	async applyText(text: string, mode: 'insert' | 'append' | 'new'): Promise<string> {
		const prepared = await prepareWrite(
			mode === 'new'
				? { target: 'new', mode: 'append', content: text }
				: { target: 'current', mode, content: text }
		);
		return prepared.apply();
	}
}

let instance: HarnessState | null = null;

export function getHarness(): HarnessState {
	return (instance ??= new HarnessState());
}

export type { HarnessState };
