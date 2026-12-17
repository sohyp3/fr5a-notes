<script lang="ts">
	import { fade, fly } from 'svelte/transition';
	import { easeDrawer, easeOut, ms, scrimIn, scrimOut } from '../motion';
	import { getAppState, PANE_WIDTHS } from '../stores/app.svelte';
	import Icon from '../components/Icon.svelte';
	import Resizer from '../components/Resizer.svelte';
	import Mounted from './Mounted.svelte';
	import type { ExtensionSidePanel } from './registry';

	let {
		maxWidth = PANE_WIDTHS.sidePanel.max
	}: {
		/** Maximum width allowed so the main area keeps room. */
		maxWidth?: number;
	} = $props();

	const app = getAppState();
	const phone = $derived(app.layout === 'phone');
	const panels = $derived(app.sidePanels);
	const active = $derived(app.activeSidePanel);

	// Mount each side panel lazily on first open and keep it mounted while closed
	// so timers, animations, and live feeds continue uninterrupted.
	const seen: Record<string, true> = {};
	const mounted = $derived.by((): ExtensionSidePanel[] => {
		const liveIds = new Set(panels.map((p) => p.id));
		for (const id of Object.keys(seen)) {
			if (!liveIds.has(id)) delete seen[id];
		}
		if (active) seen[active.id] = true;
		return panels.filter((p) => seen[p.id]);
	});

	const panelWidth = $derived.by(() => {
		const preferred = app.widths.sidePanel || active?.width || PANE_WIDTHS.sidePanel.def;
		const hi = Math.max(PANE_WIDTHS.sidePanel.min, Math.min(PANE_WIDTHS.sidePanel.max, maxWidth));
		return Math.max(PANE_WIDTHS.sidePanel.min, Math.min(hi, preferred));
	});

	function expandActive(): void {
		if (!active?.viewId) return;
		const target = active.viewId;
		app.closeSidePanel();
		app.setPrimaryView(target);
	}
</script>

