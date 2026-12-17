/**
 * Startup bootstrap (`main.js`): no Svelte, no store. It registers the view and claims the
 * Money folder; the UI itself lives in `app.js`, loaded when the view first opens.
 */
import type { MoneyApp } from './app';
import { moneyDocs, moneyTools } from './aiTools';
import { mountBars } from './chatViews';
import { defineExtension, type ExtensionHost } from './host';
import { blockedFolders, cleanBookNames, cleanRootPath, DEFAULT_ROOT } from './root';
import type { WidgetRelay } from './widget';

// Home-screen widget presses wait here until the app mounts (a cold start lands before it).
let pendingAction: string | null = null;
let onAction: ((action: string) => void) | null = null;
const relay: WidgetRelay = {
	take() {
		const a = pendingAction;
		pendingAction = null;
		return a;
	},
	listen(cb) {
		onAction = cb;
		return () => {
			if (onAction === cb) onAction = null;
		};
	}
};

function mountMoney(el: HTMLElement, host: ExtensionHost): () => void {
	let destroyed = false;
	let destroy: (() => void) | null = null;
	const status = document.createElement('p');
	status.setAttribute('aria-busy', 'true');
	status.textContent = 'Loading Money…';
	status.style.cssText = 'margin:24px auto;color:var(--text-muted)';
	el.appendChild(status);
	host
		.load<MoneyApp>('app.js')
		.then((app) => {
			if (destroyed) return;
			status.remove();
			destroy = app.mountApp(el, host, relay);
		})
		.catch((err: unknown) => {
			if (destroyed) return;
			status.removeAttribute('aria-busy');
			status.setAttribute('role', 'alert');
			status.textContent = `Money could not load: ${err instanceof Error ? err.message : String(err)}`;
		});
	return () => {
		destroyed = true;
		status.remove();
		destroy?.();
	};
}

let activeHost: ExtensionHost | null = null;

defineExtension({
	tools: moneyTools(() => activeHost),
	docs: (ai) => moneyDocs(activeHost, ai),
	chatViews: { bars: mountBars },
	views: [
		{
			id: 'money',
			label: 'Money',
			icon: 'wallet',
			side: true,
			sideWidth: 390,
			mount: mountMoney
		}
	],
	activate(host) {
		let alive = true;
		activeHost = host;
		// Claim the root folder at startup so Money logs stay hidden from Notes before the view opens.
		host.notes.own([DEFAULT_ROOT]);
		const offWidget = host.widget?.onAction((action) => {
			if (onAction) onAction(action);
			else pendingAction = action;
			host.ui.showView('money');
		});
		void host.state
			.load<{ root?: unknown; aiBlocked?: unknown }>()
			.then((saved) => {
				if (!alive) return;
				const root = cleanRootPath(saved?.root);
				if (root !== DEFAULT_ROOT) host.notes.own([root]);
				// Books kept from the AI stay out of chats before the view ever opens.
				host.ai?.block(blockedFolders(root, cleanBookNames(saved?.aiBlocked)));
			})
			.catch(() => {
				// Keep default root ownership if device state fails to load.
			});
		return () => {
			alive = false;
			offWidget?.();
			if (activeHost === host) activeHost = null;
		};
	}
});
