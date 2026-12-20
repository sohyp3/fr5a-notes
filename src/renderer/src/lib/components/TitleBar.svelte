<script lang="ts">
	import { platform } from '../platform';
	import type { ExtensionView } from '../extensions/registry';
	import { getAppState } from '../stores/app.svelte';
	import ActionMenu, { type MenuItem } from './ActionMenu.svelte';
	import Icon from './Icon.svelte';

	const app = getAppState();
	let {
		sidebarVisible,
		unified = false,
		onSidebarToggle
	}: {
		sidebarVisible: boolean;
		/** The shell's navigation is the only sidebar, beside every screen. */
		unified?: boolean;
		onSidebarToggle: () => void;
	} = $props();
	// macOS draws native traffic lights (top-left); don't duplicate them.
	const isMac = platform.platform === 'darwin';
	const phone = $derived(app.layout === 'phone');
	const backLabel = $derived(
		app.view !== 'graph'
			? 'Back'
			: app.activeMindMap !== null && app.settings.mindMaps
				? 'Back to maps'
				: 'Close mind maps'
	);
	const changeCount = $derived(app.changes?.length ?? 0);

	// Primary views from extensions, plus the notes UI while Labs is on.
	const switchItems = $derived<ExtensionView[]>([
		...(app.labs ? [{ id: 'notes', label: 'Notes', icon: 'note' as const }] : []),
		...app.primaryViews
	]);
	/** An extension's own navigation bar takes over the switcher and Settings. */
	const hasNav = $derived(!!app.shellNav);
	/** Sync and Changes are about the notes: with a nav, never over an extension view. */
	const showSync = $derived(!hasNav || !app.viewFront);
	const currentView = $derived(app.activeView?.id ?? 'notes');

	let moreBtn = $state<HTMLButtonElement | null>(null);
	let moreAt = $state<{ x: number; y: number } | null>(null);
	let syncBtn = $state<HTMLButtonElement | null>(null);
	let syncAt = $state<{ x: number; y: number } | null>(null);

	function folderName(path: string | null): string {
		if (!path) return 'No folder';
		const parts = path.replace(/\/+$/, '').split('/');
		return parts[parts.length - 1] || path;
	}

	/** Phones: the title names the screen you are on. */
	const screenTitle = $derived.by(() => {
		if (app.view === 'settings') return app.settingsTitle;
		if (app.view === 'changes') return 'Changes';
		if (app.view === 'editor' && app.viewFront) return app.activeView?.label ?? '';
		if (app.view === 'graph') {
			if (app.activeMindMap === 'all') return 'Graph';
			return app.activeMindMap || 'Mind maps';
		}
		if (app.pane === 'harness') return app.assistant ? 'Chat' : 'AI';
		if (app.pane === 'editor')
			return app.notes.find((n) => n.id === app.activeId)?.title ?? (app.draft ? 'New note' : '');
		if (app.pane === 'list') {
			if (app.trashOpen) return 'Trash';
			if (app.chatsOpen) return app.assistant ? 'Saved chats' : 'AI chats';
			if (app.selectedFolder) return app.selectedFolder.split('/').pop() ?? 'Folder';
			if (app.selectedTag) return `#${app.selectedTag.split('/').pop()}`;
			return 'All Notes';
		}
		return app.shellSidebar ? 'Notes' : folderName(app.workspace);
	});

	function openMore(): void {
		if (moreAt) {
			moreAt = null;
			return;
		}
		const r = moreBtn!.getBoundingClientRect();
		moreAt = { x: r.right - 200, y: r.bottom + 4 };
	}

	function openSync(): void {
		const r = syncBtn!.getBoundingClientRect();
		syncAt = syncAt ? null : { x: r.right - 200, y: r.bottom + 4 };
	}

	/** The user's own sync runs; background ones don't show. */
	const syncing = $derived(app.syncing === 'shown');
	/** What the dot on Sync means. */
	const syncTitle = $derived(
		app.syncProblem ??
			(app.syncWaits ? 'Sync: some changes aren’t sent yet' : 'Sync: get changes and send yours')
	);
	const syncItems = $derived<MenuItem[]>([
		{
			label: syncing ? 'Syncing…' : 'Sync',
			icon: 'sync',
			hint: app.syncProblem ? 'Needs a look' : app.syncWaits ? 'Not sent yet' : undefined,
			disabled: syncing || !app.workspace,
			action: () => void app.sync()
		},
		{
			label: 'Changes',
			icon: 'diff',
			hint: app.changes === null ? undefined : String(changeCount),
			action: () => app.showChanges()
		}
	]);
	const moreItems = $derived.by((): MenuItem[] => [
		...(showSync ? syncItems : []),
		...(app.vault?.hasKey
			? [
					{
						label: app.vault.unlocked ? 'Lock encrypted notes' : 'Unlock encrypted notes',
						icon: app.vault.unlocked ? 'lock' : 'unlock',
						action: () => (app.vault?.unlocked ? app.lockVault() : void app.ensureUnlocked())
					} as MenuItem
				]
			: []),
		...(phone && app.sidePanels.length
			? app.sidePanels.map((p, i): MenuItem => ({
					label: `${p.label} (side)`,
					icon: p.icon,
					divider: i === 0 && (showSync || !!app.vault?.hasKey),
					action: () => app.toggleSidePanel(p.id)
				}))
			: []),
		{
			label: app.theme === 'light' ? 'Dark theme' : 'Light theme',
			icon: app.theme === 'light' ? 'moon' : 'sun',
			divider: showSync || !!app.vault?.hasKey || (phone && app.sidePanels.length > 0),
			action: () => app.toggleTheme()
		},
		// The one sidebar's bar has Settings itself.
		...(app.shellSidebar
			? []
			: [{ label: 'Settings', icon: 'settings', action: () => app.openSettings() } as MenuItem])
	]);
