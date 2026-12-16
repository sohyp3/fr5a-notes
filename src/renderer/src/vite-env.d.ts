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
}

export {};
