<script lang="ts">
	import { getAppState } from '../stores/app.svelte';
	import { SETTINGS_GROUPS } from '../settingsSections';
	import Icon from './Icon.svelte';

	/** `index`: a phone's full-screen list, with what each section holds. */
	let { index = false }: { index?: boolean } = $props();

	const app = getAppState();
	const groups = $derived(
		SETTINGS_GROUPS.map((label) => ({
			label,
			entries: app.settingsEntries.filter((e) => e.group === label)
		})).filter((g) => g.entries.length)
	);
</script>

<nav class={['nav', { index }]} aria-label="Settings sections">
	{#each groups as group (group.label)}
		<h3 id="settings-{group.label}">{group.label}</h3>
		<div class="set" role="group" aria-labelledby="settings-{group.label}">
			{#each group.entries as sec (sec.id)}
				{@const on = !index && sec.id === app.settingsSection}
				<button
					class={['nav-item', { on }]}
					aria-current={on ? 'page' : undefined}
					onclick={() => app.showSettingsSection(sec.id)}
				>
					<span class="nav-ico"><Icon name={sec.icon} size={index ? 18 : 17} stroke={1.8} /></span>
					<span class="nav-text">
						<span class="nav-label">{sec.label}</span>
						{#if index}<span class="nav-desc">{sec.desc}</span>{/if}
					</span>
					{#if index}<Icon name="chevron" size={16} />{/if}
				</button>
			{/each}
		</div>
	{/each}
	<p
		class="version"
		title="Version{__APP_COMMIT__ ? ` · built from commit ${__APP_COMMIT__}` : ''}"
	>
		fr5a {__APP_VERSION__}{#if __APP_COMMIT__}<span class="commit">· {__APP_COMMIT__}</span>{/if}
	</p>
</nav>

<style>
	.nav {
		display: flex;
		flex-direction: column;
		height: 100%;
		box-sizing: border-box;
		padding: 4px 10px 12px;
		overflow-y: auto;
	}
	h3 {
		margin: 16px 12px 5px;
		font-size: 12px;
		font-weight: 600;
		line-height: 1.4;
		color: var(--text-muted);
	}
	h3:first-child {
		margin-top: 8px;
	}
	.set {
		flex: none;
		display: flex;
		flex-direction: column;
		gap: 1px;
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
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	/* --- a phone's index: grouped rows on one surface each ------------------ */
	.index {
		padding: 4px 16px calc(24px + env(safe-area-inset-bottom, 0px));
	}
	.index h3 {
		margin: 22px 4px 8px;
		font-size: 13px;
	}
	.index h3:first-child {
		margin-top: 12px;
	}
	.index .set {
		gap: 0;
		border-radius: 14px;
		background: var(--bg-hover);
		overflow: hidden;
	}
	.index .nav-item {
		min-height: 58px;
		gap: 14px;
		padding: 8px 12px 8px 14px;
		border-radius: 0;
		color: var(--text-muted);
	}
	.index .nav-label {
		font-size: 16px;
		color: var(--text-strong);
	}
	.nav-desc {
		font-size: 13px;
		color: var(--text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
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
