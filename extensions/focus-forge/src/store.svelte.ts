import type { ExtensionHost } from './host';
import {
	ForgeEngine,
	parseForgeMarkdown,
	parseNoteCheckboxes,
	serializeForgeMarkdown,
	toggleMarkdownCheckbox
} from './game/engine';
import type { CampUpgradeId, NoteQuest } from './game/types';

export const ROOT_FOLDER = 'FocusForge';
export const CHRONICLE_FILE = 'chronicle.md';
export const CHRONICLE_PATH = `${ROOT_FOLDER}/${CHRONICLE_FILE}`;

const SKIP_FOLDERS = ['FocusForge/', 'PixelHQ/', 'Money/'];

function isVaultLocked(err: unknown): boolean {
	return err instanceof Error && err.name === 'VaultLockedError';
}

export class FocusForgeStore {
	readonly engine = new ForgeEngine();

	version = $state(0);
	anvilCursor = $state(0.15);
	noteQuests = $state.raw<NoteQuest[]>([]);
	activeTab = $state<'quests' | 'anvil' | 'camp'>('quests');
	selectedPresetSec = $state(25 * 60);
	selectedPresetLabel = $state('25m Focus');
	locked = $state(false);
	loaded = $state(false);

	private host: ExtensionHost;
	private cleanups: (() => void)[] = [];
	private saveTimer: ReturnType<typeof setTimeout> | null = null;
	private scanTimer: ReturnType<typeof setTimeout> | null = null;
	private saving = false;
	private lastSavedText = '';
	private lastFrameMs = 0;
	private disposed = false;
	private hasBaselineScan = false;
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	private knownNoteStates = new Map<string, boolean>();

	constructor(host: ExtensionHost) {
		this.host = host;
		this.init();
	}

	private init(): void {
		this.cleanups.push(
			this.host.notes.onChanged(() => {
				if (!this.saving) void this.loadSave();
				this.scheduleScanNotes();
			})
		);
		void this.loadSave();
		void this.scanNoteQuests();
	}

	bump(): void {
		this.version++;
	}

	tickFrame(nowMs: number, reducedMotion = false): void {
		if (this.lastFrameMs === 0) {
			this.lastFrameMs = nowMs;
			return;
		}
		const rawDt = nowMs - this.lastFrameMs;
		if (rawDt < 8) return;
		this.lastFrameMs = nowMs;
		const dt = Math.min(rawDt, 80);
		// Keep sprint timer and anvil playable even with reduced motion; just gently slow visual idle.
		const changed = this.engine.tick(reducedMotion && !this.engine.anvil.active ? dt : dt);
		if (this.engine.anvil.active) {
			this.anvilCursor = this.engine.anvil.cursor;
		}
		if (changed) {
			this.bump();
			if (!this.engine.sprint.active && this.engine.sprint.remainingSec === 0) {
				this.scheduleSave();
			}
		}
	}

	async loadSave(): Promise<void> {
		const exists = this.host.notes.list().some((n) => n.id === CHRONICLE_PATH);
		if (!exists) {
			this.loaded = true;
			this.locked = false;
			this.bump();
			return;
		}
		try {
			const text = await this.host.notes.read(CHRONICLE_PATH);
			if (this.disposed) return;
			this.locked = false;
			this.loaded = true;
			if (text === this.lastSavedText) return;
			this.lastSavedText = text;
			this.engine.setSave(parseForgeMarkdown(text));
			this.bump();
		} catch (err) {
			if (this.disposed) return;
			if (isVaultLocked(err)) this.locked = true;
			this.loaded = true;
		}
	}

	private scheduleSave(): void {
		if (this.disposed) return;
		if (this.saveTimer) clearTimeout(this.saveTimer);
		this.saveTimer = setTimeout(() => {
			this.saveTimer = null;
			void this.saveNow();
		}, 300);
	}

	async saveNow(): Promise<void> {
		if (this.disposed) return;
		const md = serializeForgeMarkdown(this.engine.save);
		if (md === this.lastSavedText) return;
		this.saving = true;
		try {
			const exists = this.host.notes.list().some((n) => n.id === CHRONICLE_PATH);
			if (exists) {
				await this.host.notes.write(CHRONICLE_PATH, md);
			} else {
				await this.host.notes.create(ROOT_FOLDER, CHRONICLE_FILE, md);
			}
			this.lastSavedText = md;
		} catch (err) {
			if (isVaultLocked(err)) this.locked = true;
		} finally {
			this.saving = false;
		}
	}

	private scheduleScanNotes(): void {
		if (this.disposed) return;
		if (this.scanTimer) clearTimeout(this.scanTimer);
		this.scanTimer = setTimeout(() => {
			this.scanTimer = null;
			void this.scanNoteQuests();
		}, 180);
	}

