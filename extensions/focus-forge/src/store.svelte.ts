import type { ExtensionHost } from './host';
import {
	ForgeEngine,
	parseForgeMarkdown,
	parseNoteCheckboxes,
	serializeForgeMarkdown,
	toggleMarkdownCheckbox
} from './game/engine';
import { playForgeSfx } from './game/sfx';
import type { CampUpgradeId, NoteQuest, PersistedSprint } from './game/types';

export const ROOT_FOLDER = 'FocusForge';
export const CHRONICLE_FILE = 'chronicle.md';
export const CHRONICLE_PATH = `${ROOT_FOLDER}/${CHRONICLE_FILE}`;

const SKIP_FOLDERS = ['FocusForge/', 'PixelHQ/', 'Money/', '.fr5a/'];
const MAX_REWARDED_NOTES = 300;

interface DeviceState {
	sfx?: boolean;
	sprint?: PersistedSprint | null;
	rewardedNotes?: string[];
}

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
	showAllNoteQuests = $state(false);
	showHelp = $state(false);
	offerBreak = $state(false);
	sfxEnabled = $state(false);
	locked = $state(false);
	loaded = $state(false);
	error = $state<string | null>(null);

	private host: ExtensionHost;
	private cleanups: (() => void)[] = [];
	private saveTimer: ReturnType<typeof setTimeout> | null = null;
	private scanTimer: ReturnType<typeof setTimeout> | null = null;
	private sprintInterval: ReturnType<typeof setInterval> | null = null;
	private sprintLastWallMs = 0;
	private saving = false;
	private lastSavedText = '';
	private lastFrameMs = 0;
	private disposed = false;
	private hasBaselineScan = false;
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	private knownNoteStates = new Map<string, boolean>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	private rewardedNoteKeys = new Set<string>();

	constructor(host: ExtensionHost) {
		this.host = host;
		this.init();
	}

	private init(): void {
		this.cleanups.push(
			this.host.notes.onChanged(() => {
				if (!this.saving && !this.saveTimer) void this.loadSave();
				this.scheduleScanNotes();
			})
		);
		this.sprintInterval = setInterval(() => {
			if (!this.disposed) this.syncWallClock();
		}, 1000);
		void this.bootstrap();
	}

	private async bootstrap(): Promise<void> {
		await this.loadSave();
		if (this.disposed) return;
		await this.loadDeviceState();
		if (this.disposed) return;
		void this.scanNoteQuests();
	}

	private async loadDeviceState(): Promise<void> {
		try {
			const saved = await this.host.state.load<DeviceState>();
			if (this.disposed || !saved) return;
			this.sfxEnabled = Boolean(saved.sfx);
			if (Array.isArray(saved.rewardedNotes)) {
				for (const k of saved.rewardedNotes.slice(-MAX_REWARDED_NOTES)) {
					if (typeof k === 'string') this.rewardedNoteKeys.add(k);
				}
			}
			if (saved.sprint?.active && !this.engine.sprint.active) {
				this.engine.restoreSprint(saved.sprint);
				if (!saved.sprint.paused) {
					const elapsedSec = Math.max(
						0,
						Math.floor((Date.now() - (saved.sprint.savedAt || Date.now())) / 1000)
					);
					this.sprintLastWallMs = Date.now();
					if (elapsedSec > 0) this.applyWallAdvance(elapsedSec);
				}
				this.bump();
			}
		} catch {
			/* ignore device state load errors */
		}
	}

	private persistDeviceState(): void {
		const sp = this.engine.sprint;
		const sprint: PersistedSprint | null = sp.active
			? {
					active: true,
					paused: sp.paused,
					isBreak: sp.isBreak,
					totalSec: sp.totalSec,
					remainingSec: sp.remainingSec,
					savedAt: Date.now(),
					label: sp.label,
					combo: sp.combo,
					damageDealt: sp.damageDealt
				}
			: null;
		const rewardedNotes = [...this.rewardedNoteKeys].slice(-MAX_REWARDED_NOTES);
		void this.host.state.save({
			sfx: this.sfxEnabled,
			sprint,
			rewardedNotes
		} satisfies DeviceState);
	}

	private rememberRewardedNote(stableKey: string): void {
		this.rewardedNoteKeys.add(stableKey);
		if (this.rewardedNoteKeys.size > MAX_REWARDED_NOTES) {
			const first = this.rewardedNoteKeys.values().next().value;
			if (first !== undefined) this.rewardedNoteKeys.delete(first);
		}
		this.persistDeviceState();
	}

	bump(): void {
		this.version++;
	}

	clearError(): void {
		this.error = null;
	}

	toggleSfx(): void {
		this.sfxEnabled = !this.sfxEnabled;
		this.persistDeviceState();
		if (this.sfxEnabled) playForgeSfx('purr');
	}

	/** Catch up active Focus Raid or Break using real wall-clock time (works even in background). */
	syncWallClock(): void {
		if (!this.engine.sprint.active || this.engine.sprint.paused) {
			this.sprintLastWallMs = 0;
			return;
		}
		const now = Date.now();
		if (this.sprintLastWallMs === 0) {
			this.sprintLastWallMs = now;
			return;
		}
		const elapsedSec = Math.floor((now - this.sprintLastWallMs) / 1000);
		if (elapsedSec <= 0) return;
		this.sprintLastWallMs += elapsedSec * 1000;
		this.applyWallAdvance(elapsedSec);
	}

	private applyWallAdvance(elapsedSec: number): void {
		const res = this.engine.advanceSprintSeconds(elapsedSec);
		if (!res.changed) return;
		if (res.completed) {
			this.offerBreak = true;
			if (this.sfxEnabled) playForgeSfx('sprint');
			this.host.ui.notify('ok', `Focus complete! +${res.completed.sparks} Sparks & +1 Ore`);
			this.scheduleSave();
			this.persistDeviceState();
		} else if (res.breakDone) {
			this.offerBreak = false;
			if (this.sfxEnabled) playForgeSfx('sprint');
			this.host.ui.notify('ok', 'Break finished — ready for another focus session.');
			this.persistDeviceState();
		} else {
			if (res.bossDefeated) {
				if (this.sfxEnabled) playForgeSfx('boss');
				this.scheduleSave();
			} else if (this.engine.sprint.remainingSec % 15 === 0) {
				// Periodically persist remaining sprint & boss HP.
				this.persistDeviceState();
				this.scheduleSave();
			}
		}
		this.bump();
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
		// Wall clock drives sprints; rAF drives smooth camp visuals + real-time anvil cursor.
		this.engine.tick(dt, {
			advanceSprint: false,
			slowVisuals: reducedMotion
		});
		if (this.engine.anvil.active) {
			this.anvilCursor = this.engine.anvil.cursor;
		}
		this.syncWallClock();
	}

	resetFrameClock(): void {
		this.lastFrameMs = 0;
	}

	async loadSave(): Promise<void> {
		const exists = this.host.notes.list().some((n) => n.id === CHRONICLE_PATH);
		if (!exists) {
			this.loaded = true;
			this.locked = false;
			this.error = null;
			this.bump();
			return;
		}
		try {
			const text = await this.host.notes.read(CHRONICLE_PATH);
			if (this.disposed) return;
			this.locked = false;
			this.error = null;
			this.loaded = true;
			if (text === this.lastSavedText) return;
			this.lastSavedText = text;
			this.engine.setSave(parseForgeMarkdown(text));
			this.bump();
		} catch (err) {
			if (this.disposed) return;
			if (isVaultLocked(err)) {
				this.locked = true;
			} else {
				this.error = err instanceof Error ? err.message : String(err);
			}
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

	async saveNow(force = false): Promise<void> {
		if (this.disposed && !force) return;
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
			if (!this.disposed) this.error = null;
		} catch (err) {
			if (!this.disposed) {
				if (isVaultLocked(err)) this.locked = true;
				else this.error = err instanceof Error ? err.message : String(err);
			}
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
					!n.id.endsWith('.csv') &&
					!SKIP_FOLDERS.some((prefix) => n.id.startsWith(prefix)) &&
					(!n.encrypted || !vaultLocked)
			)
			.sort((a, b) => b.mtime - a.mtime)
			.slice(0, 28);

		const found: NoteQuest[] = [];
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const nextStates = new Map<string, boolean>();
		let newlyCompletedCount = 0;
		let lastCompletedTitle = '';
		let anyBossDefeated = false;

		for (const note of notes) {
			if (this.disposed) return;
			try {
				const body = await this.host.notes.read(note.id);
				const tasks = parseNoteCheckboxes(note.id, note.title || note.id, body);
				for (const t of tasks) {
					found.push(t);
					nextStates.set(t.stableKey, t.done);
					if (
						this.hasBaselineScan &&
						t.done &&
						this.knownNoteStates.get(t.stableKey) === false &&
						!this.rewardedNoteKeys.has(t.stableKey)
					) {
						this.rememberRewardedNote(t.stableKey);
						newlyCompletedCount++;
						lastCompletedTitle = t.text;
						const r = this.engine.rewardTaskCompleted(t.text, true);
						if (r.bossDefeated) anyBossDefeated = true;
					}
				}
			} catch {
				// Ignore unreadable or locked individual notes.
			}
		}

		if (this.disposed) return;
		this.knownNoteStates = nextStates;
		this.hasBaselineScan = true;
		found.sort((a, b) => Number(a.done) - Number(b.done));
		this.noteQuests = found.slice(0, 40);

		if (newlyCompletedCount > 0) {
			if (this.sfxEnabled) playForgeSfx(anyBossDefeated ? 'boss' : 'crit');
			this.host.ui.notify(
				'ok',
				newlyCompletedCount === 1
					? `Task done: "${lastCompletedTitle.slice(0, 28)}"!`
					: `${newlyCompletedCount} note tasks completed!`
			);
			this.scheduleSave();
			this.bump();
		}
	}

	async toggleNoteQuest(quest: NoteQuest): Promise<void> {
		const nextDone = !quest.done;
		try {
			const content = await this.host.notes.read(quest.noteId);
			const updated = toggleMarkdownCheckbox(content, quest.lineIndex, nextDone, quest.text);
			if (updated === null) return;
			// Record expected state first so the subsequent onChanged scan won't double-reward.
			this.knownNoteStates.set(quest.stableKey, nextDone);
			await this.host.notes.write(quest.noteId, updated);
			this.noteQuests = this.noteQuests
				.map((q) => (q.stableKey === quest.stableKey ? { ...q, done: nextDone } : q))
				.sort((a, b) => Number(a.done) - Number(b.done));
			if (nextDone && !this.rewardedNoteKeys.has(quest.stableKey)) {
				this.rememberRewardedNote(quest.stableKey);
				const res = this.engine.rewardTaskCompleted(quest.text, true);
				if (this.sfxEnabled) playForgeSfx(res.bossDefeated ? 'boss' : 'crit');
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
		this.offerBreak = false;
		this.engine.startSprint(this.selectedPresetSec, this.selectedPresetLabel);
		this.sprintLastWallMs = Date.now();
		this.persistDeviceState();
		this.scheduleSave();
		this.bump();
	}

	startBreak(sec = 5 * 60): void {
		this.offerBreak = false;
		this.engine.startBreak(sec, `${Math.round(sec / 60)}m Break`);
		this.sprintLastWallMs = Date.now();
		this.persistDeviceState();
		this.bump();
	}

	togglePause(): void {
		this.syncWallClock();
		this.engine.togglePauseSprint();
		this.sprintLastWallMs = this.engine.sprint.paused ? 0 : Date.now();
		this.persistDeviceState();
		this.bump();
	}

	finishSprintNow(): void {
		if (!this.engine.sprint.active) return;
		this.syncWallClock();
		if (!this.engine.sprint.active) return;
		const wasBreak = Boolean(this.engine.sprint.isBreak);
		const early = !wasBreak && this.engine.sprint.remainingSec > 0;
		const reward = this.engine.completeSprint(early);
		this.sprintLastWallMs = 0;
		this.persistDeviceState();
		if (!wasBreak) {
			this.offerBreak = true;
			if (this.sfxEnabled) playForgeSfx(reward.bossDefeated ? 'boss' : 'sprint');
			this.host.ui.notify('ok', `Focus done! +${reward.sparks} Sparks & +1 Ore`);
			this.scheduleSave();
		} else {
			this.offerBreak = false;
		}
		this.bump();
	}

	stopSprint(): void {
		this.engine.stopSprint();
		this.sprintLastWallMs = 0;
		this.persistDeviceState();
		this.bump();
	}

	addQuest(text: string): void {
		const q = this.engine.addCustomQuest(text);
		if (!q) return;
		this.scheduleSave();
		this.bump();
	}

	toggleQuest(id: string): void {
		const res = this.engine.toggleCustomQuest(id);
		if (res.rewarded && this.sfxEnabled) {
			playForgeSfx(res.bossDefeated ? 'boss' : 'crit');
		}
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
		if (this.sfxEnabled) playForgeSfx('upgrade');
		this.scheduleSave();
		this.bump();
	}

	buyUpgrade(id: CampUpgradeId): void {
		if (!this.engine.buyUpgrade(id)) return;
		if (this.sfxEnabled) playForgeSfx('upgrade');
		this.host.ui.notify('ok', this.engine.lastBanner);
		this.scheduleSave();
		this.bump();
	}

	petCat(): void {
		if (this.engine.petCat()) {
			if (this.sfxEnabled) playForgeSfx('purr');
			this.bump();
		}
	}

	stokeCampfire(): void {
		this.engine.stokeCampfire();
		this.bump();
	}

	startAnvil(): void {
		if (!this.engine.startAnvil()) {
			this.host.ui.notify('error', 'Need 1 Ore — finish a focus session or craft Ore below');
			return;
		}
		this.anvilCursor = this.engine.anvil.cursor;
		this.scheduleSave();
		this.bump();
	}

	strikeAnvil(): void {
		const res = this.engine.strikeAnvil();
		if (!res) return;
		if (this.sfxEnabled) {
			playForgeSfx(res.forged ? 'forge' : res.quality);
		}
		if (res.forged) {
			this.host.ui.notify(
				'ok',
				res.upgraded
					? `Upgraded ${res.forged.name} to ${res.forged.rarity}!`
					: `Forged ${res.forged.rarity} ${res.forged.name}!`
			);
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
		const hadPendingSave = this.saveTimer !== null;
		if (this.saveTimer) {
			clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		if (hadPendingSave) void this.saveNow(true);
		if (this.engine.sprint.active) {
			this.syncWallClock();
			this.persistDeviceState();
		}
		this.disposed = true;
		if (this.scanTimer) clearTimeout(this.scanTimer);
		if (this.sprintInterval) clearInterval(this.sprintInterval);
		for (const fn of this.cleanups) fn();
		this.cleanups = [];
	}
}
