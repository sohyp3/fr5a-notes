import type { ExtPackageFile, InstalledExt } from '../../../../shared/extApi';
import {
	downloadOfficial,
	loadOfficial,
	OFFICIAL_KEY,
	OFFICIAL_URL,
	officialState
} from './official';
import { platform } from '../platform';
import { installNow, isOnScreen, loadErrors } from './installed.svelte';
import { loadExtState, saveExtState } from './registry';

/** Host-owned entry under the `ext` state key: updates that didn't load (`id` -> version). */
const FAILED_STATE = '.failedUpdates';
/** Versions that ask for more than the user allowed; Settings offers them. Until the next start. */
const waits = new Map<string, string>();

const permissions = (ext: InstalledExt | ExtPackageFile) => ext.manifest.permissions ?? [];

/**
 * Bring the official extensions on this device up to date, with nobody asked: so only from a
 * signed list, never one that is on screen, and never one that wants new permissions.
 */
export async function updateExtensions(): Promise<void> {
	if (!OFFICIAL_URL || !OFFICIAL_KEY) return;
	const installed = (await platform.listExtensions?.()) ?? [];
	if (!installed.length) return;
	const list = await loadOfficial(platform.httpFetch);
	const failed = (await loadExtState<Record<string, string>>(FAILED_STATE)) ?? {};
	for (const ext of list) {
		const { id, version } = ext;
		if (officialState(ext, installed) !== 'update' || isOnScreen(id)) continue;
		if (failed[id] === version || waits.get(id) === version) continue;
		try {
			const pkg = await downloadOfficial(platform.httpFetch, ext);
			const allowed = permissions(installed.find((i) => i.manifest.id === id)!);
			if (permissions(pkg).some((p) => !allowed.includes(p))) {
				waits.set(id, version);
				continue;
			}
			const old = await platform.readExtensionPackage?.(id);
			// Opened while it was on its way: next time.
			if (!old || isOnScreen(id)) continue;
			await installNow(pkg);
			if (!loadErrors[id]) continue;
			await installNow(old);
			failed[id] = version;
			await saveExtState(FAILED_STATE, failed);
		} catch {
			// One that can't be had now doesn't keep the others from updating.
		}
	}
}
