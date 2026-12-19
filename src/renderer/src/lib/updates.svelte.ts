import type { NewVersion } from '../../../shared/updates';
import { browserEnv } from './autoSync';
import { platform } from './platform';
import { getAppState } from './stores/app.svelte';

/** The first look lets the app settle (and the notes sync). */
const AT_START = 4_000;
const EVERY = 60 * 60_000;
/** Back in front: look again when the last one was longer ago than this. */
const STALE = 30 * 60_000;

/** New versions of the app and of its extensions, found in the background. */
class Updates {
	/** This build and this install can update themselves. */
	can = $state(false);
	found = $state.raw<NewVersion | null>(null);
	checking = $state(false);
	/** The last check went through, so "up to date" is true. */
	checked = $state(false);
	/** Why the last check the user asked for failed. */
	problem = $state('');
	/** Installing: how much is downloaded, 0 to 1. */
	done = $state<number | null>(null);
	#lookedAt = 0;

	/** Look now and then, until the result is called. */
	start(): () => void {
		const look = () => void this.look();
		const back = () => {
			if (Date.now() - this.#lookedAt > STALE) look();
		};
		const first = setTimeout(look, AT_START);
		const tick = setInterval(() => {
			if (browserEnv.visible()) look();
		}, EVERY);
		const offs = [
			browserEnv.on('visible', back),
			browserEnv.on('online', back),
			platform.onUpdateProgress?.((done) => {
				if (this.done !== null) this.done = done;
			})
		];
		void platform.canUpdate?.().then((can) => (this.can = can));
		return () => {
			clearTimeout(first);
			clearInterval(tick);
			for (const off of offs) off?.();
		};
	}

	/** In the background: a failure isn't worth a word, the next one is an hour away. */
	private async look(): Promise<void> {
		if (!browserEnv.online()) return;
		this.#lookedAt = Date.now();
		const { settings } = getAppState();
		if (settings.checkUpdates && (await platform.canUpdate?.())) await this.check(true);
		if (settings.updateExtensions && platform.listExtensions) {
			const { updateExtensions } = await import('./extensions/autoUpdate');
			await updateExtensions().catch(() => {});
		}
	}

	async check(quiet = false): Promise<void> {
		if (this.checking || this.done !== null || !platform.checkUpdate) return;
		this.checking = true;
		const result = await platform.checkUpdate();
		this.checking = false;
		if (result.ok) {
			this.found = result.found;
			this.checked = true;
			this.problem = '';
		} else if (!quiet) this.problem = result.error;
	}

	/** One press: download, install, and the app starts again. */
	async install(): Promise<void> {
		if (!this.found || this.done !== null || !platform.installUpdate) return;
		const app = getAppState();
		this.done = 0;
		try {
			await app.flush();
			const result = await platform.installUpdate();
			if (!result.ok && result.error) app.notify('error', result.error);
		} finally {
			this.done = null;
		}
	}

	/** Not now: the strip stays away until a later version. */
	close(): void {
		if (this.found) getAppState().updateSettings({ closedUpdate: this.found.version });
	}

	get progress(): string {
		const { found, done } = this;
		if (!found || done === null) return '';
		if (done >= 1) return `Installing fr5a ${found.version}…`;
		return `Getting fr5a ${found.version}…${done ? ` ${Math.floor(done * 100)}%` : ''}`;
	}
}

export const updates = new Updates();