{#if panels.length}
	{#if phone}
		{#if active}
			<button
				type="button"
				class="scrim side-scrim"
				aria-label="Close {active.label}"
				onclick={() => app.closeSidePanel()}
				in:fade={scrimIn}
				out:fade={scrimOut}
			></button>
			<aside
				class="side-sheet"
				aria-label={active.label}
				data-side-panel={active.id}
				in:fly={{ x: '100%', opacity: 1, duration: ms.pane, easing: easeDrawer }}
				out:fly={{ x: '100%', opacity: 1, duration: ms.exit, easing: easeOut }}
			>
				<header class="panel-head">
					<span class="head-ico" aria-hidden="true"><Icon name={active.icon} size={16} /></span>
					<span class="head-title">{active.label}</span>
					{#if active.viewId}
						<button
							type="button"
							class="head-btn"
							title="Open full screen"
							aria-label="Open {active.label} full screen"
							onclick={expandActive}
						>
							<Icon name="expand" size={15} />
						</button>
					{/if}
					<button
						type="button"
						class="head-btn"
						title="Close side panel"
						aria-label="Close {active.label}"
						onclick={() => app.closeSidePanel()}
					>
						<Icon name="close" size={16} />
					</button>
				</header>
				<div class="panel-body">
					{#each mounted as panel (panel.id)}
						<div
							class="panel-slot"
							data-side-slot={panel.id}
							hidden={panel.id !== active.id}
							inert={panel.id !== active.id}
						>
							<svelte:boundary>
								{#if panel.component}
									<panel.component />
								{:else if panel.mount}
									{#key panel.mount}
										<Mounted mount={panel.mount} />
									{/key}
								{/if}
								{#snippet failed(error, reset)}
									<div class="failed">
										<p role="alert">
											This side panel could not open: {error instanceof Error
												? error.message
												: 'Unknown error'}
										</p>
										<button type="button" onclick={reset}>Try again</button>
									</div>
								{/snippet}
							</svelte:boundary>
						</div>
					{/each}
				</div>
			</aside>
		{/if}
	{:else}
		<div class={['side-dock', { open: !!active }]}>
			{#if active}
				<Resizer
					value={panelWidth}
					min={PANE_WIDTHS.sidePanel.min}
					max={Math.max(PANE_WIDTHS.sidePanel.min, Math.min(PANE_WIDTHS.sidePanel.max, maxWidth))}
					edge="start"
					label="Resize extension panel"
					onresize={(px) => app.setWidth('sidePanel', px)}
					onreset={() => app.resetWidth('sidePanel')}
				/>
			{/if}
			<aside
				class="side-pane"
				style:width={active ? `${panelWidth}px` : '0px'}
				aria-label={active?.label ?? 'Extension side panel'}
				data-side-panel={active?.id ?? undefined}
				hidden={!active}
				inert={!active}
			>
				{#if active}
					<header class="panel-head">
						<span class="head-ico" aria-hidden="true"><Icon name={active.icon} size={16} /></span>
						<span class="head-title">{active.label}</span>
						{#if active.viewId}
							<button
								type="button"
								class="head-btn"
								title="Expand to full view"
								aria-label="Expand {active.label}"
								onclick={expandActive}
							>
								<Icon name="expand" size={14} />
							</button>
						{/if}
						<button
							type="button"
							class="head-btn"
							title="Close side panel"
							aria-label="Close {active.label}"
							onclick={() => app.closeSidePanel()}
						>
							<Icon name="close" size={15} />
						</button>
					</header>
				{/if}
				<div class="panel-body">
					{#each mounted as panel (panel.id)}
						<div
							class="panel-slot"
							data-side-slot={panel.id}
							hidden={panel.id !== active?.id}
							inert={panel.id !== active?.id}
						>
							<svelte:boundary>
								{#if panel.component}
									<panel.component />
								{:else if panel.mount}
									{#key panel.mount}
										<Mounted mount={panel.mount} />
									{/key}
								{/if}
								{#snippet failed(error, reset)}
									<div class="failed">
										<p role="alert">
											This side panel could not open: {error instanceof Error
												? error.message
												: 'Unknown error'}
										</p>
										<button type="button" onclick={reset}>Try again</button>
									</div>
								{/snippet}
							</svelte:boundary>
						</div>
					{/each}
				</div>
			</aside>

			<nav class="side-rail" aria-label="Extension side tabs">
				{#each panels as panel (panel.id)}
					{@const on = active?.id === panel.id}
					<button
						type="button"
						class={['rail-tab', { on }]}
						aria-label={panel.badge ? `${panel.label}, ${panel.badge} waiting` : panel.label}
						aria-pressed={on}
						title={on ? `Hide ${panel.label}` : `Open ${panel.label} on side`}
						onclick={() => app.toggleSidePanel(panel.id)}
					>
						<span class="rail-ico">
							<Icon name={panel.icon} size={17} stroke={1.85} />
							{#if panel.badge}
								<span class="rail-badge">{panel.badge > 99 ? '99+' : panel.badge}</span>
							{/if}
						</span>
						<span class="rail-label">{panel.label}</span>
					</button>
				{/each}
			</nav>
		</div>
	{/if}
{/if}

<style>
	.side-dock {
		flex: 0 0 auto;
		display: flex;
		align-items: stretch;
		min-height: 0;
		height: 100%;
		padding-bottom: 10px;
		box-sizing: border-box;
	}

	.side-pane {
		flex: 0 0 auto;
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
		background: var(--bg-editor);
		border-radius: 12px;
		box-shadow: var(--shadow-pane);
		overflow: hidden;
		margin-right: 4px;
	}

	.side-pane[hidden] {
		display: none;
	}

	.panel-head {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		gap: 7px;
		height: 38px;
		padding: 0 8px 0 12px;
		border-bottom: 1px solid var(--bg-hover);
		user-select: none;
	}

	.head-ico {
		display: grid;
		place-items: center;
		color: var(--accent-ink);
		flex: none;
	}

	.head-title {
		flex: 1;
		min-width: 0;
		font-size: 13px;
		font-weight: 600;
		color: var(--text-strong);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.head-btn {
		flex: none;
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 7px;
		color: var(--text-muted);
		transition:
			background var(--dur-fast) ease,
			color var(--dur-fast) ease;
	}

	:global(html[data-touch]) .head-btn {
		width: var(--tap);
		height: var(--tap);
	}

	@media (hover: hover) {
		.head-btn:hover {
			background: var(--bg-hover);
			color: var(--text);
		}
	}

	.head-btn:focus-visible {
		outline: 2px solid var(--focus-ring);
	}

	.panel-body {
		flex: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
		overflow: hidden;
		/* Here, not on .panel-slot: it scrolls, and would take fixed bars along. */
		contain: layout;
	}

	.panel-slot {
		flex: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
		overflow: auto;
	}

	.panel-slot[hidden] {
		display: none;
	}

	/* --- right-edge vertical tab rail --------------------------------------- */
	.side-rail {
		flex: 0 0 42px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		padding: 4px 4px 8px;
		box-sizing: border-box;
		overflow-y: auto;
		scrollbar-width: none;
	}

	.side-rail::-webkit-scrollbar {
		display: none;
	}

	.rail-tab {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 5px;
		width: 34px;
		padding: 9px 2px;
		border-radius: 9px;
		color: var(--text-muted);
		transition:
			background var(--dur-fast) ease,
			color var(--dur-fast) ease,
			transform var(--dur-fast) ease;
	}

	:global(html[data-touch]) .rail-tab {
		width: 40px;
		min-height: var(--tap);
	}

	.rail-tab.on {
		background: var(--accent-soft);
		color: var(--accent-ink);
	}

	.rail-tab:active {
		transform: scale(var(--press-icon));
	}

	@media (hover: hover) {
		.rail-tab:hover:not(.on) {
			background: var(--bg-hover);
			color: var(--text-strong);
		}
	}

	.rail-tab:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: -1px;
	}

	.rail-ico {
		position: relative;
		display: grid;
		place-items: center;
	}

	.rail-label {
		writing-mode: vertical-rl;
		font-size: 11px;
		font-weight: 550;
		letter-spacing: 0.01em;
		max-height: 88px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.rail-tab.on .rail-label {
		font-weight: 650;
	}

	.rail-badge {
		position: absolute;
		top: -6px;
		right: -8px;
		min-width: 15px;
		height: 15px;
		padding: 0 3px;
		border-radius: 999px;
		background: var(--accent);
		color: var(--on-accent);
		font-size: 9.5px;
		font-weight: 700;
		line-height: 15px;
		text-align: center;
	}

	/* --- phone overlay sheet ------------------------------------------------ */
	.side-scrim {
		position: fixed;
		inset: 0;
		z-index: 25;
		background: rgba(0, 0, 0, 0.28);
	}

	.side-sheet {
		position: fixed;
		top: env(safe-area-inset-top, 0px);
		right: 0;
		bottom: 0;
		z-index: 26;
		width: min(92vw, 420px);
		display: flex;
		flex-direction: column;
		background: var(--bg-editor);
		box-shadow: -8px 0 28px rgba(0, 0, 0, 0.18);
		overflow: hidden;
	}

	.failed {
		padding: 16px;
	}

	.failed button {
		font: inherit;
		color: var(--text);
		background: transparent;
		border: 1px solid var(--rule);
		border-radius: var(--btn-radius);
		min-height: var(--btn-h);
		padding: 0 12px;
		cursor: pointer;
	}
</style>
