<script lang="ts">
	import { getAppState } from '../stores/app.svelte';
	import Mounted from './Mounted.svelte';
	import type { ExtensionView } from './registry';

	const app = getAppState();
	const active = $derived(app.activeView);
	/** Beside the one sidebar, a view is a sheet like the notes' panes. */
	const sheet = $derived(app.shellSidebar && app.layout !== 'phone');
	// A view mounts the first time it shows, then stays mounted (hidden) so it
	// keeps its state while another view or the notes UI is in front.
	// Not reactive on purpose: it only remembers, `active` drives the update.
	const seen: Record<string, true> = {};
	const mounted = $derived.by((): ExtensionView[] => {
		if (active) seen[active.id] = true;
		return app.primaryViews.filter((v) => seen[v.id]);
	});
</script>

<div class={['primary-views', { sheet }]} hidden={!active} inert={!active}>
	{#each mounted as view (view.id)}
		<section
			class="primary-view"
			aria-label={view.label}
			data-view={view.id}
			hidden={view !== active}
			inert={view !== active}
		>
			<svelte:boundary>
				{#if view.component}
					<view.component />
				{:else if view.mount}
					<Mounted mount={view.mount} />
				{/if}
				{#snippet failed(error, reset)}
					<div class="failed">
						<p role="alert">
							This view could not open: {error instanceof Error ? error.message : 'Unknown error'}
						</p>
						<button onclick={reset}>Try again</button>
					</div>
				{/snippet}
			</svelte:boundary>
		</section>
	{/each}
</div>

<style>
	/* Covers the notes UI (which stays mounted beneath); Settings / Changes open above. */
	.primary-views {
		position: absolute;
		inset: 0;
		z-index: 5;
		display: flex;
		background: var(--bg-primary);
	}
	.primary-view {
		flex: 1;
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
		overflow: auto;
	}
	.sheet {
		padding: 0 10px 10px 4px;
	}
	.sheet .primary-view {
		border-radius: 12px;
		background: var(--bg-editor);
		box-shadow: var(--shadow-pane);
	}
	.primary-views[hidden],
	.primary-view[hidden] {
		display: none;
	}
	.failed {
		padding: 16px;
	}
	button {
		font: inherit;
		color: var(--text);
		background: transparent;
		border: 1px solid var(--rule);
		border-radius: var(--btn-radius);
		min-height: var(--btn-h);
		padding: 0 12px;
		cursor: pointer;
	}
	@media (hover: hover) {
		button:hover {
			background: var(--bg-hover);
		}
	}
	button:focus-visible {
		outline: 2px solid var(--focus-ring);
	}
</style>
