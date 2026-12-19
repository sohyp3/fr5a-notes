import { Capacitor, registerPlugin } from '@capacitor/core';
import { compareVersions } from '../../../../shared/extPackage';
import { getText, unavailable, type Fetch, type Pgp } from '../../../../shared/signed';
import { newestRelease, updateFor, type ReleaseFile } from '../../../../shared/updates';
import type { PlatformApi } from './types';

type UpdateApi = Pick<
	PlatformApi,
	'canUpdate' | 'checkUpdate' | 'installUpdate' | 'onUpdateProgress'
>;

/**
 * App-local native plugin (Android only): `android/app/…/ApkInstallerPlugin.java`.
 */
const ApkInstaller = registerPlugin<{
	install(options: ReleaseFile & { url: string }): Promise<{ opened: boolean }>;
	clean(): Promise<void>;
	addListener(
		event: 'progress',
		cb: (data: { done: number }) => void
	): Promise<{ remove(): Promise<void> }>;
}>('ApkInstaller');

const URL_BASE: string = import.meta.env.VITE_FR5A_UPDATE_URL ?? '';
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The app's own updates on the Capacitor hosts; iOS has none. */
export function updateApi(fetch: Fetch): UpdateApi {
	if (!URL_BASE) return {};
	const host = Capacitor.getPlatform();
	return host === 'android' ? androidUpdates(fetch) : host === 'web' ? webUpdates(fetch) : {};
}

function androidUpdates(fetch: Fetch): UpdateApi {
	let next: ReleaseFile | null = null;
	const from = {
		url: URL_BASE,
		key: import.meta.env.VITE_FR5A_UPDATE_PUBKEY ?? '',
		app: __APP_ID__
	};
	return {
		canUpdate: async () => true,
		async checkUpdate() {
			try {
				const { version, notes, ...release } = await newestRelease(
					fetch,
					from,
					() => import('openpgp/lightweight') as Promise<Pgp>
				);
				next = updateFor({ version, notes, ...release }, 'apk', __APP_VERSION__);
				if (!next) void ApkInstaller.clean().catch(() => {});
				return { ok: true, found: next && { version, notes } };
			} catch (err) {
				return { ok: false, error: messageOf(err) };
			}
		},
		async installUpdate() {
			if (!next) return { ok: false, error: 'There is no update to install.' };
			try {
				const { opened } = await ApkInstaller.install({ ...next, url: `${from.url}/${next.name}` });
				return opened ? { ok: true } : { ok: false, error: null };
			} catch (err) {
				return { ok: false, error: messageOf(err) };
			}
		},
		onUpdateProgress(cb) {
			const handle = ApkInstaller.addListener('progress', ({ done }) => cb(done));
			return () => void handle.then((h) => h.remove());
		}
	};
}

/** The page is always the newest after a reload; `version.json` beside it says when one helps. */
function webUpdates(fetch: Fetch): UpdateApi {
	return {
		canUpdate: async () => true,
		async checkUpdate() {
			try {
				const url = new URL('version.json', document.baseURI).href;
				const text = await getText(fetch, url, 'the updates');
				let version: unknown;
				try {
					version = (JSON.parse(text) as { version?: unknown }).version;
				} catch {
					// Reported below.
				}
				if (typeof version !== 'string') throw unavailable('the updates');
				const newer = compareVersions(version, __APP_VERSION__) > 0;
				return { ok: true, found: newer ? { version, notes: '' } : null };
			} catch (err) {
				return { ok: false, error: messageOf(err) };
			}
		},
		async installUpdate() {
			location.reload();
			return { ok: true };
		}
	};
}
