/**
 * Lazy-loaded Svelte runtime for Focus Forge (`app.js`).
 * Shares one live `FocusForgeStore` across full view and side tab mounts.
 */
import { mount, unmount } from 'svelte';
import App from './App.svelte';
import type { ExtensionHost } from './host';
import { FocusForgeStore } from './store.svelte';

export interface FocusForgeApp {
	mountApp(el: HTMLElement, host: ExtensionHost, mode: 'full' | 'side'): () => void;
}

let sharedStore: FocusForgeStore | null = null;
let mountCount = 0;

const app: FocusForgeApp = {
	mountApp(el, host, mode) {
		if (!sharedStore) sharedStore = new FocusForgeStore(host);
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
