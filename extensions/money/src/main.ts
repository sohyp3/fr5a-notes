import { mount, unmount } from 'svelte';
import App from './App.svelte';
import { defineExtension, type ExtensionHost } from './host';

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
	]
});
