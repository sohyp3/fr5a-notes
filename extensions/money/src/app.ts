/**
 * The Money UI (`app.js`): the Svelte runtime, the store and every screen. `main.js` loads it
 * the first time the Money view opens, so startup only pays for the small bootstrap.
 */
import { mount, unmount } from 'svelte';
import { docs, runTool } from './ai';
import App from './App.svelte';
import type { ExtensionHost } from './host';
import type { WidgetRelay } from './widget';

/** What `app.js` passes to `__fr5a.define`. */
export interface MoneyApp {
	mountApp(el: HTMLElement, host: ExtensionHost, widget?: WidgetRelay): () => void;
	/** Run one AI tool call (`aiTools.ts`). */
	runTool: typeof runTool;
	/** The `money_docs` text (`aiTools.ts`). */
	docs: typeof docs;
}

const app: MoneyApp = {
	mountApp(el, host, widget) {
		const instance = mount(App, { target: el, props: { host, widget } });
		return () => {
			void unmount(instance);
		};
	},
	runTool,
	docs
};

globalThis.__fr5a.define(app);
