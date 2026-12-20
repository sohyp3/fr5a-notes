<script lang="ts">
	import { fade, fly } from 'svelte/transition';
	import type { Component } from 'svelte';
	import { getAppState } from '../stores/app.svelte';
	import { ms } from '../motion';
	import { LIST_PAGES, type SettingsSection } from '../settingsSections';
	import type { SettingsEntry } from '../settingsNav';
	import Mounted from '../extensions/Mounted.svelte';
	import Icon from './Icon.svelte';
	import SettingsNav from './SettingsNav.svelte';
	import SettingsRows from './SettingsRows.svelte';
	import SyncRepos from './SyncRepos.svelte';
	import AiSection from './settings/AiSection.svelte';
	import AppearanceSettings from './settings/AppearanceSettings.svelte';
	import EditorSettings from './settings/EditorSettings.svelte';
	import EncryptionSection from './settings/EncryptionSection.svelte';
	import FilesSettings from './settings/FilesSettings.svelte';
	import GeneralSettings from './settings/GeneralSettings.svelte';
	import LinksSettings from './settings/LinksSettings.svelte';
	import ShortcutsSettings from './settings/ShortcutsSettings.svelte';
	import SyncSection from './settings/SyncSection.svelte';
	import ToolbarSettings from './settings/ToolbarSettings.svelte';
	import UpdateSettings from './settings/UpdateSettings.svelte';
	import './settings/rows.css';

	/** Its own list of pages; false when the app's sidebar lists them. */
	let { nav = true }: { nav?: boolean } = $props();

	const app = getAppState();
	const phone = $derived(app.layout === 'phone');
	const at = $derived(app.settingsAt);
	// Phones: a list of pages first, then one page at a time.
	const showIndex = $derived(phone && !app.settingsDrill);
	/** A page that opens its sections one at a time. */
	const lists = $derived(!at.section && LIST_PAGES.includes(at.page.id));
	/** One of them is open, and the page it came from is a step back. */
	const up = $derived(!!at.section && !app.settingsDirect);
	const shown = $derived(
		at.section
			? [at.section]
			: lists
				? at.page.sections.filter((s) => s.id === at.page.id)
				: at.page.sections
	);
	const rows = $derived(
		at.page.sections.filter((s) => s.id !== at.page.id && !s.id.startsWith('ext:ext.'))
	);

	const BUILTIN: Partial<Record<SettingsSection, Component>> = {
		general: GeneralSettings,
		appearance: AppearanceSettings,
		updates: UpdateSettings,
		sync: SyncSection,
		ai: AiSection,
		editor: EditorSettings,
		toolbar: ToolbarSettings,
		linkedNotes: LinksSettings,
		encryption: EncryptionSection,
		repos: SyncRepos,
		files: FilesSettings,
		shortcuts: ShortcutsSettings
	};

	/** The section someone was sent to shows first, also far down a page. */
	const arrive = (id: SettingsSection) => (el: HTMLElement) => {
		if (id === app.settingsSection && id !== at.page.id) el.scrollIntoView({ block: 'start' });
	};
</script>

{#snippet section(entry: SettingsEntry)}
	{@const Own = entry.component ?? BUILTIN[entry.id]}
	{#if entry.id === 'extensions'}
		{#await import('./ExtensionsSettings.svelte') then m}
			<m.default />
		{/await}
	{:else if entry.id === 'webSearch'}
		<AiSection part="search" />
	{:else if entry.id === 'aiMore'}
		<AiSection part="more" />
	{:else}
		<svelte:boundary>
			{#if Own}
				<Own />
			{:else if entry.mount}
				<Mounted mount={entry.mount} />
			{/if}
			{#snippet failed(error, reset)}
				<div class="st" role="alert">
					<p class="prose">
						This section could not open: {error instanceof Error ? error.message : 'Unknown error'}
					</p>
					<button class="btn" onclick={reset}>Try again</button>
				</div>
			{/snippet}
		</svelte:boundary>
	{/if}
{/snippet}

<div class={['settings', { phone }]}>
	<!-- Phones have the title bar's Back and title; a sidebar with the pages has its own Back. -->
	{#if !phone}
		<header class="head">
			{#if nav || up}
				{@const label = nav ? 'Back' : `Back to ${at.page.label}`}
				<button class="icon-btn" aria-label={label} title={label} onclick={() => app.back()}>
					<Icon name="back" size={18} />
				</button>
			{/if}
			<h1>{app.settingsTitle}</h1>
		</header>
	{/if}

	<div class="frame">
		{#if (nav && !phone) || showIndex}
			<!-- Phones: Back to the index slides it in from the left (a page
			     arrives from the right). Not on first open: the overlay moves then. -->
			<div
				class={['sections', { index: showIndex }]}
				in:fly={{ x: phone ? -24 : 0, opacity: 0, duration: phone ? ms.pane : 0 }}
			>
				<SettingsNav index={showIndex} />
			</div>
		{/if}

		{#if !showIndex}
			{#key at.section?.id ?? at.page.id}
				<div
					class="pane-body"
					in:fly={{ x: phone ? 24 : 0, y: phone ? 0 : 6, duration: phone ? ms.pane : ms.pop }}
					out:fade={{ duration: 0 }}
				>
					{#each shown as entry (entry.id)}
						<div data-section={entry.id} {@attach arrive(entry.id)}>{@render section(entry)}</div>
					{/each}
					{#if lists && rows.length}<SettingsRows {rows} />{/if}
				</div>
			{/key}
		{/if}
	</div>
</div>

<style>
	.settings {
		flex: 1;
		min-width: 0;
		height: 100%;
		display: flex;
		flex-direction: column;
		background: var(--bg-editor);
		border-radius: 12px;
		box-shadow: var(--shadow-pane);
		overflow: hidden;
	}
	.settings.phone {
		border-radius: 0;
		box-shadow: none;
	}
	.head {
		position: sticky;
		top: 0;
		z-index: 2;
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 14px 16px 8px 14px;
		background: var(--bg-editor);
	}
	.head h1 {
		flex: 1;
		min-width: 0;
		margin: 0;
		font-size: 20px;
		font-weight: 650;
		letter-spacing: -0.012em;
		overflow-wrap: break-word;
		text-wrap: balance;
		color: var(--text-strong);
	}
	.icon-btn {
		display: grid;
		place-items: center;
		width: var(--btn-h);
		height: var(--btn-h);
		border-radius: var(--btn-radius);
		color: var(--text-muted);
		transition: background var(--dur-fast) ease;
	}
	:global(html[data-touch]) .icon-btn {
		width: 44px;
		height: 44px;
	}
	.icon-btn:hover,
	.icon-btn:active {
		background: var(--bg-hover);
		color: var(--text);
	}
	.frame {
		flex: 1;
		min-height: 0;
		display: flex;
	}

	/* --- sections, beside the one that shows -------------------------------- */
	.sections {
		flex: 0 0 216px;
		min-height: 0;
		box-shadow: inset -1px 0 0 var(--bg-hover);
	}
	.sections.index {
		flex: 1;
		min-width: 0;
		box-shadow: none;
	}

	/* --- section body ------------------------------------------------------ */
	.pane-body {
		flex: 1;
		min-width: 0;
		overflow-y: auto;
		padding: 10px 32px 48px;
	}
	.phone .pane-body {
		padding: 8px 16px calc(32px + env(safe-area-inset-bottom, 0px));
	}
	.pane-body > :global(*) {
		max-width: 640px;
	}
</style>
