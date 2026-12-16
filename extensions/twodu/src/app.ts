import { mount, unmount } from 'svelte';
import App from './App.svelte';
import type { ExtensionHost } from './host';
import { TwoduStore } from './store.svelte';

export interface TwoduApp {
	mountApp(el: HTMLElement, host: ExtensionHost): () => void;
}

/** Shared by the full view and the side tab, so switching keeps the tab and the data. */
let store: TwoduStore | null = null;
let users = 0;

const app: TwoduApp = {
	mountApp(el, host) {
		store ??= new TwoduStore(host);
		const mine = store;
		if (users++ === 0) mine.start();
		const instance = mount(App, { target: el, props: { store: mine } });
		return () => {
			void unmount(instance);
			if (--users === 0) mine.stop();
		};
	}
};
globalThis.__fr5a.define(app);
