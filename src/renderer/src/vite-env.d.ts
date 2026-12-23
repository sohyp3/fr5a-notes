/// <reference types="svelte" />
/// <reference types="vite/client" />

// The typed IPC bridge exposed by the preload script (contextBridge).
import type { Api } from '../../preload/index';

declare global {
	interface ImportMetaEnv {
		/** Space-separated origins the CSP lets the renderer fetch (build-info.ts `connectSrc`). */
		readonly VITE_FR5A_CONNECT_SRC: string;
		/** The official extensions' web folder, or '' (build-info.ts `extensionsUrl`). */
		readonly VITE_FR5A_EXTENSIONS_URL?: string;
		/** The app's updates folder, or '' (build-info.ts `updateUrl`). */
		readonly VITE_FR5A_UPDATE_URL?: string;
		/** The armored public key updates are signed with, or '' (build-info.ts `updateKey`). */
		readonly VITE_FR5A_UPDATE_PUBKEY?: string;
		/** '1' in the browser build (vite.web.config.ts): run the Capacitor host on web. */
		readonly VITE_FR5A_WEB?: string;
	}
	interface Window {
		api: Api;
	}
	/** package.json version, set at build time (build-info.ts). */
	const __APP_VERSION__: string;
	/** Short commit the build came from (`+` = uncommitted changes); '' outside git. */
	const __APP_COMMIT__: string;
	/** package.json `build.appId`. */
	const __APP_ID__: string;
	/** package.json `name`, which is also the Linux package's. */
	const __APP_PACKAGE__: string;
}

export {};

/** What compiled components call (draw/frame.ts); Svelte ships no types for it. */
declare module 'svelte/internal/client';
