<script lang="ts">
	import { slide } from 'svelte/transition';
	import { easeOut, ms } from '../motion';
	import { getAppState } from '../stores/app.svelte';
	import { buildFolderTree } from '../folders';
	import { dropFor, endDrag } from '../dnd';
	import TagTree from './TagTree.svelte';
	import FolderTree from './FolderTree.svelte';
	import Icon from './Icon.svelte';
	import logo from '$lib/assets/logo.png';

	const app = getAppState();
	/** The shell's navigation holds this panel, with the brand, Settings and Changes in its own places. */
	const inNav = $derived(app.shellSidebar);
	// Hidden folders (Settings → Notes → Folders & storage) stay out of the tree and the All Notes count.
	const noteCount = $derived(app.listedNotes.length);
	const folders = $derived(buildFolderTree(app.listedNotes, app.listedFolders));
	const allSelected = $derived(
		app.view === 'editor' &&
			!app.trashOpen &&
			!app.chatsOpen &&
			app.selectedTag === null &&
			app.selectedFolder === null
	);

	// Inline "new folder" input, revealed by the + button in the Folders header.
	let adding = $state(false);
	let newName = $state('');

	function startAdd(): void {
		adding = true;
		newName = '';
	}

	// "All Notes" doubles as the drop target for the workspace root.
	let rootOver = $state(false);
	function onRootDrop(e: DragEvent): void {
		rootOver = false;
		const item = dropFor(e, '');
		endDrag();
		if (!item) return;
		e.preventDefault();
		if (item.kind === 'note') void app.moveNoteTo(item.path, '');
		else void app.moveFolderTo(item.path, '');
	}

	async function commitAdd(): Promise<void> {
		const name = newName.trim();
		adding = false;
		newName = '';
		if (name) await app.createFolder(name);
	}
</script>

