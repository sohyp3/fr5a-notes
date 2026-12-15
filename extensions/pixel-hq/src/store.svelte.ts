import type { ExtensionHost } from './host';
import {
	OfficeEngine,
	defaultConfig,
	parseCompanyMarkdown,
	serializeCompanyMarkdown
} from './office/engine';
import type { AgentRole, CustomEmployee, HairStyle, OfficeTheme, PixelAgent } from './office/types';

export const ROOT_FOLDER = 'PixelHQ';
export const COMPANY_FILE = 'company.md';
export const COMPANY_PATH = `${ROOT_FOLDER}/${COMPANY_FILE}`;

function isVaultLocked(err: unknown): boolean {
	return err instanceof Error && err.name === 'VaultLockedError';
}

export class PixelHqStore {
	readonly engine = new OfficeEngine();

	/** Increments whenever non-canvas UI (badges, inspector, feed, studio) should refresh. */
	version = $state(0);
	selectedId = $state<string | null>(null);
	studioOpen = $state(false);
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
					if (this.engine.config.shipped !== beforeShipped) {
						this.scheduleSave();
					}
					this.bump();
				})
			);
		}

		// 2. Sync company note across devices/edits.
		this.cleanups.push(
			this.host.notes.onChanged(() => {
				if (!this.saving) void this.loadConfig();
			})
		);

		void this.loadConfig();
		this.bump();
	}

	private fingerprint(): string {
		const c = this.engine.config;
		const parts = this.engine.agents.map(
			(a) => `${a.id}:${a.mood}:${a.bubbleText ?? ''}:${a.runsDone}:${a.toolsUsed}`
		);
		return `${c.name}|${c.theme}|${c.shipped}|${this.engine.activity.length}|${parts.join(',')}`;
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

	async loadConfig(): Promise<void> {
		const exists = this.host.notes.list().some((n) => n.id === COMPANY_PATH);
		if (!exists) {
			this.loaded = true;
			this.locked = false;
			this.error = null;
			this.bump();
			return;
		}
		try {
			const text = await this.host.notes.read(COMPANY_PATH);
			if (this.disposed) return;
			this.locked = false;
			this.error = null;
			this.loaded = true;
			if (text === this.lastSavedText) return;
			this.lastSavedText = text;
			const parsed = parseCompanyMarkdown(text);
			// Preserve live shipped bumps if already higher in memory during an active session.
			if (this.engine.config.shipped > parsed.shipped) {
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

	async saveNow(): Promise<void> {
		if (this.disposed) return;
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
			this.error = null;
		} catch (err) {
			if (isVaultLocked(err)) {
				this.locked = true;
			} else {
				this.error = err instanceof Error ? err.message : String(err);
			}
		} finally {
			this.saving = false;
		}
	}

	async unlock(): Promise<void> {
		const ok = await this.host.privacy.unlock();
		if (ok) await this.loadConfig();
	}

	selectAgent(id: string | null): void {
		this.selectedId = this.selectedId === id ? null : id;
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

	addEmployee(name: string, role: AgentRole): void {
		const emp = this.engine.addCustomEmployee(name, role);
		this.selectedId = emp.id;
		this.bump();
		this.scheduleSave();
	}

	removeEmployee(id: string): void {
		this.engine.removeCustomEmployee(id);
		if (this.selectedId === id) this.selectedId = null;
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

	resetDefaults(): void {
		const shipped = this.engine.config.shipped;
		const fresh = defaultConfig();
		fresh.shipped = shipped;
		this.engine.setConfig(fresh);
		this.selectedId = null;
		this.bump();
		this.scheduleSave();
	}

	runDemo(kind: 'sprint' | 'spawn' | 'approval' | 'party'): void {
		this.engine.scheduleDemo(kind, (fn, ms) => {
			const t = setTimeout(() => {
				this.demoTimers.delete(t);
				if (this.disposed) return;
				const prev = this.engine.config.shipped;
				fn();
				if (this.engine.config.shipped !== prev) this.scheduleSave();
				this.bump();
			}, ms);
			this.demoTimers.add(t);
		});
		this.bump();
	}

	cycleHair(agent: PixelAgent): void {
		const next = ((agent.hair + 1) % 6) as HairStyle;
		this.customizeAgent(agent.id, { hair: next });
	}

	dispose(): void {
		this.disposed = true;
		if (this.saveTimer) {
			clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		for (const t of this.demoTimers) clearTimeout(t);
		this.demoTimers.clear();
		for (const fn of this.cleanups) fn();
		this.cleanups = [];
	}
}
