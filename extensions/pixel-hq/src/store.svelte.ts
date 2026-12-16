import type { ExtensionHost } from './host';
import {
	OfficeEngine,
	defaultConfig,
	parseCompanyMarkdown,
	serializeCompanyMarkdown
} from './office/engine';
import { playOfficeSfx } from './office/sfx';
import type {
	AgentRole,
	CustomEmployee,
	HairStyle,
	OfficeTheme,
	PixelAgent,
	SkyMode
} from './office/types';

export const ROOT_FOLDER = 'PixelHQ';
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
		// 1. Live host agent roster + events.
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

		// 2. Sync company note across devices/edits (never clobbering pending local saves).
		this.cleanups.push(
			this.host.notes.onChanged(() => {
				if (!this.saving && !this.saveTimer) void this.loadConfig();
			})
		);

		void this.loadPrefs();
		void this.loadConfig();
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
			(a) => `${a.id}:${a.name}:${a.mood}:${a.bubbleText ?? ''}:${a.runsDone}:${a.toolsUsed}`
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

	async unlock(): Promise<void> {
		const ok = await this.host.privacy.unlock();
		if (ok) await this.loadConfig();
	}

	clearError(): void {
		this.error = null;
	}

	selectAgent(id: string | null): void {
		this.selectedId = this.selectedId === id ? null : id;
		if (!this.selectedId) this.activityFilter = 'all';
	}

	focusAgent(id: string): void {
		if (!this.engine.agents.some((a) => a.id === id)) return;
		this.selectedId = id;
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

	addEmployee(name: string, role: AgentRole): boolean {
		const emp = this.engine.addCustomEmployee(name, role);
		if (!emp) {
			this.host.ui.notify('error', 'All 8 office desks are full');
			return false;
		}
		this.selectedId = emp.id;
		this.bump();
		this.scheduleSave();
		return true;
	}

	removeEmployee(id: string): void {
		this.engine.removeCustomEmployee(id);
		if (this.selectedId === id) {
			this.selectedId = null;
			this.activityFilter = 'all';
		}
		this.bump();
		this.scheduleSave();
	}

	customizeAgent(
		id: string,
		patch: Partial<Pick<CustomEmployee, 'name' | 'role' | 'hair' | 'shirt' | 'skin' | 'glasses'>>
	): void {
		this.engine.customizeAgent(id, patch);
		this.bump();
		this.scheduleSave();
	}

	sendForCoffee(agentId?: string): void {
		const who = this.engine.sendForCoffee(agentId);
		if (who) {
			this.bump();
		} else {
			this.host.ui.notify('ok', 'Everyone is already busy or on break');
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

	resetDefaults(): void {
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

	cycleHair(agent: PixelAgent): void {
		const next = ((agent.hair + 1) % 6) as HairStyle;
		this.customizeAgent(agent.id, { hair: next });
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
