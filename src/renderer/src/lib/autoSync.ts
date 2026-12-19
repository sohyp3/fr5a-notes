import type { SyncOutcome } from './sync';

/** Syncs this long after the last edit. */
export const AFTER_EDIT = 20_000;
/** Looks for changes from elsewhere this often while the app is in front. */
export const EVERY = 5 * 60_000;
/** Back in front: no need for another sync this soon after one. */
export const FRESH = 30_000;
/** The first sync lets the app settle. */
export const AT_START = 1_500;
/** One that couldn't run now tries again this much later. */
export const RETRY = 5_000;

/** The notes app around it (the store). */
export interface SyncApp {
	/** The store's sync, in the background: nothing opens or covers what the user does. */
	sync(): Promise<SyncOutcome>;
	/** Not now: another sync runs, the user is typing, or looks at what it would commit. */
	busy(): boolean;
}

/** The browser around it: network, visibility and focus. */
export interface SyncEnv {
	online(): boolean;
	visible(): boolean;
	/** `online`: the network came back; `visible` / `focus`: the app came to the front. */
	on(event: 'online' | 'visible' | 'focus', cb: () => void): () => void;
}

export const browserEnv: SyncEnv = {
	online: () => navigator.onLine,
	visible: () => document.visibilityState !== 'hidden',
	on(event, cb) {
		if (event !== 'visible') {
			window.addEventListener(event, cb);
			return () => window.removeEventListener(event, cb);
		}
		const shown = () => {
			if (document.visibilityState !== 'hidden') cb();
		};
		document.addEventListener('visibilitychange', shown);
		return () => document.removeEventListener('visibilitychange', shown);
	}
};

type Timer = ReturnType<typeof setTimeout>;

/**
 * Syncs the notes by itself, with whatever git remote they have: at start, after edits, every
 * few minutes, when the app or the network comes back, and as the app closes. Every sync goes
 * both ways, so one that failed needs no care: the next sends what it left.
 */
export class AutoSync {
	#app: SyncApp;
	#env: SyncEnv;
	#offs: (() => void)[] | null = null;
	/** The sync after an edit: the next edit pushes it back. */
	#afterEdit: Timer | undefined;
	/** The first one, or another try: edits don't push it back. */
	#soon: Timer | undefined;
	#syncedAt = 0;
	#dirty = false;

	constructor(app: SyncApp, env: SyncEnv = browserEnv) {
		this.#app = app;
		this.#env = env;
	}

	/** There are edits no sync has sent or is sending. */
	get dirty(): boolean {
		return this.#dirty;
	}

	/** Start syncing (no-op while it does). */
	start(): void {
		if (this.#offs) return;
		const tick = setInterval(() => {
			if (this.#env.visible()) void this.run();
		}, EVERY);
		const back = () => {
			if (Date.now() - this.#syncedAt > FRESH) void this.run();
		};
		this.#offs = [
			() => clearInterval(tick),
			this.#env.on('online', () => void this.run()),
			this.#env.on('visible', back),
			this.#env.on('focus', back)
		];
		this.#again(AT_START);
	}

	stop(): void {
		this.#clear();
		for (const off of this.#offs ?? []) off();
		this.#offs = null;
	}

	/** Notes changed on this device: sync once things are quiet. */
	edited(): void {
		this.#dirty = true;
		if (!this.#offs) return;
		clearTimeout(this.#afterEdit);
		this.#afterEdit = setTimeout(() => void this.run(), AFTER_EDIT);
	}

	/**
	 * A sync begins, the user's own included: it takes every edit so far. Call the result with
	 * how it ended.
	 */
	began(): (out: SyncOutcome) => void {
		this.#clear();
		const took = this.#dirty;
		this.#dirty = false;
		return ({ status }) => {
			if (status !== 'ok') this.#dirty ||= took;
			// One that failed may try again as soon as the app comes back.
			if (status !== 'error' && status !== 'busy') this.#syncedAt = Date.now();
		};
	}

	/** Sync now, or once the user pauses. */
	async run(): Promise<void> {
		// Offline: the network coming back starts the next one.
		if (!this.#env.online()) return;
		if (this.#app.busy() || (await this.#app.sync()).status === 'busy') this.#again(RETRY);
	}

	/** The app closes or goes to the background: send what isn't sent yet. */
	async leave(): Promise<void> {
		if (this.#offs && this.#dirty) await this.run();
	}

	/**
	 * Sync for someone who waits for it, at most `ms`: true once everything here is sent. A sync
	 * under way goes first, since it may have started before the last edit.
	 */
	async send(ms: number): Promise<boolean> {
		let late: Timer | null | undefined;
		const timeout = new Promise<false>((r) => {
			late = setTimeout(() => {
				late = null;
				r(false);
			}, ms);
		});
		const sent = async () => {
			while (late !== null && this.#env.online()) {
				const { status } = await this.#app.sync();
				if (status !== 'busy') return status === 'ok';
				await new Promise((r) => setTimeout(r, 100));
			}
			return false;
		};
		return Promise.race([sent(), timeout]).finally(() => clearTimeout(late ?? undefined));
	}

	#again(ms: number): void {
		clearTimeout(this.#soon);
		if (this.#offs) this.#soon = setTimeout(() => void this.run(), ms);
	}

	#clear(): void {
		clearTimeout(this.#afterEdit);
		clearTimeout(this.#soon);
	}
}
