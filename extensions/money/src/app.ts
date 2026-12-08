/**
 * The Money UI (`app.js`): the Svelte runtime, the store and every screen. `main.js` loads it
 * the first time the Money view opens, so startup only pays for the small bootstrap.
 */
import { mount, unmount } from 'svelte';
import App from './App.svelte';
import type { ExtensionHost } from './host';
import type { WidgetRelay } from './widget';

/** What `app.js` passes to `__fr5a.define`. */
export interface MoneyApp {
	mountApp(el: HTMLElement, host: ExtensionHost, widget?: WidgetRelay): () => void;
}

const app: MoneyApp = {
	mountApp(el, host, widget) {
		const instance = mount(App, { target: el, props: { host, widget } });
		return () => {
			void unmount(instance);
		};
	}
};

globalThis.__fr5a.define(app);
