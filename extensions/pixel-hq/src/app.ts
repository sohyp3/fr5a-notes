/**
 * Lazy-loaded Svelte runtime for Pixel HQ (`app.js`).
 * Shares one live `PixelHqStore` while either the full view or side panel is mounted
 * so switching between full screen and side tab keeps the exact same office state.
 */
import { mount, unmount } from 'svelte';
import App from './App.svelte';
import type { ExtensionHost } from './host';
import { PixelHqStore } from './store.svelte';

export interface PixelHqApp {
	mountApp(el: HTMLElement, host: ExtensionHost, mode: 'full' | 'side'): () => void;
}

let sharedStore: PixelHqStore | null = null;
let mountCount = 0;

const app: PixelHqApp = {
	mountApp(el, host, mode) {
		if (!sharedStore) sharedStore = new PixelHqStore(host);
		mountCount++;
		const store = sharedStore;
		const instance = mount(App, { target: el, props: { host, store, mode } });
		let freed = false;
		return () => {
			if (freed) return;
			freed = true;
			void unmount(instance);
			mountCount = Math.max(0, mountCount - 1);
			if (mountCount === 0 && sharedStore) {
				sharedStore.dispose();
				sharedStore = null;
			}
		};
	}
};

globalThis.__fr5a.define(app);
