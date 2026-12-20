<script lang="ts">
	import { getAppState } from '../stores/app.svelte';
	import { platform } from '../platform';
	import { baseOf, cleanName } from '../../../../shared/paths';
	import ActionMenu, { type MenuItem } from './ActionMenu.svelte';

	const app = getAppState();
	const menu = $derived(app.folderMenu);

	async function newFolderIn(parent: string): Promise<void> {
		const name = await app.prompt({
			title: `New folder in ${baseOf(parent)}`,
			label: 'Folder name',
			value: '',
			confirm: 'Create',
			check: (v) => (cleanName(v) ? null : 'Enter a name.')
		});
		if (name === null) return;
		try {
			const rel = await platform.createFolder(cleanName(name), parent);
			await app.refresh();
			if (!app.isFolderExpanded(parent, parent.split('/').length - 1))
				app.toggleFolderExpanded(parent, parent.split('/').length - 1);
			app.selectFolder(rel);
		} catch (err) {
			app.notify('error', err instanceof Error ? err.message : String(err));
		}
	}

	const items = $derived.by((): MenuItem[] => {
		if (!menu) return [];
		const path = menu.path;
		const hidden = app.folderHidden(path);
		const items: MenuItem[] = [
			{ label: 'New folder inside…', icon: 'plus', action: () => void newFolderIn(path) },
			{ label: 'Rename…', icon: 'rename', action: () => void app.renameFolder(path) },
			{ label: 'Move to…', icon: 'move', action: () => app.openMove('folder', path) }
		];
		items.push(
			...app.extFolderMenu(path).map((item, i) => (i ? item : { ...item, divider: true }))
		);
		if (app.settings.ai)
			items.push({
				label: !hidden
					? 'Hide from AI (encrypts)'
					: app.folderEncrypted(path)
						? 'Let AI read (stays encrypted)'
						: 'Let AI read',
				icon: 'shield',
				divider: true,
				disabled: hidden?.via === 'parent',
				hint: hidden?.via === 'parent' ? `via ${baseOf(hidden.folder) || 'Everything'}` : undefined,
				action: () => void (hidden ? app.unhideFolderFromAi(path) : app.hideFolderFromAi(path))
			});
		if (app.vault) {
			if (app.folderHas(path, false))
				items.push({
					label: 'Encrypt all notes',
					icon: 'key',
					divider: true,
					action: () => void app.setFolderEncrypted(path, true)
				});
			if (app.folderHas(path, true))
				items.push({
					label: 'Remove encryption from all',
					icon: 'key',
					divider: !app.folderHas(path, false),
					action: () => void app.setFolderEncrypted(path, false)
				});
		}
		items.push(
			{
				label: 'Hide from sidebar',
				icon: 'eye',
				divider: !app.settings.ai,
				action: () => app.setFolderListed(path, false)
			},
			{
				label: 'Move to Trash',
				icon: 'trash',
				danger: true,
				divider: true,
				action: () => void app.deleteFolder(path)
			}
		);
		return items;
	});
</script>

{#if menu}
	<ActionMenu
		{items}
		at={{ x: menu.x, y: menu.y }}
		sheet={app.layout === 'phone'}
		title={baseOf(menu.path)}
		label="Folder actions"
		onclose={() => (app.folderMenu = null)}
	/>
{/if}
