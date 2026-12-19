<script lang="ts">
	import { onMount } from 'svelte';
	import { getAppState } from '../stores/app.svelte';
	import { updates } from '../updates.svelte';
	import Icon from './Icon.svelte';

	const app = getAppState();
	onMount(() => updates.start());

	const working = $derived(updates.done !== null);
	const shown = $derived(
		!!updates.found && (working || updates.found.version !== app.settings.closedUpdate) && !app.zen
	);
</script>

<!-- A strip in normal flow, so it covers nothing in any layout. -->
{#if shown && updates.found}
	<div class="strip" role="status">
		<span>{working ? updates.progress : `fr5a ${updates.found.version} is ready`}</span>
		{#if !working}
			<button class="go" onclick={() => void updates.install()}>Update</button>
			<button class="close" aria-label="Not now" onclick={() => updates.close()}>
				<Icon name="close" size={15} stroke={2} />
			</button>
		{/if}
	</div>
{/if}

<style>
	.strip {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 10px;
		min-height: 40px;
		padding: 0 12px;
		background: var(--bg-active);
		color: var(--text-strong);
		font-size: 13px;
		font-weight: 500;
		font-variant-numeric: tabular-nums;
	}
	.go {
		min-height: 26px;
		padding: 0 12px;
		border-radius: var(--btn-radius);
		background: var(--accent);
		color: var(--on-accent);
		font-size: 13px;
		font-weight: 600;
		transition: transform var(--dur-fast) ease;
	}
	.go:active {
		transform: scale(var(--press));
	}
	.close {
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: var(--btn-radius);
		color: var(--text-muted);
	}
	.go:focus-visible,
	.close:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 2px;
	}
	@media (hover: hover) {
		.go:hover {
			filter: brightness(1.06);
		}
		.close:hover {
			background: var(--bg-hover);
			color: var(--text-strong);
		}
	}
	:global(html[data-touch]) .strip {
		min-height: 52px;
	}
	:global(html[data-touch]) .go {
		min-height: var(--tap);
		padding: 0 18px;
	}
	:global(html[data-touch]) .close {
		width: var(--tap);
		height: var(--tap);
	}
</style>
