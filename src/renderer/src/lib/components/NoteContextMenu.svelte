<script lang="ts">
	import { getAppState } from '../stores/app.svelte';
	import ActionMenu, { type MenuItem } from './ActionMenu.svelte';
	import type { NoteMeta } from '../../../../shared/types';
	import { isCsvPath } from '../../../../shared/paths';

	const app = getAppState();

	// The open menu, or null. Reading it here keeps everything below reactive.
	const menu = $derived(app.contextMenu);

	/** Hide from AI (encrypts) / let it read again. A folder-wide setting can't be lifted per note. */
	function hideItem(n: NoteMeta): MenuItem {
		const viaFolder = !n.aiLocal && app.hiddenFromAi(n);
		return {
			label: !(n.aiLocal || viaFolder)
				? 'Hide from AI (encrypts)'
				: n.encrypted
					? 'Let AI read (stays encrypted)'
					: 'Let AI read',
			icon: 'shield',
			disabled: viaFolder,
			hint: viaFolder ? 'folder' : undefined,
			action: () => void (n.aiLocal ? app.unhideFromAi(n.id) : app.hideFromAi(n.id))
		};
	}

	const items = $derived.by((): MenuItem[] => {
		if (!menu) return [];
		const n = menu.note;
		if (n.id.startsWith('.fr5a_trash/') || app.trashOpen)
			return [
				{ label: 'Restore', icon: 'restore', action: () => void app.restoreNote(n.id) },
				{
					label: 'Delete forever',
					icon: 'trash',
					danger: true,
					divider: true,
					action: async () => {
						const ok = await app.confirm({
							title: 'Delete forever?',
							body: `“${n.title}” will be erased from disk. This can't be undone.`,
							confirm: 'Delete forever',
							danger: true
						});
						if (ok) await app.permanentDelete(n.id);
					}
				}
			];
		// A CSV note has no metadata lines: no pin, lock, AI marker or encryption.
		const csv = isCsvPath(n.id);
		return [
			{ label: 'Open', icon: 'note', action: () => void app.openNote(n.id) },
			...(csv
				? []
				: [
						{
							label: n.pinned ? 'Unpin' : 'Pin',
							icon: 'pin',
							action: () => void app.togglePin(n.id)
						} as MenuItem,
						{
							label: n.locked ? 'Unlock' : 'Lock',
							icon: n.locked ? 'unlock' : 'lock',
							action: () => void app.toggleLock(n.id)
						} as MenuItem
					]),
			{ label: 'Rename…', icon: 'rename', action: () => void app.renameNote(n.id) },
			{ label: 'Move to…', icon: 'move', action: () => app.openMove('note', n.id) },
			...(app.changeFor(n.id)
				? [{ label: 'Show changes', icon: 'diff', action: () => app.showChanges(n.id) } as MenuItem]
				: []),
			...(app.settings.ai && !csv ? [hideItem(n)] : []),
			...(app.vault && !csv
				? [
						{
							label: n.encrypted ? 'Remove encryption' : 'Encrypt',
							icon: 'key',
							action: () => void app.setEncrypted(n.id, !n.encrypted)
						} as MenuItem
					]
				: []),
			{
				label: 'Move to Trash',
				icon: 'trash',
				danger: true,
				divider: true,
				disabled: n.locked,
				hint: n.locked ? 'locked' : undefined,
				action: () => void app.deleteNote(n.id)
			}
		];
	});
</script>

{#if menu}
	<ActionMenu
		{items}
		at={{ x: menu.x, y: menu.y }}
		sheet={app.layout === 'phone'}
		title={menu.note.title}
		label="Note actions"
		onclose={() => app.closeContextMenu()}
	/>
{/if}
