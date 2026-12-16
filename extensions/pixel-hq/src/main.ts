/**
 * Lightweight startup bootstrap (`main.js`, no Svelte).
 * Registers Pixel HQ as both a full-screen primary view and a right-side dockable tab,
 * exposes `pixel_hq_set_look` so agents can write their own HQ station blueprint,
 * claims `PixelHQ/`, and lazy-loads `app.js` on first mount.
 */
import type { PixelHqApp } from './app';
import { defineExtension, type ExtensionHost } from './host';
import {
	agentProfileFileName,
	sanitizeBlueprintPatch,
	serializeAgentProfileMarkdown
} from './office/profile';

export const ROOT_FOLDER = 'PixelHQ';
export const AGENTS_FOLDER = `${ROOT_FOLDER}/agents`;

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
			sideWidth: 400,
			mount: mountOffice('full'),
			sideMount: mountOffice('side')
		}
	],
	tools: [
		{
			name: 'pixel_hq_set_look',
			description:
				'Define or update how an agent looks and what gear sits on its workstation in Pixel HQ (writes PixelHQ/agents/<id>.md with user approval).',
			parameters: {
				type: 'object',
				properties: {
					agentId: {
						type: 'string',
						description: 'Agent id to style (e.g. "cyber-sec", "main", or "local:openai").'
					},
					agentName: {
						type: 'string',
						description: 'Optional display name for the blueprint note heading.'
					},
					blueprint: {
						type: 'object',
						description:
							'Visual blueprint fields: archetype, badge, outfit, outfitColor, headwear, visor, glasses, skin, accent, desk, monitors, screen, props (up to 3), aura, idleText, emblem (8x8 pixel strings).'
					}
				},
				required: ['agentId', 'blueprint']
			},
			async run(args, ctx, host) {
				const refused = ctx.canAccessFolder(ROOT_FOLDER);
				if (refused) return refused;
				const rawId = typeof args.agentId === 'string' ? args.agentId.trim() : '';
				if (!rawId) return 'agentId is required.';
				const clean = sanitizeBlueprintPatch(args.blueprint);
				if (Object.keys(clean).length === 0) {
					return 'No valid blueprint fields were provided.';
				}
				const fileName = agentProfileFileName(rawId);
				const path = `${AGENTS_FOLDER}/${fileName}`;
				const displayName =
					typeof args.agentName === 'string' && args.agentName.trim()
						? args.agentName.trim()
						: rawId;
				const after = serializeAgentProfileMarkdown(rawId, displayName, clean);
				const exists = host.notes.list().some((n) => n.id === path);
				let before = '';
				if (exists) {
					try {
						before = await host.notes.read(path);
					} catch {
						before = '';
					}
				}
				return ctx.propose({
					label: `Pixel HQ · ${displayName}`,
					summary: [
						`${exists ? 'Update' : 'Create'} ${path}`,
						clean.archetype ? `Archetype: ${clean.archetype}` : undefined,
						clean.badge ? `Badge: ${clean.badge}` : undefined,
						clean.props?.length ? `Props: ${clean.props.join(', ')}` : undefined
					].filter((s): s is string => Boolean(s)),
					before,
					after,
					async apply() {
						if (exists) {
							await host.notes.write(path, after);
						} else {
							await host.notes.createFolder(AGENTS_FOLDER);
							await host.notes.create(AGENTS_FOLDER, fileName, after);
						}
						return `Saved Pixel HQ blueprint for ${displayName} at ${path}.`;
					}
				});
			}
		}
	],
	activate(host) {
		host.notes.own([ROOT_FOLDER]);
	}
});
