/**
 * Lightweight startup bootstrap (`main.js`, no Svelte).
 * Registers Pixel HQ as both a full-screen primary view and a right-side dockable tab,
 * claims `PixelHQ/`, and lazy-loads `app.js` on first mount.
 */
import type { PixelHqApp } from './app';
import { defineExtension, type ExtensionHost } from './host';

export const ROOT_FOLDER = 'PixelHQ';

function mountOffice(mode: 'full' | 'side') {
	return (el: HTMLElement, host: ExtensionHost): (() => void) => {
		let destroyed = false;
		let destroy: (() => void) | null = null;
		const status = document.createElement('p');
		status.setAttribute('aria-busy', 'true');
		status.textContent = 'Opening Pixel HQ…';
		status.style.cssText = 'margin:24px auto;color:var(--text-muted);font-size:13px';
		el.appendChild(status);
		host
			.load<PixelHqApp>('app.js')
			.then((app) => {
				if (destroyed) return;
				status.remove();
				destroy = app.mountApp(el, host, mode);
			})
			.catch((err: unknown) => {
				if (destroyed) return;
				status.removeAttribute('aria-busy');
				status.setAttribute('role', 'alert');
				status.textContent = `Pixel HQ could not load: ${err instanceof Error ? err.message : String(err)}`;
			});
		return () => {
			destroyed = true;
			status.remove();
			destroy?.();
		};
	};
}

defineExtension({
	views: [
		{
			id: 'office',
			label: 'Pixel HQ',
			icon: 'building',
			side: true,
			sideWidth: 380,
			mount: mountOffice('full'),
			sideMount: mountOffice('side')
		}
	],
	activate(host) {
		host.notes.own([ROOT_FOLDER]);
	}
});
