<script lang="ts">
	import { getAppState } from '../stores/app.svelte';
	import Icon from './Icon.svelte';
	import SettingsRows from './SettingsRows.svelte';

	/** `index`: a phone's full-screen list, with what each page holds. */
	let { index = false }: { index?: boolean } = $props();

	const app = getAppState();
	const appVersion = __APP_VERSION__;
	const appCommit = __APP_COMMIT__;
</script>

<nav class={['nav', { index }]} aria-label="Settings sections">
	{#if index}
		<SettingsRows rows={app.settingsPages} />
	{:else}
		{#each app.settingsPages as page (page.id)}
			{@const on = page.id === app.settingsAt.page.id}
			<button
				class={['nav-item', { on }]}
				aria-current={on ? 'page' : undefined}
				onclick={() => app.showSettingsSection(page.id)}
			>
				<span class="nav-ico"><Icon name={page.icon} size={17} stroke={1.8} /></span>
				<span class="nav-text">{page.label}</span>
			</button>
		{/each}
	{/if}
	<p class="version" title="Version{appCommit ? ` (${appCommit})` : ''}">
		fr5a {appVersion}{#if appCommit}<span class="commit"> ({appCommit})</span>{/if}
	</p>
</nav>

<style>
	.nav {
		display: flex;
		flex-direction: column;
		height: 100%;
		box-sizing: border-box;
		gap: 1px;
		padding: 4px 10px 12px;
		overflow-y: auto;
	}
	.nav-item {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 34px;
		padding: 0 14px;
		border-radius: var(--row-radius);
		font-size: 14px;
		color: var(--text);
		text-align: start;
		transition: background var(--dur-fast) ease;
	}
	:global(html[data-touch]) .nav-item {
		min-height: var(--tap);
	}
	.nav-item:active {
		background: var(--bg-active);
	}
	.nav-item.on {
		background: var(--bg-selected);
		color: var(--text-strong);
		font-weight: 500;
	}
	.nav-item:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: -2px;
	}
	.nav-ico {
		display: grid;
		place-items: center;
		color: var(--text-muted);
	}
	.on .nav-ico {
		color: var(--text-strong);
	}
	.nav-text {
		flex: 1;
		min-width: 0;
	}
	.index {
		padding: 12px 16px calc(24px + env(safe-area-inset-bottom, 0px));
	}

	/* Under the sections; selectable, so it can be copied into a bug report. */
	.version {
		margin: auto 0 0;
		padding: 16px 12px 0;
		font-size: 11.5px;
		color: var(--text-faint);
		font-variant-numeric: tabular-nums;
		user-select: text;
	}
	.version .commit {
		margin-inline-start: 0.35em;
	}
	@media (hover: hover) {
		.nav-item:hover:not(.on) {
			background: var(--bg-hover);
		}
	}
</style>
