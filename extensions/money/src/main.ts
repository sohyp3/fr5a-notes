import { mount, unmount } from 'svelte';
import App from './App.svelte';
import { defineExtension, type ExtensionHost } from './host';
import { cleanRootPath, DEFAULT_ROOT, type MoneyDeviceState } from './store.svelte';

function mountMoney(el: HTMLElement, host: ExtensionHost): () => void {
	const app = mount(App, { target: el, props: { host } });
	return () => {
		void unmount(app);
	};
}

defineExtension({
	views: [
		{
			id: 'money',
			label: 'Money',
			icon: 'wallet',
			mount: mountMoney
		}
	],
	activate(host) {
		let alive = true;
		// Claim the root folder at startup so Money logs stay hidden from Notes before the view opens.
		host.notes.own([DEFAULT_ROOT]);
		void host.state
			.load<Partial<MoneyDeviceState>>()
			.then((saved) => {
				if (!alive) return;
				const root = cleanRootPath(saved?.root);
				if (root !== DEFAULT_ROOT) host.notes.own([root]);
			})
			.catch(() => {
				// Keep default root ownership if device state fails to load.
			});
		return () => {
			alive = false;
		};
	}
});