<nav class={['sidebar', { 'in-nav': inNav }]} aria-label="Notes">
	{#if !inNav}<div class="brand"><img src={logo} alt="fr5a" /></div>{/if}

	<button
		class={['all-notes', { selected: allSelected, over: rootOver }]}
		aria-current={allSelected ? 'true' : undefined}
		title={rootOver ? 'Move to the top level' : undefined}
		onclick={() => app.showAllNotes()}
		ondragover={(e) => {
			if (!dropFor(e, '')) return;
			e.preventDefault();
			rootOver = true;
		}}
		ondragleave={() => (rootOver = false)}
		ondrop={onRootDrop}
	>
		<Icon name="notes" size={16} />
		<span>All Notes</span>
		<span class="count">{noteCount}</span>
	</button>

	<div class="scroll-area">
		<div class="section-label with-action">
			<button
				class="section-toggle"
				aria-expanded={app.sidebar.foldersOpen}
				onclick={() => app.toggleSection('folders')}
			>
				<span class={['chev', { open: app.sidebar.foldersOpen }]}
					><Icon name="chevron" size={11} stroke={2.4} /></span
				>
				<span>Folders</span>
			</button>
			<div class="actions">
				<button class="hdr-btn" title="New folder" aria-label="New folder" onclick={startAdd}>
					<Icon name="newFolder" size={14} />
				</button>
				{#if folders.length > 0 && app.sidebar.foldersOpen}
					<button
						class="hdr-btn"
						title="Collapse all folders"
						aria-label="Collapse all folders"
						onclick={() => app.collapseFolders()}
					>
						<Icon name="collapse" size={14} />
					</button>
				{/if}
			</div>
		</div>

		{#if adding}
			<div class="new-folder">
				<Icon name="folder" size={14} />
				<input
					{@attach (el) => el.focus()}
					bind:value={newName}
					placeholder={app.selectedFolder && !app.chatsOpen
						? `New in ${app.selectedFolder}`
						: 'Folder name'}
					spellcheck="false"
					onkeydown={(e) => {
						if (e.key === 'Enter') commitAdd();
						else if (e.key === 'Escape') {
							adding = false;
							newName = '';
						}
					}}
					onblur={commitAdd}
				/>
			</div>
		{/if}

		{#if folders.length > 0 && app.sidebar.foldersOpen}
			<div class="tree" transition:slide={{ duration: ms.pop, easing: easeOut }}>
				{#each folders as node (node.path)}
					<FolderTree {node} />
				{/each}
			</div>
		{/if}

		<div class="section-label with-action">
			<button
				class="section-toggle"
				aria-expanded={app.sidebar.tagsOpen}
				onclick={() => app.toggleSection('tags')}
			>
				<span class={['chev', { open: app.sidebar.tagsOpen }]}
					><Icon name="chevron" size={11} stroke={2.4} /></span
				>
				<span>Tags</span>
			</button>
			{#if app.tags.length > 0 && app.sidebar.tagsOpen}
				<div class="actions">
					<button
						class="hdr-btn"
						title="Collapse all tags"
						aria-label="Collapse all tags"
						onclick={() => app.collapseTags()}
					>
						<Icon name="collapse" size={14} />
					</button>
				</div>
			{/if}
		</div>
		{#if app.sidebar.tagsOpen}
			<div class="tree" transition:slide={{ duration: ms.pop, easing: easeOut }}>
				{#if app.tags.length === 0}
					<p class="empty">No tags yet. Add <code>#tags</code> to your notes.</p>
				{:else}
					{#each app.tags as node (node.path)}
						<TagTree {node} />
					{/each}
				{/if}
			</div>
		{/if}
	</div>

	<footer class="foot">
		{#if app.graphEnabled}
			{@const label = app.settings.mindMaps ? 'Mind maps' : 'Graph'}
			<button
				class={['settings-btn', { selected: app.view === 'graph' }]}
				aria-current={app.view === 'graph' ? 'true' : undefined}
				title={`${label} (Mod+G)`}
				onclick={() => app.openGraph()}
			>
				<Icon name="graph" size={16} />
				<span>{label}</span>
			</button>
		{/if}
		{#if app.chatNotes.length}
			<button
				class={['settings-btn', { selected: app.chatsOpen && app.view === 'editor' }]}
				aria-current={app.chatsOpen && app.view === 'editor' ? 'true' : undefined}
				title="Chats saved with “Save to notes”"
				onclick={() => app.openChats()}
			>
				<Icon name="chats" size={16} />
				<span>{app.assistant ? 'Saved chats' : 'AI chats'}</span>
				<span class="count">{app.chatNotes.length}</span>
			</button>
		{/if}
		<button
			class={['settings-btn', { selected: app.trashOpen && app.view === 'editor' }]}
			aria-current={app.trashOpen && app.view === 'editor' ? 'true' : undefined}
			title="Trash"
			onclick={() => app.openTrash()}
		>
			<Icon name="trash" size={16} />
			<span>Trash</span>
			{#if app.trashNotes.length}<span class="count">{app.trashNotes.length}</span>{/if}
		</button>
		{#if app.changes !== null && !inNav}
			<button
				class={['settings-btn', { selected: app.view === 'changes' }]}
				aria-current={app.view === 'changes' ? 'true' : undefined}
				title="Notes changed since the last sync (git status)"
				onclick={() => app.showChanges()}
			>
				<Icon name="diff" size={16} />
				<span>Changes</span>
				{#if app.changes.length}<span class="count">{app.changes.length}</span>{/if}
			</button>
		{/if}
		{#if !inNav}
			<button
				class={['settings-btn', { selected: app.view === 'settings' }]}
				aria-current={app.view === 'settings' ? 'true' : undefined}
				title="Settings"
				onclick={() => app.openSettings()}
			>
				<Icon name="settings" size={16} />
				<span>Settings</span>
			</button>
		{/if}
	</footer>
</nav>

<style>
	.sidebar {
		width: var(--sidebar-w, 250px);
		height: 100%;
		display: flex;
		flex-direction: column;
		padding: 4px 6px 12px;
		overflow: hidden;
	}
	.sidebar {
		--row-inset: 6px;
		--row-pad: 10px;
		--row-gap: 9px;
	}
	/* Under the app's own rows: same edges, icons on the same centre line. */
	.sidebar.in-nav {
		--row-inset: 10px;
		--row-pad: 14px;
		--row-gap: 12px;
		padding: 0 0 4px;
	}
	.brand {
		padding: 6px 12px 12px;
	}
	.brand img {
		display: block;
		height: 44px;
		width: auto;
		object-fit: contain;
	}
	.all-notes {
		display: flex;
		align-items: center;
		gap: var(--row-gap);
		height: 34px;
		margin: 0 var(--row-inset) 4px;
		padding: 0 12px 0 var(--row-pad);
		border-radius: var(--row-radius);
		font-size: 14px;
		font-weight: 500;
		color: var(--text);
		transition: background var(--dur-fast) ease;
	}
	@media (hover: hover) {
		.all-notes:hover {
			background: var(--bg-hover);
		}
	}
	.all-notes.selected {
		background: var(--bg-selected);
		color: var(--text-strong);
	}
	.all-notes.over {
		background: var(--accent-soft);
		box-shadow: inset 0 0 0 1.5px var(--accent);
	}
	.all-notes .count {
		margin-left: auto;
		font-size: 12px;
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}
	.section-label {
		font-size: 12px;
		font-weight: 600;
		color: var(--text-muted);
		padding: 16px calc(var(--row-inset) + 10px) 5px calc(var(--row-inset) + 10px);
	}
	.section-label.with-action {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.section-toggle {
		position: relative;
		display: flex;
		align-items: center;
		gap: 5px;
		font: inherit;
		color: inherit;
		padding: 0;
		transition: color var(--dur-fast) ease;
	}
	:global(html[data-touch]) .section-toggle::after {
		content: '';
		position: absolute;
		inset: -14px -8px;
	}
	.section-toggle:hover {
		color: var(--text);
	}
	.section-toggle .chev {
		flex: 0 0 auto;
		display: grid;
		transition: transform var(--dur-pop) var(--ease-out);
	}
	.section-toggle .chev.open {
		transform: rotate(90deg);
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 2px;
		margin: -4px -6px -4px 0;
	}
	.hdr-btn {
		position: relative;
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		border-radius: 6px;
		color: var(--text-faint);
		transition:
			background var(--dur-fast) ease,
			color var(--dur-fast) ease;
	}
	:global(html[data-touch]) .hdr-btn::after {
		content: '';
		position: absolute;
		inset: -6px;
	}
	.hdr-btn:hover {
		background: var(--bg-hover);
		color: var(--text);
	}
	.new-folder {
		display: flex;
		align-items: center;
		gap: 7px;
		height: 30px;
		margin: 1px var(--row-inset);
		padding: 0 10px;
		border-radius: var(--row-radius);
		background: var(--bg-hover);
		color: var(--text-muted);
		transition: box-shadow var(--dur-fast) ease;
	}
	.new-folder:focus-within {
		box-shadow: inset 0 0 0 1.5px var(--accent);
	}
	.new-folder input {
		flex: 1;
		min-width: 0;
		border: none;
		background: none;
		outline: none;
		font-family: inherit;
		font-size: 14px;
		color: var(--text);
	}
	.scroll-area {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overflow-x: clip;
	}
	.tree {
		display: flex;
		flex-direction: column;
	}
	.empty {
		font-size: 12.5px;
		color: var(--text-muted);
		line-height: 1.5;
		padding: 4px calc(var(--row-inset) + 10px);
	}
	.empty code {
		font-family: var(--font-mono);
		font-size: 0.92em;
	}
	.foot {
		flex: 0 0 auto;
		padding: 6px 0 0;
	}
	/* Rows share one inset, so icons and counts form columns. */
	.settings-btn {
		display: flex;
		align-items: center;
		gap: var(--row-gap);
		width: calc(100% - 2 * var(--row-inset));
		height: 36px;
		margin: 0 var(--row-inset);
		padding: 0 12px 0 var(--row-pad);
		border-radius: var(--row-radius);
		font-size: 14px;
		font-weight: 500;
		color: var(--text-muted);
		transition:
			background var(--dur-fast) ease,
			color var(--dur-fast) ease;
	}
	@media (hover: hover) {
		.settings-btn:hover {
			background: var(--bg-hover);
			color: var(--text);
		}
	}
	.settings-btn:active,
	.all-notes:active {
		background: var(--bg-active);
	}
	.settings-btn.selected {
		background: var(--bg-selected);
		color: var(--text-strong);
	}
	.settings-btn .count {
		margin-left: auto;
		font-size: 12px;
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}
</style>
