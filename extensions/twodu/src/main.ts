/** Startup part (no Svelte): the view, its side tab and the AI tools. The UI loads on first open. */
import type { TwoduApp } from './app';
import type { ExtDefinition, ExtensionHost } from './host';
import { tools } from './tools';

function mount(el: HTMLElement, host: ExtensionHost): () => void {
	let gone = false;
	let destroy: (() => void) | null = null;
	const status = document.createElement('p');
	status.style.cssText = 'margin:24px;text-align:center;color:var(--text-muted);font-size:13px';
	status.textContent = 'Opening 2du…';
	el.appendChild(status);
	host
		.load<TwoduApp>('app.js')
		.then((app) => {
			if (gone) return;
			status.remove();
			destroy = app.mountApp(el, host);
		})
		.catch((err: unknown) => {
			if (gone) return;
			status.setAttribute('role', 'alert');
			status.textContent = `2du could not open: ${err instanceof Error ? err.message : String(err)}`;
		});
	return () => {
		gone = true;
		status.remove();
		destroy?.();
	};
}

const definition: ExtDefinition = {
	views: [{ id: 'home', label: '2du', icon: 'todo', side: true, sideWidth: 380, mount }],
	tools
};
globalThis.__fr5a.define(definition);
