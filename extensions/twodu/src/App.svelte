<script lang="ts">
	import Agent from './Agent.svelte';
	import Changes from './Changes.svelte';
	import Connect from './Connect.svelte';
	import { clock } from './diff';
	import Focus from './Focus.svelte';
	import Goals from './Goals.svelte';
	import type { Tab, TwoduStore } from './store.svelte';

	let { store }: { store: TwoduStore } = $props();

	const TABS: { id: Tab; label: string }[] = [
		{ id: 'goals', label: 'Goals' },
		{ id: 'focus', label: 'Focus' },
		{ id: 'changes', label: 'Changes' },
		{ id: 'agent', label: 'Agent' }
	];

	async function disconnect(): Promise<void> {
		const sure = await store.host.ui.confirm({
			title: 'Disconnect 2du?',
			message: 'The key is removed from this device. Nothing changes in 2du.',
			confirm: 'Disconnect'
		});
		if (sure) await store.disconnect();
	}
</script>

<div class="twodu">
	<div class="col">
		{#if !store.ready}
			<p class="muted">Opening 2du…</p>
		{:else if !store.conn}
			<Connect {store} />
		{:else}
			<div class="tabs" role="tablist" aria-label="2du">
				{#each TABS as t (t.id)}
					<button
						role="tab"
						aria-selected={store.tab === t.id}
						class:on={store.tab === t.id}
						onclick={() => store.show(t.id)}>{t.label}</button
					>
				{/each}
			</div>

			{#if store.focus.active && store.tab !== 'focus'}
				<button class="running" onclick={() => store.show('focus')}>
					<span class="name" dir="auto">{store.focus.task}</span>
					<span class="time">{store.left > 0 ? clock(store.left) : 'Time is up'}</span>
				</button>
			{/if}
			{#if store.error}
				<p class="problem" role="alert">
					{store.error}
					<button class="link" onclick={() => store.refresh()}>Try again</button>
				</p>
			{/if}

			{#if store.tab === 'goals'}
				<Goals {store} />
			{:else if store.tab === 'focus'}
				<Focus {store} />
			{:else if store.tab === 'changes'}
				<Changes {store} />
			{:else}
				<Agent {store} />
			{/if}

			<footer>
				<span>Connected to {new URL(store.conn.url).host}</span>
				<button class="link" onclick={disconnect}>Disconnect</button>
			</footer>
		{/if}
	</div>
</div>

<style>
	.twodu {
		height: 100%;
		overflow-y: auto;
		background: var(--bg-secondary);
		color: var(--text-main);
		font: 14px/1.45 var(--font-ui);
	}
	.col {
		box-sizing: border-box;
		width: 100%;
		max-width: 640px;
		min-height: 100%;
		margin: 0 auto;
		padding: 16px;
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.tabs {
		display: flex;
		gap: 4px;
		border-bottom: 1px solid var(--table-line);
	}
	.tabs button {
		min-height: var(--btn-h);
		padding: 0 10px;
		border: 0;
		border-bottom: 2px solid transparent;
		background: none;
		color: var(--text-muted);
		font: inherit;
		cursor: pointer;
	}
	.tabs button.on {
		border-color: var(--accent);
		color: var(--text-strong);
		font-weight: 600;
	}
	.running {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		padding: 0 14px;
		border: 0;
		border-radius: var(--btn-radius);
		background: var(--accent-soft);
		color: var(--text-strong);
		font: inherit;
		font-weight: 600;
		text-align: start;
		cursor: pointer;
	}
	.running .name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.running .time {
		font-variant-numeric: tabular-nums;
	}
	.problem {
		margin: 0;
		padding: 10px 14px;
		border-radius: var(--btn-radius);
		background: var(--danger-soft);
	}
	footer {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		margin-top: auto;
		padding-top: 12px;
		color: var(--text-muted);
		font-size: 12px;
	}

	/* Shared by the screens inside. */
	.twodu :global(.muted) {
		margin: 0;
		color: var(--text-muted);
	}
	.twodu :global(.btn) {
		min-height: var(--btn-h);
		padding: 0 14px;
		border: 0;
		border-radius: var(--btn-radius);
		background: var(--bg-active);
		color: var(--text-strong);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
		transition: transform var(--dur-fast) var(--ease-out);
	}
	.twodu :global(.btn:active:not(:disabled)) {
		transform: scale(var(--press));
	}
	.twodu :global(.btn.primary) {
		background: var(--accent);
		color: var(--on-accent);
	}
	.twodu :global(button:disabled) {
		opacity: 0.5;
		cursor: default;
	}
	.twodu :global(.link) {
		padding: 4px;
		border: 0;
		background: none;
		color: var(--accent-ink);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.twodu :global(.row) {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.twodu :global(.list) {
		display: flex;
		flex-direction: column;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.twodu :global(.list > li) {
		padding: 12px 0;
		border-top: 1px solid var(--table-line);
	}
	.twodu :global(.list > li:first-child) {
		border-top: 0;
	}
	.twodu :global(label) {
		display: flex;
		flex-direction: column;
		gap: 4px;
		color: var(--text-muted);
		font-size: 13px;
	}
	.twodu :global(input),
	.twodu :global(textarea),
	.twodu :global(select) {
		box-sizing: border-box;
		width: 100%;
		min-height: var(--btn-h);
		padding: 8px 10px;
		border: 1px solid var(--rule);
		border-radius: var(--btn-radius);
		background: var(--bg-secondary);
		color: var(--text-main);
		font: inherit;
		font-size: 14px;
	}
	:global(html[data-touch]) .twodu :global(:is(input, textarea, select)) {
		min-height: var(--tap);
		font-size: 16px;
	}
	:global(html[data-touch]) .twodu :global(:is(.btn, .link)),
	:global(html[data-touch]) .tabs button {
		min-height: var(--tap);
	}
	.twodu :global(h3) {
		margin: 0;
		color: var(--text-muted);
		font-size: 13px;
		font-weight: 600;
	}
	.twodu :global(form) {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.twodu :global(:is(button, input, textarea, select):focus-visible) {
		outline: 2px solid var(--focus-ring);
		outline-offset: 1px;
	}
</style>
