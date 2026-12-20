import { Capacitor } from '@capacitor/core';
import { createCapacitorPlatform } from './api.capacitor';
import { createDesktopPlatform, isDesktop } from './desktop';
import type { PlatformApi } from './types';

export type { PlatformApi } from './types';

/** Pick the host implementation once, at startup. */
function selectPlatform(): PlatformApi {
	if (isDesktop()) return createDesktopPlatform();
	const id = Capacitor.getPlatform();
	if (id === 'android' || id === 'ios') return createCapacitorPlatform();
	// The browser build (vite.web.config.ts): the same host on Capacitor's web
	// platform — notes in IndexedDB, state in localStorage.
	if (id === 'web' && import.meta.env.VITE_FR5A_WEB === '1') return createCapacitorPlatform();
	throw new Error('fr5a: no platform implementation available for this host');
}

/**
 * Dev builds log every note write with its caller, so a stray write (one that
 * bumps an unedited note's mtime, or lands in the wrong note) shows who made it.
 * It wraps a copy: on desktop the host is the preload's `contextBridge` object,
 * which is frozen.
 */
function withWriteLog(host: PlatformApi): PlatformApi {
	const write = host.writeNote.bind(host);
	return {
		...host,
		writeNote: (id, ...args) => {
			console.debug('[writeNote]', id, new Error().stack?.split('\n').slice(2).join('\n'));
			return write(id, ...args);
		}
	};
}

/** The host itself: note files exactly as they are on disk. */
export const hostPlatform: PlatformApi = import.meta.env.DEV
	? withWriteLog(selectPlatform())
	: selectPlatform();

// The web e2e build only (e2e/playwright.full.config.ts): its specs call what no button does.
if (import.meta.env.VITE_FR5A_E2E === '1')
	(window as { __fr5aPlatform?: PlatformApi }).__fr5aPlatform = hostPlatform;

/**
 * True on the phone/tablet hosts (Android, iOS): on-screen keyboard, no hover,
 * touch-sized controls. Derived from the chosen host — never true on desktop,
 * where `platform` is the usual `process.platform` id.
 */
export const isMobile = hostPlatform.platform === 'android' || hostPlatform.platform === 'ios';

/**
 * What the app talks to: a copy of the host's methods. Encryption, while
 * switched on, swaps in wrappers that decrypt on read and encrypt on write
 * (`vault/wrap.ts`), and puts the host's own methods back when switched off,
 * so the feature costs nothing per call when it's off.
 */
export const platform: PlatformApi = { ...hostPlatform };