</script>

<header class={['titlebar', { mac: isMac, touch: app.touch, phone }]}>
	{#snippet viewSwitch()}
		{#if !hasNav && switchItems.length > 1}
			<div class="view-switch" role="group" aria-label="Views">
				{#each switchItems as item (item.id)}
					<button
						class={['icon-btn', { on: currentView === item.id }]}
						title={item.label}
						aria-label={item.badge ? `${item.label}, ${item.badge} waiting` : item.label}
						aria-pressed={currentView === item.id}
						onclick={() => app.setPrimaryView(item.id)}
					>
						<Icon name={item.icon} size={phone ? 19 : 16} />
						{#if item.badge}
							<span class="count">{item.badge > 99 ? '99+' : item.badge}</span>
						{/if}
					</button>
				{/each}
			</div>
		{/if}
	{/snippet}

	<div class="left no-drag">
		{#if unified && app.layout === 'desktop'}
			<button
				class="icon-btn"
				title={sidebarVisible ? 'Hide sidebar' : 'Show sidebar'}
				aria-label="Toggle sidebar"
				aria-pressed={sidebarVisible}
				onclick={onSidebarToggle}
			>
				<Icon name="sidebar" size={17} />
			</button>
		{:else if app.viewFront && !phone}
			<!-- An extension view is in front: the notes pane toggles don't apply. -->
		{:else if app.layout === 'tablet'}
			<button
				class={['icon-btn', { on: app.drawerOpen }]}
				title="Folders"
				aria-label="Open folders"
				aria-expanded={app.drawerOpen}
				onclick={() => app.toggleDrawer()}
			>
				<Icon name="menu" size={18} stroke={1.9} />
			</button>
		{:else if phone}
			{#if app.canGoBack}
				<button
					class="icon-btn back"
					title={backLabel}
					aria-label={backLabel}
					onclick={() => app.back()}
				>
					<Icon name="back" size={19} stroke={2} />
				</button>
			{/if}
		{:else}
			<button
				class={['icon-btn', { on: sidebarVisible }]}
				title={sidebarVisible ? 'Hide navigation' : 'Show navigation'}
				aria-label="Toggle sidebar"
				aria-pressed={sidebarVisible}
				onclick={onSidebarToggle}
			>
				<Icon name="sidebar" size={17} />
			</button>
		{/if}
		{#if !phone && !app.viewFront && !(unified && app.view !== 'editor')}
			<!-- The note list can be hidden on any wide layout, landscape tablets included. -->
			<button
				class={['icon-btn', { on: app.listOpen && !app.zen }]}
				title="Toggle note list (Mod+Shift+L)"
				aria-label="Toggle note list"
				aria-pressed={app.listOpen}
				onclick={() => app.toggleList()}
			>
				<Icon name="noteList" size={17} />
			</button>
		{/if}
		{#if !phone}{@render viewSwitch()}{/if}
	</div>

	<div class="center">
		{#if phone}
			<span class="screen-title" dir="auto">{screenTitle}</span>
		{:else if unified}
			<!-- The sidebar marks the screen that shows. -->
		{:else if hasNav && app.viewFront}
			<span class="workspace" dir="auto">{app.activeView?.label ?? ''}</span>
		{:else}
			<span class="workspace" title={app.workspace ?? ''}>{folderName(app.workspace)}</span>
		{/if}
		<!-- Always mounted: it fades (after a beat, so quick saves never flash)
		     instead of popping in and out with every typing burst. -->
		<span class={['saving', { on: app.saving }]} aria-hidden={!app.saving}>saving…</span>
		{#if syncing}
			<span class="sync-msg" role="status">syncing…</span>
		{:else if app.syncMessage}
			<span
				class={[
					'sync-msg no-drag',
					{ error: app.syncMessage.kind === 'error', conflict: app.syncMessage.kind === 'conflict' }
				]}
				role={app.syncMessage.kind === 'ok' ? 'status' : 'alert'}
				title={app.syncMessage.text}
			>
				{app.syncMessage.text}
				{#if app.syncMessage.kind !== 'ok'}
					<button
						class="dismiss"
						aria-label="Dismiss sync message"
						onclick={() => app.showSyncMessage(null)}
						><Icon name="close" size={12} stroke={2} /></button
					>
				{/if}
			</span>
		{/if}
	</div>

	<div class="right no-drag">
		{#if phone}
			{@render viewSwitch()}
			<button
				bind:this={moreBtn}
				class={['icon-btn', { on: !!moreAt, busy: syncing }]}
				title="More"
				aria-label="More"
				aria-haspopup="menu"
				aria-expanded={!!moreAt}
				onclick={openMore}
			>
				<Icon name="menu" size={19} />
				{#if app.syncWaits && showSync}<span class="sync-dot" aria-hidden="true"></span>{/if}
			</button>
		{:else}
			{#if unified}
				{#if app.workspace && showSync}
					<button
						bind:this={syncBtn}
						class={['icon-btn', { on: !!syncAt, busy: syncing }]}
						title={syncTitle}
						aria-label="Sync"
						aria-haspopup="menu"
						aria-expanded={!!syncAt}
						aria-busy={syncing}
						onclick={openSync}
					>
						<Icon name="sync" size={16} />
						{#if app.syncWaits}<span class="sync-dot" aria-hidden="true"></span>{/if}
					</button>
				{/if}
			{:else if app.workspace && showSync}
				<button
					class={['icon-btn', { busy: syncing }]}
					title={syncTitle}
					aria-label="Sync"
					aria-busy={syncing}
					disabled={syncing}
					onclick={() => app.sync()}
				>
					<Icon name="sync" size={16} />
					{#if app.syncWaits}<span class="sync-dot" aria-hidden="true"></span>{/if}
				</button>
				{#if app.changes !== null}
					<button
						class={['icon-btn changes', { on: app.view === 'changes' }]}
						title="Changes since the last sync (git status)"
						aria-label="Changes"
						onclick={() => (app.view === 'changes' ? app.setView('editor') : app.showChanges())}
					>
						<Icon name="diff" size={16} />
						{#if changeCount}<span class="count">{changeCount}</span>{/if}
					</button>
				{/if}
			{/if}
			{#if app.vault?.hasKey}
				<button
					class={['icon-btn', { on: app.vault.unlocked }]}
					title={app.vault.unlocked
						? 'Encrypted notes are unlocked — lock them (Mod+Shift+K)'
						: 'Unlock encrypted notes'}
					aria-label={app.vault.unlocked ? 'Lock encrypted notes' : 'Unlock encrypted notes'}
					onclick={() => (app.vault?.unlocked ? app.lockVault() : app.ensureUnlocked())}
				>
					<Icon name={app.vault.unlocked ? 'unlock' : 'lock'} size={16} />
				</button>
			{/if}
			{#if app.layout === 'tablet' && (app.activeId || app.draft) && !app.viewFront}
				<!-- Desktop uses Mod+\; touch has no shortcut, so offer a button. -->
				<button
					class={['icon-btn', { on: app.zen }]}
					title="Zen mode"
					aria-label="Toggle zen mode"
					aria-pressed={app.zen}
					onclick={() => app.toggleZen()}
				>
					<Icon name={app.zen ? 'zenOff' : 'zenOn'} size={16} />
				</button>
			{/if}
			{#if app.viewFront && !hasNav}
				<!-- No sidebar to reach Settings from under an extension view or with Labs off. -->
				<button
					class={['icon-btn', { on: app.view === 'settings' }]}
					title="Settings"
					aria-label="Settings"
					onclick={() => app.toggleSettings()}
				>
					<Icon name="settings" size={16} />
				</button>
			{/if}
			{#if !unified}
				<button
					class="icon-btn"
					title="Toggle theme"
					aria-label="Toggle theme"
					onclick={() => app.toggleTheme()}
				>
					<Icon name={app.theme === 'light' ? 'moon' : 'sun'} size={16} />
				</button>
			{/if}
		{/if}

		{#if !isMac && platform.close}
			<div class="win-controls">
				<button class="win-btn min" aria-label="Minimize" onclick={() => platform.minimize?.()}
				></button>
				<button class="win-btn max" aria-label="Maximize" onclick={() => platform.maximize?.()}
				></button>
				<button class="win-btn close" aria-label="Close" onclick={() => platform.close?.()}
				></button>
			</div>
		{/if}
	</div>
</header>

{#if syncAt}
	<ActionMenu
		items={syncItems}
		at={syncAt}
		label="Sync"
		trigger={syncBtn}
		onclose={() => (syncAt = null)}
	/>
{/if}
{#if moreAt}
	<ActionMenu
		items={moreItems}
		at={moreAt}
		sheet
		title={folderName(app.workspace)}
		label="More"
		trigger={moreBtn}
		onclose={() => (moreAt = null)}
	/>
{/if}

<style>
	.titlebar {
		height: 46px;
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 0 12px;
		-webkit-app-region: drag;
		user-select: none;
	}
	/* Wide layouts: three columns, so the label sits on the window's centre
	   whatever the two button groups weigh. */
	.titlebar:not(.phone) {
		display: grid;
		grid-template-columns: 1fr minmax(0, auto) 1fr;
	}
	.titlebar:not(.phone) .right {
		justify-self: end;
	}
	/* Touch: finger-sized targets. */
	.titlebar.touch {
		height: 52px;
		padding: 0 6px;
	}
	.titlebar.touch .icon-btn {
		width: 44px;
		height: 44px;
	}
	.icon-btn.on {
		background: var(--bg-hover);
		color: var(--text);
	}
	/* Leave room for the native traffic lights. */
	.titlebar.mac {
		padding-left: 84px;
	}
	.no-drag {
		-webkit-app-region: no-drag;
	}
	.view-switch {
		display: flex;
		align-items: center;
		gap: 2px;
	}
	/* Phones: a row of finger-sized icon buttons. */
	.titlebar.phone .view-switch .icon-btn {
		width: var(--tap);
		height: var(--tap);
	}
	.left,
	.right {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.phone .left {
		min-width: 44px;
	}
	.center {
		flex: 1 1 auto;
		min-width: 0;
		display: flex;
		align-items: baseline;
		justify-content: center;
		gap: 10px;
		font-size: 13px;
		color: var(--text-muted);
		font-weight: 500;
	}
	.phone .center {
		justify-content: flex-start;
	}
	.screen-title {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 17px;
		font-weight: 650;
		color: var(--text-strong);
	}
	.workspace {
		max-width: 40vw;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.saving {
		flex: 0 0 auto;
		font-size: 11px;
		color: var(--text-muted);
		opacity: 0;
		transition: opacity var(--dur-exit) ease;
	}
	.saving.on {
		opacity: 1;
		transition: opacity var(--dur-pop) ease 300ms;
	}
	/* Out of the flow beside the label, so it never pushes it off centre. */
	.titlebar:not(.phone) .center {
		position: relative;
	}
	.titlebar:not(.phone) .saving {
		position: absolute;
		left: calc(100% + 10px);
		top: 50%;
		transform: translateY(-50%);
		white-space: nowrap;
	}
	/* Phones: no room to reserve beside the title. */
	.phone .saving:not(.on) {
		display: none;
	}
	.icon-btn {
		position: relative;
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		border-radius: 8px;
		color: var(--text-muted);
		transition:
			background var(--dur-fast) ease,
			color var(--dur-fast) ease,
			transform var(--dur-fast) var(--ease-out);
	}
	@media (hover: hover) {
		.icon-btn:hover:not(:disabled) {
			background: var(--bg-hover);
			color: var(--text);
		}
	}
	.icon-btn:active:not(:disabled) {
		transform: scale(var(--press-icon));
		background: var(--bg-active);
	}
	.icon-btn:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}
	.icon-btn.busy {
		opacity: 1;
		color: var(--accent-ink);
		animation: sync-pulse 900ms ease-in-out infinite alternate;
	}
	.icon-btn.changes {
		width: auto;
		min-width: 30px;
		grid-auto-flow: column;
		gap: 4px;
		padding: 0 7px;
	}
	.titlebar.touch .icon-btn.changes {
		width: auto;
		min-width: 44px;
	}
	.count {
		font-size: 11px;
		font-weight: 700;
		color: var(--accent-ink);
		font-variant-numeric: tabular-nums;
	}
	/* A view's count sits on its icon's top corner, so the buttons keep their size. */
	.view-switch .count {
		position: absolute;
		top: 1px;
		left: 55%;
		padding: 0 2px;
		border-radius: 6px;
		line-height: 12px;
		background: var(--bg-primary);
		pointer-events: none;
	}
	.titlebar.touch .view-switch .count {
		top: 6px;
	}
	/* Something here isn't sent yet. Sits on the icon's corner, whatever the button's size. */
	.sync-dot {
		position: absolute;
		top: calc(50% - 10px);
		left: calc(50% + 4px);
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--accent);
		pointer-events: none;
	}
	@keyframes sync-pulse {
		from {
			opacity: 1;
		}
		to {
			opacity: 0.35;
		}
	}
	.sync-msg {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		max-width: 38vw;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 11px;
		color: var(--text-muted);
	}
	.phone .sync-msg {
		max-width: 30vw;
	}
	.sync-msg.error {
		color: var(--danger);
	}
	.sync-msg.conflict {
		color: var(--accent-ink);
	}
	.dismiss {
		display: grid;
		place-items: center;
		color: inherit;
		opacity: 0.7;
	}
	.dismiss:hover {
		opacity: 1;
	}
	.win-controls {
		display: flex;
		align-items: center;
		gap: 0;
		margin-left: 6px;
		padding-left: 4px;
	}
	.win-btn {
		display: grid;
		place-items: center;
		width: 22px;
		height: 30px;
		border-radius: 8px;
	}
	.titlebar.touch .win-btn {
		width: 44px;
		height: 44px;
	}
	.win-btn::after {
		content: '';
		width: 13px;
		height: 13px;
		border-radius: 50%;
		background: var(--win-color);
		transition: filter var(--dur-fast) ease;
	}
	.win-btn:hover::after {
		filter: brightness(0.9);
	}
	.win-btn.min {
		--win-color: var(--win-min);
	}
	.win-btn.max {
		--win-color: var(--win-max);
	}
	.win-btn.close {
		--win-color: var(--win-close);
	}
</style>
