import { list, parseFrontmatter, str, stringifyFrontmatter } from './frontmatter';
import { formatRecord, parseRecord, type UsageRecord } from './usage';
import type { ToolView } from './tools';
import type { ChatMessage } from './types';

/**
 * A harness session is a readable Markdown file in `.fr5a/sessions/device/`: a
 * frontmatter header plus turns separated by `<!-- turn: … -->` markers (HTML
 * comments, so the transcript still reads cleanly as Markdown and git diffs
 * stay line-based). Tool turns keep a truncated result for the record.
 */

export const SESSIONS_DIR = 'sessions';

/**
 * Working chats live in `sessions/device/`, which `sessions/.gitignore` keeps
 * out of every sync (root or nested `.fr5a` repo). A chat only enters Git when
 * the user explicitly uses "Save to notes"; its working transcript stays here.
 */
export const DEVICE_DIR = 'device';
export const SESSIONS_IGNORE = `${SESSIONS_DIR}/.gitignore`;

/** `.fr5a/`-relative path of a session file. */
export function sessionPath(file: string, deviceOnly: boolean): string {
	return `${SESSIONS_DIR}/${deviceOnly ? `${DEVICE_DIR}/` : ''}${file}`;
}

/** `sessions/.gitignore` with the device folder listed, or null when it already is. */
export function withDeviceIgnored(gitignore: string): string | null {
	const entry = `${DEVICE_DIR}/`;
	const lines = gitignore.split(/\r?\n/).map((l) => l.trim());
	if (lines.includes(entry) || lines.includes(`/${entry}`)) return null;
	const head = gitignore.replace(/\s*$/, '');
	return `${head ? `${head}\n\n` : ''}# fr5a: unsaved AI chats stay on this device\n${entry}\n`;
}

export type TurnRole = 'you' | 'ai' | 'tool';

export interface Turn {
	role: TurnRole;
	text: string;
	/** Tool name, for `tool` turns. */
	tool?: string;
	/** What an extension tool drew in the chat (`tool` turns). */
	view?: ToolView;
}

export interface Session {
	/** File name inside `.fr5a/sessions/`. */
	file: string;
	title: string;
	created: string;
	provider: string;
	/** A model picked for this chat in place of the provider's own. */
	model?: string;
	skill: string;
	/** Note ids attached as context. */
	notes: string[];
	/** This chat may search and read notes that were not explicitly attached. Default false. */
	readAll?: boolean;
	turns: Turn[];
	/** It has received decrypted note content and must be encrypted if saved to notes. */
	sensitive?: boolean;
	/** The workspace note this chat was saved to ("Save to notes"). */
	saved?: string;
	/** `hashText` of what was last written there, to notice edits made since. */
	savedHash?: string;
	/** Tokens and cost, one record per run (see usage.ts). */
	usage?: UsageRecord[];
}

const MARK_RE = /^<!-- turn: (you|ai|tool)(?: ([\w.-]+))? -->$/;
const VIEW_RE = /^<!-- view: (\{.*\}) -->$/;

/** A tool turn's view as one comment line; `--` is escaped so the JSON can't end the comment. */
function viewLine(view: ToolView): string {
	return `<!-- view: ${JSON.stringify(view).replace(/--/g, '-\\u002d')} -->\n`;
}

function parseView(json: string): ToolView | undefined {
	try {
		const v = JSON.parse(json) as Partial<ToolView>;
		return typeof v?.kind === 'string' ? { kind: v.kind, data: v.data } : undefined;
	} catch {
		return undefined;
	}
}
const TOOL_KEEP = 4000;

export function slugify(s: string): string {
	return (
		s
			.toLowerCase()
			.normalize('NFKD')
			.replace(/[^\p{L}\p{N}]+/gu, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 48) || 'session'
	);
}

export function sessionFileName(title: string, now = new Date()): string {
	const pad = (n: number) => String(n).padStart(2, '0');
	const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
	return `${stamp}-${slugify(title)}.md`;
}

export function serializeSession(s: Session): string {
	const head = stringifyFrontmatter({
		title: s.title,
		created: s.created,
		provider: s.provider || undefined,
		model: s.model || undefined,
		skill: s.skill || undefined,
		notes: s.notes,
		readAll: s.readAll ? 'yes' : undefined,
		sensitive: s.sensitive ? 'yes' : 'no',
		saved: s.saved || undefined,
		savedHash: s.savedHash || undefined,
		usage: s.usage?.length ? s.usage.map(formatRecord) : undefined
	});
	const parts = s.turns.map((t) => {
		const text =
			t.role === 'tool' && t.text.length > TOOL_KEEP ? `${t.text.slice(0, TOOL_KEEP)}\n…` : t.text;
		const view = t.role === 'tool' && t.view ? viewLine(t.view) : '';
		return `<!-- turn: ${t.role}${t.tool ? ` ${t.tool}` : ''} -->\n${view}\n${text.trim()}\n`;
	});
	return `${head}\n# ${s.title}\n\n${parts.join('\n')}`;
}

