<script lang="ts">
	import type { IconName } from '../icons';
	import type { SettingsSection } from '../settingsSections';
	import { getAppState } from '../stores/app.svelte';
	import Icon from './Icon.svelte';

	/** Pages or sections to open, with what each holds. */
	let {
		rows
	}: { rows: readonly { id: SettingsSection; label: string; icon: IconName; desc: string }[] } =
		$props();

	const app = getAppState();
</script>

<div class="set">
	{#each rows as row (row.id)}
		<button class="item" onclick={() => app.showSettingsSection(row.id)}>
			<span class="ico"><Icon name={row.icon} size={18} stroke={1.8} /></span>
			<span class="text">
				<span class="label">{row.label}</span>
				<span class="desc">{row.desc}</span>
			</span>
			<Icon name="chevron" size={16} />
		</button>
	{/each}
</div>

<style>
	.set {
		flex: none;
		display: flex;
		flex-direction: column;
		border-radius: 14px;
		background: var(--bg-hover);
		overflow: hidden;
	}
	.item {
		display: flex;
		align-items: center;
		gap: 14px;
		min-height: 58px;
		padding: 8px 12px 8px 14px;
		color: var(--text-muted);
		text-align: start;
		transition: background var(--dur-fast) ease;
	}
	.item:active {
		background: var(--bg-active);
	}
	.item:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: -2px;
	}
	.ico {
		display: grid;
		place-items: center;
	}
	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 1px;
	}
	.label {
		font-size: 15px;
		color: var(--text-strong);
	}
	.desc {
		font-size: 13px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	@media (hover: hover) {
		.item:hover {
			background: var(--bg-active);
		}
	}
</style>