	async scanNoteQuests(): Promise<void> {
		const vaultLocked = this.host.privacy.locked();
		const notes = this.host.notes
			.list()
			.filter(
				(n) =>
					!SKIP_FOLDERS.some((prefix) => n.id.startsWith(prefix)) && (!n.encrypted || !vaultLocked)
			)
			.sort((a, b) => b.mtime - a.mtime)
			.slice(0, 24);

		const found: NoteQuest[] = [];
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const nextStates = new Map<string, boolean>();
		let newlyCompletedCount = 0;
		let lastCompletedTitle = '';

		for (const note of notes) {
			if (this.disposed) return;
			try {
				const body = await this.host.notes.read(note.id);
				const tasks = parseNoteCheckboxes(note.id, note.title || note.id, body);
				for (const t of tasks) {
					found.push(t);
					nextStates.set(t.key, t.done);
					if (this.hasBaselineScan && t.done && this.knownNoteStates.get(t.key) === false) {
						newlyCompletedCount++;
						lastCompletedTitle = t.text;
						this.engine.rewardTaskCompleted(t.text, true);
					}
				}
			} catch {
				// Ignore unreadable or locked individual notes.
			}
		}

		if (this.disposed) return;
		this.knownNoteStates = nextStates;
		this.hasBaselineScan = true;
		// Show unchecked quests first, then recently checked ones.
		found.sort((a, b) => Number(a.done) - Number(b.done));
		this.noteQuests = found.slice(0, 24);

		if (newlyCompletedCount > 0) {
			this.host.ui.notify(
				'ok',
				newlyCompletedCount === 1
					? `Crit hit from "${lastCompletedTitle.slice(0, 28)}"!`
					: `${newlyCompletedCount} note tasks landed Crit hits!`
			);
			this.scheduleSave();
			this.bump();
		}
	}

	async toggleNoteQuest(quest: NoteQuest): Promise<void> {
		const nextDone = !quest.done;
		try {
			const content = await this.host.notes.read(quest.noteId);
			const updated = toggleMarkdownCheckbox(content, quest.lineIndex, nextDone);
			if (updated === null) return;
			// Record expected state first so the subsequent onChanged scan won't double-reward.
			this.knownNoteStates.set(quest.key, nextDone);
			await this.host.notes.write(quest.noteId, updated);
			this.noteQuests = this.noteQuests
				.map((q) => (q.key === quest.key ? { ...q, done: nextDone } : q))
				.sort((a, b) => Number(a.done) - Number(b.done));
			if (nextDone) {
				this.engine.rewardTaskCompleted(quest.text, true);
				this.scheduleSave();
			}
			this.bump();
		} catch (err) {
			this.host.ui.notify(
				'error',
				`Could not update note task: ${err instanceof Error ? err.message : String(err)}`
			);
		}
	}

	selectPreset(sec: number, label: string): void {
		this.selectedPresetSec = sec;
		this.selectedPresetLabel = label;
	}

	startSprint(): void {
		this.engine.startSprint(this.selectedPresetSec, this.selectedPresetLabel);
		this.scheduleSave();
		this.bump();
	}

	togglePause(): void {
		this.engine.togglePauseSprint();
		this.bump();
	}

	finishSprintNow(): void {
		if (!this.engine.sprint.active) return;
		const reward = this.engine.completeSprint();
		this.host.ui.notify('ok', `Sprint forged! +${reward.sparks} Sparks & +1 Ore`);
		this.scheduleSave();
		this.bump();
	}

	stopSprint(): void {
		this.engine.stopSprint();
		this.bump();
	}

	addQuest(text: string): void {
		const q = this.engine.addCustomQuest(text);
		if (!q) return;
		this.scheduleSave();
		this.bump();
	}

	toggleQuest(id: string): void {
		this.engine.toggleCustomQuest(id);
		this.scheduleSave();
		this.bump();
	}

	removeQuest(id: string): void {
		this.engine.removeCustomQuest(id);
		this.scheduleSave();
		this.bump();
	}

	buyOre(): void {
		if (!this.engine.buyOre()) {
			this.host.ui.notify('error', 'Not enough Sparks yet');
			return;
		}
		this.scheduleSave();
		this.bump();
	}

	buyUpgrade(id: CampUpgradeId): void {
		if (!this.engine.buyUpgrade(id)) return;
		this.host.ui.notify('ok', this.engine.lastBanner);
		this.scheduleSave();
		this.bump();
	}

	startAnvil(): void {
		if (!this.engine.startAnvil()) {
			this.host.ui.notify('error', 'Need 1 Ore — finish a sprint or smelt Ore');
			return;
		}
		this.anvilCursor = this.engine.anvil.cursor;
		this.scheduleSave();
		this.bump();
	}

	strikeAnvil(): void {
		const res = this.engine.strikeAnvil();
		if (!res) return;
		if (res.forged) {
			this.host.ui.notify('ok', `Forged ${res.forged.rarity} ${res.forged.name}!`);
			this.scheduleSave();
		}
		this.bump();
	}

	async unlock(): Promise<void> {
		const ok = await this.host.privacy.unlock();
		if (ok) {
			await this.loadSave();
			await this.scanNoteQuests();
		}
	}

	dispose(): void {
		this.disposed = true;
		if (this.saveTimer) clearTimeout(this.saveTimer);
		if (this.scanTimer) clearTimeout(this.scanTimer);
		for (const fn of this.cleanups) fn();
		this.cleanups = [];
	}
}
