import type { ExtensionHost } from './host';
import {
	OfficeEngine,
	defaultConfig,
	parseCompanyMarkdown,
	serializeCompanyMarkdown
} from './office/engine';
import {
	agentProfileFileName,
	parseAgentProfileMarkdown,
	sanitizeBlueprintPatch,
	serializeAgentProfileMarkdown
} from './office/profile';
import { playOfficeSfx } from './office/sfx';
import type { AgentBlueprintPatch, OfficeTheme, PixelAgent, SkyMode } from './office/types';

export const ROOT_FOLDER = 'PixelHQ';
export const AGENTS_FOLDER = `${ROOT_FOLDER}/agents`;
export const COMPANY_FILE = 'company.md';
export const COMPANY_PATH = `${ROOT_FOLDER}/${COMPANY_FILE}`;

interface DevicePrefs {
	sfx?: boolean;
}

function isVaultLocked(err: unknown): boolean {
	return err instanceof Error && err.name === 'VaultLockedError';
}

export class PixelHqStore {
	readonly engine = new OfficeEngine();

	/** Increments whenever non-canvas UI (badges, inspector, feed, studio) should refresh. */
	version = $state(0);
	selectedId = $state<string | null>(null);
	hoveredId = $state<string | null>(null);
	studioOpen = $state(false);
	activityOpen = $state(false);
	inspectorTab = $state<'visual' | 'code'>('visual');
	activityFilter = $state<'all' | 'selected'>('all');
	sfxEnabled = $state(false);
	locked = $state(false);
	loaded = $state(false);
	error = $state<string | null>(null);

	private host: ExtensionHost;
	private cleanups: (() => void)[] = [];
	private saveTimer: ReturnType<typeof setTimeout> | null = null;
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	private demoTimers = new Set<ReturnType<typeof setTimeout>>();
	private saving = false;
	private lastSavedText = '';
	private lastFingerprint = '';
	private lastFrameMs = 0;
	private preLoadShipped = 0;
	private disposed = false;

	constructor(host: ExtensionHost) {
		this.host = host;
		this.init();
	}

	private init(): void {
		// 1. Live host agent roster + events (ONLY real agents!).
		if (this.host.agents) {
			this.engine.syncRoster(this.host.agents.list());
			const savedShipped = this.engine.config.shipped;
			for (const ev of this.host.agents.recentEvents()) {
				this.engine.handleEvent(ev);
			}
			// Replaying historical events should not inflate persisted shipped count.
			this.engine.config.shipped = savedShipped;

			this.cleanups.push(
				this.host.agents.onRoster((roster) => {
					this.engine.syncRoster(roster);
					if (this.selectedId && !this.engine.agents.some((a) => a.id === this.selectedId)) {
						this.selectedId = null;
						this.activityFilter = 'all';
					}
					this.bump();
				})
			);
			this.cleanups.push(
				this.host.agents.onEvent((ev) => {
					const beforeShipped = this.engine.config.shipped;
					this.engine.handleEvent(ev);
					const delta = this.engine.config.shipped - beforeShipped;
					if (delta > 0) {
						if (!this.loaded) this.preLoadShipped += delta;
						this.scheduleSave();
					}
					if (this.sfxEnabled) {
						if (ev.kind === 'approval.requested' || ev.kind === 'question.asked') {
							playOfficeSfx('bell');
						} else if (ev.kind === 'tool.error') {
							playOfficeSfx('error');
						} else if (ev.kind === 'run.finished') {
							if (ev.status === 'failed' || ev.status === 'budget') playOfficeSfx('error');
							else if (ev.status !== 'cancelled' && delta > 0) playOfficeSfx('ship');
						}
					}
					this.bump();
				})
			);
		}

		// 2. Sync company note + per-agent self-written blueprint files across edits/devices.
		this.cleanups.push(
			this.host.notes.onChanged(() => {
				if (!this.saving && !this.saveTimer) {
					void this.loadConfig();
					void this.loadAgentProfiles();
				}
			})
		);

		void this.loadPrefs();
		void this.loadConfig();
		void this.loadAgentProfiles();
		this.bump();
	}

	private async loadPrefs(): Promise<void> {
		try {
			const prefs = await this.host.state.load<DevicePrefs>();
			if (this.disposed) return;
			this.sfxEnabled = Boolean(prefs?.sfx);
		} catch {
			/* ignore preference load errors */
		}
	}

	private fingerprint(): string {
		const c = this.engine.config;
		const parts = this.engine.agents.map(
			(a) =>
				`${a.id}:${a.name}:${a.blueprint.archetype}:${a.blueprint.badge}:${a.blueprint.accent}:${a.blueprint.outfitColor}:${a.blueprint.monitors}:${a.mood}:${a.bubbleText ?? ''}:${a.runsDone}:${a.toolsUsed}`
		);
		return `${c.name}|${c.theme}|${c.skyMode}|${c.shipped}|${this.engine.activity.length}|${parts.join(',')}`;
	}