export function parseSession(file: string, text: string): Session {
	const { data, body } = parseFrontmatter(text);
	const turns: Turn[] = [];
	let cur: Turn | null = null;
	const lines: string[] = [];
	const close = () => {
		if (cur) turns.push({ ...cur, text: lines.join('\n').trim() });
		lines.length = 0;
	};
	for (const line of body.split('\n')) {
		const m = MARK_RE.exec(line);
		if (m) {
			close();
			cur = { role: m[1] as TurnRole, text: '', ...(m[2] ? { tool: m[2] } : {}) };
			continue;
		}
		const v =
			cur?.role === 'tool' && !cur.view && !lines.some((l) => l.trim()) && VIEW_RE.exec(line);
		if (v && cur) {
			const view = parseView(v[1]);
			if (view) cur.view = view;
		} else if (cur) lines.push(line);
	}
	close();
	return {
		file,
		title: str(data.title) || file.replace(/\.md$/, ''),
		created: str(data.created),
		provider: str(data.provider),
		...(str(data.model) ? { model: str(data.model) } : {}),
		skill: str(data.skill),
		notes: list(data.notes),
		...(str(data.readAll) === 'yes' ? { readAll: true } : {}),
		turns,
		...(str(data.sensitive) ? { sensitive: str(data.sensitive) === 'yes' } : {}),
		...(str(data.saved) ? { saved: str(data.saved), savedHash: str(data.savedHash) } : {}),
		...(data.usage ? { usage: sessionUsage(data.usage) } : {})
	};
}

/** Usage records of a session's frontmatter (`usage: [...]`). */
export function sessionUsage(v: string | string[] | undefined): UsageRecord[] {
	return (Array.isArray(v) ? v : v ? [v] : [])
		.map(parseRecord)
		.filter((r): r is UsageRecord => r !== null);
}

/** Short, stable fingerprint of a text (FNV-1a), enough to notice a change. */
export function hashText(text: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return `${text.length.toString(36)}-${(h >>> 0).toString(36)}`;
}

/** Title for a copy of a session: "Plan (fork)", then "Plan (fork 2)", … */
export function forkTitle(title: string): string {
	const m = /^(.*) \(fork(?: (\d+))?\)$/.exec(title);
	if (!m) return `${title} (fork)`;
	return `${m[1]} (fork ${m[2] ? Number(m[2]) + 1 : 2})`;
}

/** Notes a conversation read with the read_note tool (from the recorded tool turns). */
export function notesRead(turns: Turn[]): string[] {
	const ids: string[] = [];
	for (const t of turns) {
		if (t.role !== 'tool' || t.tool !== 'read_note') continue;
		const m = /^\{.*?\}/.exec(t.text);
		try {
			const id = m ? (JSON.parse(m[0]) as { id?: unknown }).id : null;
			if (typeof id === 'string') ids.push(id);
		} catch {
			/* not the args line */
		}
	}
	return ids;
}

/**
 * A chat as a readable note for the workspace ("Save to notes"): title, a
 * byline, then each question as a quote followed by the reply. Tool calls
 * shrink to one line; `<!-- ai: local -->` keeps a chat about notes hidden
 * from cloud AI hidden too.
 */
export function sessionToNote(
	s: Session,
	opts: { provider?: string; local?: boolean; date?: Date } = {}
): string {
	const date = opts.date ?? (s.created ? new Date(s.created) : new Date());
	const pad = (n: number) => String(n).padStart(2, '0');
	// The local day the chat started (created is stored in UTC).
	const day = Number.isNaN(date.getTime())
		? ''
		: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
	const byline = ['AI chat', day, opts.provider, s.skill ? `/${s.skill}` : '']
		.filter(Boolean)
		.join(' · ');
	const out: string[] = [];
	if (opts.local) out.push('<!-- ai: local -->');
	out.push(`# ${s.title}`, '', `*${byline}*`);
	let tools: string[] = [];
	const flushTools = () => {
		if (tools.length) out.push('', `*Used ${[...new Set(tools)].join(', ')}*`);
		tools = [];
	};
	s.turns.forEach((t, i) => {
		if (t.role === 'tool') {
			tools.push(t.tool ?? 'a tool');
			return;
		}
		flushTools();
		if (t.role === 'you') {
			if (i > 0) out.push('', '---');
			out.push(
				'',
				...t.text.split('\n').map((l, j) => (j === 0 ? `> **You:** ${l}` : `> ${l}`.trimEnd()))
			);
		} else out.push('', t.text.trim());
	});
	flushTools();
	return `${out.join('\n')}\n`;
}

/**
 * Conversation history for the model when resuming. Tool turns are folded in
 * as short user-side context (the original call ids aren't kept on disk).
 */
export function turnsToMessages(turns: Turn[]): ChatMessage[] {
	const out: ChatMessage[] = [];
	for (const t of turns) {
		if (t.role === 'you') out.push({ role: 'user', content: t.text });
		else if (t.role === 'ai') out.push({ role: 'assistant', content: t.text });
		else out.push({ role: 'user', content: `[earlier ${t.tool ?? 'tool'} result]\n${t.text}` });
	}
	return out;
}

/**
 * A session file with its `saved:` note re-pointed after that note moved
 * (the storage migration), or null when it names none of `moved`. `rehash`
 * (by new path: [hash before, hash after]) carries `savedHash` across the
 * migration's own link rewrite, so a re-save doesn't take it for the user's
 * edits. Only those frontmatter lines change; the rest stays byte for byte.
 */
export function withSavedMoved(
	text: string,
	moved: ReadonlyMap<string, string>,
	rehash?: ReadonlyMap<string, readonly [string, string]>
): string | null {
	const { data } = parseFrontmatter(text);
	const saved = str(data.saved);
	const to = saved && moved.get(saved);
	if (!to) return null;
	const set = (src: string, key: string, value: string) => {
		const line = stringifyFrontmatter({ [key]: value }).split('\n')[1];
		const re = new RegExp(`^(---\\r?\\n[\\s\\S]*?)^${key}:[^\\n]*$`, 'm');
		return src.replace(re, (_, head: string) => head + line);
	};
	let out = set(text, 'saved', to);
	const hashes = rehash?.get(to);
	if (hashes && str(data.savedHash) === hashes[0]) out = set(out, 'savedHash', hashes[1]);
	return out === text ? null : out;
}
