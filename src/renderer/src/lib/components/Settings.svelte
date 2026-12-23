<script lang="ts">
	import { fade, fly } from 'svelte/transition';
	import type { Component } from 'svelte';
	import { getAppState } from '../stores/app.svelte';
	import { ms } from '../motion';
	import type { SettingsSection } from '../settingsSections';
	import { settingsBlocks, type SettingsEntry } from '../settingsNav';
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
	import FontSettings from './settings/FontSettings.svelte';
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
	let width = $state(0);
	/** Beside its own list a page needs about this much, or its title breaks letter by letter. */
	const BOTH_MIN = 560;
	// Phones, and windows without room for both: a list of pages first, then one page at a time.
	const stacked = $derived(phone || (nav && width > 0 && width < BOTH_MIN));
	const showIndex = $derived(stacked && !app.settingsDrill);
	/** A section open alone, reached from its page: that's a step back. */
	const up = $derived(!!at.section && !app.settingsDirect);
	const blocks = $derived(settingsBlocks(at.page, at.section));

	const BUILTIN: Partial<Record<SettingsSection, Component>> = {
		general: GeneralSettings,
		appearance: AppearanceSettings,
		updates: UpdateSettings,
		sync: SyncSection,
		ai: AiSection,
		editor: EditorSettings,
		fonts: FontSettings,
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

<div class={['settings', { phone, stacked }]} bind:clientWidth={width}>
	{#if (nav && !stacked) || showIndex}
		<!-- Phones: Back to the index slides it in from the left (a page
		     arrives from the right). Not on first open: the overlay moves then. -->
		<div
			class={['sections', { index: showIndex }]}
			in:fly={{ x: phone ? -24 : 0, opacity: 0, duration: phone ? ms.pane : 0 }}
		>
			{#if !phone}
				<button class="out" onclick={() => app.setView('editor')}>
					<Icon name="back" size={17} stroke={1.8} /><span>Back</span>
				</button>
			{/if}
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
				<div class="column">
					<!-- Phones have the title bar's Back and title. -->
					{#if !phone}
						<header class="head">
							{#if up || stacked}
								{@const label = up ? `Back to ${at.page.label}` : 'All settings'}
								<button
									class="icon-btn"
									aria-label={label}
									title={label}
									onclick={() => (up ? app.back() : (app.settingsDrill = false))}
								>
									<Icon name="back" size={18} />
								</button>
							{/if}
							<h1>{app.settingsTitle}</h1>
						</header>
					{/if}
					{#each blocks as block (block.kind === 'rows' ? block.rows[0].id : block.entry.id)}
						{#if block.kind === 'rows'}
							<div class="more"><SettingsRows rows={block.rows} /></div>
						{:else}
							<div data-section={block.entry.id} {@attach arrive(block.entry.id)}>
								{@render section(block.entry)}
							</div>
						{/if}
					{/each}
				</div>
			</div>
		{/key}
	{/if}
</div>

<style>
	.settings {
		flex: 1;
		min-width: 0;
		height: 100%;
		display: flex;
		background: var(--bg-editor);
		border-radius: 12px;
		box-shadow: var(--shadow-pane);
		overflow: hidden;
	}
	.settings.phone {
		border-radius: 0;
		box-shadow: none;
	}

	/* --- the pages, beside the one that shows ------------------------------- */
	.sections {
		flex: 0 0 216px;
		display: flex;
		flex-direction: column;
		min-height: 0;
		box-shadow: inset -1px 0 0 var(--bg-hover);
	}
	/* The way out of Settings (a phone has the title bar's, the app's own sidebar one too). */
	.out {
		flex: none;
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 34px;
		margin: 12px 10px 6px;
		padding: 0 14px;
		border-radius: var(--row-radius);
		font-size: 14px;
		color: var(--text-muted);
		transition: background var(--dur-fast) ease;
	}
	:global(html[data-touch]) .out {
		min-height: var(--tap);
	}
	.out:hover,
	.out:active {
		background: var(--bg-hover);
		color: var(--text);
	}
	.out:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: -2px;
	}
	.sections.index {
		flex: 1;
		min-width: 0;
		box-shadow: none;
	}

	/* --- a page: one centred column, its title on the same edge ------------- */
	.pane-body {
		flex: 1;
		min-width: 0;
		overflow-y: auto;
		padding: 0 32px 48px;
	}
	.stacked .pane-body {
		padding-inline: 18px;
	}
	.phone .pane-body {
		padding: 18px 16px calc(32px + env(safe-area-inset-bottom, 0px));
	}
	.column {
		max-width: 640px;
		margin: 0 auto;
	}
	.head {
		position: sticky;
		top: 0;
		z-index: 2;
		display: flex;
		align-items: center;
		gap: 6px;
		/* As tall with a way back in it as without. */
		min-height: calc(var(--btn-h) + 26px);
		box-sizing: border-box;
		margin-bottom: 8px;
		padding: 18px 0 8px;
		background: var(--bg-editor);
	}
	.head h1 {
		flex: 1;
		min-width: 0;
		margin: 0;
		font-size: 22px;
		font-weight: 650;
		letter-spacing: -0.012em;
		line-height: 1.3;
		overflow-wrap: break-word;
		text-wrap: balance;
		color: var(--text-strong);
	}
	.icon-btn {
		display: grid;
		place-items: center;
		width: var(--btn-h);
		height: var(--btn-h);
		/* The arrow, not its button, stands on the column's edge. */
		margin-inline-start: -9px;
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
	.icon-btn:focus-visible {
		outline: 2px solid var(--focus-ring);
	}
	/* Below the title that stays in view. */
	[data-section] {
		scroll-margin-top: 72px;
	}
	.phone [data-section] {
		scroll-margin-top: 0;
	}
	.more {
		margin-bottom: 30px;
	}
</style>