	bump(): void {
		this.lastFingerprint = this.fingerprint();
		this.version++;
	}

	/** Advance simulation physics once per animation frame (guarded against double ticks). */
	tickFrame(nowMs: number, slowMotion = false): void {
		if (this.lastFrameMs === 0) {
			this.lastFrameMs = nowMs;
			return;
		}
		const rawDt = nowMs - this.lastFrameMs;
		if (rawDt < 8) return;
		this.lastFrameMs = nowMs;
		const dt = slowMotion ? Math.min(rawDt, 40) * 0.25 : Math.min(rawDt, 80);
		this.engine.tick(dt);
		const fp = this.fingerprint();
		if (fp !== this.lastFingerprint) {
			this.lastFingerprint = fp;
			this.version++;
		}
	}

	/** Reset frame delta clock when returning from hidden/backgrounded state. */
	resetFrameClock(): void {
		this.lastFrameMs = 0;
	}

	/** Load any per-agent blueprint notes (`PixelHQ/agents/<slug>.md`) written by user or agents. */
	async loadAgentProfiles(): Promise<void> {
		const prefix = `${AGENTS_FOLDER}/`;
		const notes = this.host.notes
			.list()
			.filter((n) => n.id.startsWith(prefix) && n.id.endsWith('.md'));
		if (notes.length === 0) {
			this.engine.setFileProfiles({});
			this.bump();
			return;
		}
		const loaded: Record<string, AgentBlueprintPatch> = {};
		const bySlug: Record<string, string> = {};
		for (const a of this.engine.agents) {
			bySlug[agentProfileFileName(a.id).toLowerCase()] = a.id;
		}
		await Promise.all(
			notes.map(async (note) => {
				try {
					const text = await this.host.notes.read(note.id);
					if (this.disposed) return;
					const patch = parseAgentProfileMarkdown(text);
					if (!patch) return;
					const fileName = note.id.slice(prefix.length).toLowerCase();
					const rawSlug = fileName.replace(/\.md$/i, '');
					// Match either exact agent id (mapped from slug) or the raw slug itself.
					const matchedId = bySlug[fileName] ?? rawSlug;
					loaded[matchedId] = patch;
					if (rawSlug !== matchedId) loaded[rawSlug] = patch;
				} catch {
					/* skip locked/unreadable profile notes */
				}
			})
		);
		if (this.disposed) return;
		this.engine.setFileProfiles(loaded);
		this.bump();
	}

	async loadConfig(): Promise<void> {
		const exists = this.host.notes.list().some((n) => n.id === COMPANY_PATH);
		if (!exists) {
			this.loaded = true;
			this.locked = false;
			this.error = null;
			this.preLoadShipped = 0;
			this.bump();
			return;
		}
		try {
			const text = await this.host.notes.read(COMPANY_PATH);
			if (this.disposed) return;
			const firstLoad = !this.loaded;
			this.locked = false;
			this.error = null;
			this.loaded = true;
			if (text === this.lastSavedText) {
				this.preLoadShipped = 0;
				return;
			}
			this.lastSavedText = text;
			const parsed = parseCompanyMarkdown(text);
			if (firstLoad && this.preLoadShipped > 0) {
				parsed.shipped += this.preLoadShipped;
				this.preLoadShipped = 0;
				this.scheduleSave();
			} else if (this.engine.config.shipped > parsed.shipped) {
				parsed.shipped = this.engine.config.shipped;
			}
			this.engine.setConfig(parsed);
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
		}, 350);
	}

	async saveNow(force = false): Promise<void> {
		if (this.disposed && !force) return;
		const md = serializeCompanyMarkdown(this.engine.config);
		if (md === this.lastSavedText) return;
		this.saving = true;
		try {
			const exists = this.host.notes.list().some((n) => n.id === COMPANY_PATH);
			if (exists) {
				await this.host.notes.write(COMPANY_PATH, md);
			} else {
				await this.host.notes.create(ROOT_FOLDER, COMPANY_FILE, md);
			}
			this.lastSavedText = md;
			if (!this.disposed) this.error = null;
		} catch (err) {
			if (!this.disposed) {
				if (isVaultLocked(err)) {
					this.locked = true;
				} else {
					this.error = err instanceof Error ? err.message : String(err);
				}
			}
		} finally {
			this.saving = false;
		}
	}

	/** Persist a full JSON blueprint into `PixelHQ/agents/<slug>.md` (and apply immediately). */
	async saveAgentBlueprintFile(
		agentId: string,
		agentName: string,
		patch: AgentBlueprintPatch
	): Promise<boolean> {
		const clean = sanitizeBlueprintPatch(patch);
		if (Object.keys(clean).length === 0) return false;
		const fileName = agentProfileFileName(agentId);
		const path = `${AGENTS_FOLDER}/${fileName}`;
		const md = serializeAgentProfileMarkdown(agentId, agentName, clean);
		this.saving = true;
		try {
			const exists = this.host.notes.list().some((n) => n.id === path);
			if (exists) {
				await this.host.notes.write(path, md);
			} else {
				await this.host.notes.createFolder(AGENTS_FOLDER);
				await this.host.notes.create(AGENTS_FOLDER, fileName, md);
			}
			// Clear company.md manual override so the agent blueprint file is the single source of truth.
			this.engine.resetAgentOverride(agentId);
			await this.loadAgentProfiles();
			this.scheduleSave();
			return true;
		} catch (err) {
			if (!this.disposed) {
				if (isVaultLocked(err)) this.locked = true;
				else this.error = err instanceof Error ? err.message : String(err);
			}
			return false;
		} finally {
			this.saving = false;
		}
	}

	async unlock(): Promise<void> {
		const ok = await this.host.privacy.unlock();
		if (ok) {
			await this.loadConfig();
			await this.loadAgentProfiles();
		}
	}

	clearError(): void {
		this.error = null;
	}

	selectAgent(id: string | null): void {
		this.selectedId = this.selectedId === id ? null : id;
		if (!this.selectedId) {
			this.activityFilter = 'all';
		} else {
			this.studioOpen = false;
		}
	}

	focusAgent(id: string): void {
		if (!this.engine.agents.some((a) => a.id === id)) return;
		this.selectedId = id;
		this.studioOpen = false;
	}

	selectedAgent(): PixelAgent | null {
		void this.version;
		if (!this.selectedId) return null;
		return this.engine.agents.find((a) => a.id === this.selectedId) ?? null;
	}

	setCompanyMeta(name: string, tagline: string): void {
		const trimmed = name.trim();
		if (trimmed) this.engine.config.name = trimmed.slice(0, 32);
		this.engine.config.tagline = tagline.trim().slice(0, 80);
		this.bump();
		this.scheduleSave();
	}

	setTheme(theme: OfficeTheme): void {
		this.engine.config.theme = theme;
		this.bump();
		this.scheduleSave();
	}

	setSkyMode(mode: SkyMode): void {
		this.engine.config.skyMode = mode;
		this.bump();
		this.scheduleSave();
	}

	toggleSfx(): void {
		this.sfxEnabled = !this.sfxEnabled;
		void this.host.state.save({ sfx: this.sfxEnabled });
		if (this.sfxEnabled) playOfficeSfx('purr');
	}

	customizeAgent(id: string, patch: AgentBlueprintPatch, replace = false): void {
		this.engine.customizeAgent(id, patch, replace);
		this.bump();
		this.scheduleSave();
	}

	resetAgentLook(id: string): void {
		this.engine.resetAgentOverride(id);
		this.bump();
		this.scheduleSave();
	}

	sendForCoffee(agentId?: string): void {
		const who = this.engine.sendForCoffee(agentId);
		if (who) {
			this.bump();
		} else {
			this.host.ui.notify('ok', 'No idle agent available for coffee');
		}
	}

	cheerAgent(agentId: string): void {
		if (this.engine.cheerAgent(agentId)) {
			if (this.sfxEnabled) playOfficeSfx('ship');
			this.bump();
		}
	}

	ringBell(): void {
		const waiter = this.engine.ringBell();
		if (this.sfxEnabled) playOfficeSfx('bell');
		if (waiter) this.selectedId = waiter;
		this.bump();
	}

	petCat(): void {
		this.engine.petCat();
		if (this.sfxEnabled) playOfficeSfx('purr');
		this.bump();
	}

	resetCompany(): void {
		const shipped = this.engine.config.shipped;
		const fresh = defaultConfig();
		fresh.shipped = shipped;
		this.engine.setConfig(fresh);
		this.selectedId = null;
		this.activityFilter = 'all';
		this.bump();
		this.scheduleSave();
	}

	runDemo(kind: 'sprint' | 'spawn' | 'approval' | 'party'): void {
		if (this.engine.agents.length === 0) return;
		this.engine.scheduleDemo(kind, (fn, ms) => {
			const t = setTimeout(() => {
				this.demoTimers.delete(t);
				if (this.disposed) return;
				fn();
				this.bump();
			}, ms);
			this.demoTimers.add(t);
		});
		if (this.sfxEnabled) {
			if (kind === 'approval') playOfficeSfx('bell');
			else if (kind === 'party') playOfficeSfx('ship');
		}
		this.bump();
	}

	dispose(): void {
		const hadPendingSave = this.saveTimer !== null;
		if (this.saveTimer) {
			clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		if (hadPendingSave) void this.saveNow(true);
		this.disposed = true;
		for (const t of this.demoTimers) clearTimeout(t);
		this.demoTimers.clear();
		for (const fn of this.cleanups) fn();
		this.cleanups = [];
	}
}
