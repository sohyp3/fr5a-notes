<script lang="ts">
	import type { ExtensionHost } from './host';
	import { SCENE_H, SCENE_W, SHIRT_PALETTE, SKIN_PALETTE } from './office/engine';
	import { hitTestAgent, renderOffice } from './office/renderer';
	import type { AgentMood, AgentRole, OfficeTheme } from './office/types';
	import type { PixelHqStore } from './store.svelte';

	interface Props {
		host: ExtensionHost;
		store: PixelHqStore;
		mode: 'full' | 'side';
	}

	let { host, store, mode }: Props = $props();

	let rootEl: HTMLDivElement | undefined = $state();
	let canvasEl: HTMLCanvasElement | undefined = $state();
	let wide = $state(false);

	// Studio form fields.
	let companyName = $state('');
	let companyTagline = $state('');
	let newEmpName = $state('');
	let newEmpRole = $state<AgentRole>('coder');

	const THEMES: { id: OfficeTheme; label: string }[] = [
		{ id: 'loft', label: 'Loft' },
		{ id: 'studio', label: 'Studio' },
		{ id: 'cyber', label: 'Cyber' },
		{ id: 'bunker', label: 'Bunker' }
	];

	const ROLES: { id: AgentRole; label: string }[] = [
		{ id: 'lead', label: 'Lead' },
		{ id: 'coder', label: 'Coder' },
		{ id: 'researcher', label: 'Scout' },
		{ id: 'writer', label: 'Writer' },
		{ id: 'designer', label: 'Design' },
		{ id: 'ops', label: 'Ops' }
	];

	const HAIR_LABELS = ['Spiky', 'Bob', 'Bun', 'Beanie', 'Cap', 'Headset'];

	const MOOD_META: Record<AgentMood, { label: string; tone: string }> = {
		idle: { label: 'Chill', tone: 'neutral' },
		coffee: { label: 'Coffee break', tone: 'neutral' },
		thinking: { label: 'Thinking', tone: 'work' },
		typing: { label: 'Typing', tone: 'work' },
		tool: { label: 'Using tool', tone: 'work' },
		waiting: { label: 'Needs you!', tone: 'warn' },
		error: { label: 'Hit a snag', tone: 'err' },
		celebrate: { label: 'Shipped!', tone: 'ok' }
	};

	const snapshot = $derived.by(() => {
		void store.version;
		const engine = store.engine;
		return {
			name: engine.config.name,
			tagline: engine.config.tagline,
			theme: engine.config.theme,
			shipped: engine.config.shipped,
			summary: engine.summary(),
			agents: [...engine.agents],
			activity: engine.activity.slice(0, wide ? 14 : 8),
			selected: store.selectedAgent()
		};
	});

	$effect(() => {
		if (store.studioOpen) {
			companyName = snapshot.name;
			companyTagline = snapshot.tagline;
		}
	});

	$effect(() => {
		const el = rootEl;
		if (!el) return;
		const update = () => {
			wide = el.clientWidth >= 640;
		};
		update();
		if (typeof ResizeObserver === 'undefined') return;
		const ro = new ResizeObserver(update);
		ro.observe(el);
		return () => ro.disconnect();
	});

	$effect(() => {
		const canvas = canvasEl;
		if (!canvas) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		let raf = 0;
		let alive = true;

		const isReducedMotion = () =>
			document.documentElement.dataset.motion === 'off' ||
			window.matchMedia('(prefers-reduced-motion: reduce)').matches;

		const isDarkHost = () => {
			const theme = document.documentElement.dataset.theme;
			if (theme === 'dark') return true;
			if (theme === 'light') return false;
			return window.matchMedia('(prefers-color-scheme: dark)').matches;
		};

		const draw = (now: number) => {
			if (!alive) return;
			// Only animate/draw when actually visible in DOM.
			if (!document.hidden && canvas.offsetParent !== null) {
				store.tickFrame(now, isReducedMotion());
				renderOffice(ctx, store.engine, store.selectedId, isDarkHost());
			}
			raf = requestAnimationFrame(draw);
		};

		raf = requestAnimationFrame(draw);
		return () => {
			alive = false;
			cancelAnimationFrame(raf);
		};
	});

	$effect(() => {
		return host.ui.onBack(() => {
			if (store.studioOpen) {
				store.studioOpen = false;
				return true;
			}
			if (store.selectedId) {
				store.selectedId = null;
				return true;
			}
			return false;
		});
	});

	function onCanvasClick(e: MouseEvent): void {
		const canvas = canvasEl;
		if (!canvas) return;
		const rect = canvas.getBoundingClientRect();
		const hit = hitTestAgent(
			store.engine,
			e.clientX - rect.left,
			e.clientY - rect.top,
			rect.width,
			rect.height
		);
		store.selectAgent(hit ? hit.id : null);
	}

	function saveStudioMeta(e: SubmitEvent): void {
		e.preventDefault();
		store.setCompanyMeta(companyName, companyTagline);
		host.ui.notify('ok', 'Company details saved');
	}

	function hireEmployee(e: SubmitEvent): void {
		e.preventDefault();
		if (!newEmpName.trim()) return;
		store.addEmployee(newEmpName, newEmpRole);
		newEmpName = '';
		host.ui.notify('ok', 'New pixel teammate hired!');
	}

	function formatTime(at: number): string {
		const d = new Date(at);
		return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
	}
</script>

<div class={['hq', { wide, compact: !wide }]} bind:this={rootEl} data-hq-mode={mode}>
	<header class="hq-bar">
		<div class="hq-brand">
			<span class="hq-name">{snapshot.name}</span>
			<span
				class={[
					'hq-pill',
					{
						warn: snapshot.summary.waiting > 0,
						work: snapshot.summary.waiting === 0 && snapshot.summary.working > 0
					}
				]}
			>
				{#if snapshot.summary.waiting > 0}
					{snapshot.summary.waiting} waiting
				{:else if snapshot.summary.working > 0}
					{snapshot.summary.working} working
				{:else}
					All chill
				{/if}
			</span>
			<span class="hq-stat" title="Completed agent runs">
				{snapshot.shipped} shipped
			</span>
		</div>
		<div class="hq-actions">
			<button
				type="button"
				class={['hq-btn', { active: store.studioOpen }]}
				onclick={() => (store.studioOpen = !store.studioOpen)}
			>
				Company
			</button>
			{#if mode === 'full' && host.ui.openSidePanel}
				<button
					type="button"
					class="hq-btn"
					title="Dock Pixel HQ on the side"
					onclick={() => host.ui.openSidePanel?.('office')}
				>
					Side tab
				</button>
			{/if}
		</div>
	</header>

	{#if store.locked}
		<div class="hq-banner">
			<span>PixelHQ folder is encrypted and locked.</span>
			<button type="button" class="hq-btn primary" onclick={() => void store.unlock()}>
				Unlock vault
			</button>
		</div>
	{/if}

	<div class="hq-grid">
		<section class="hq-stage-col">
			<div class="hq-canvas-card">
				<canvas
					bind:this={canvasEl}
					class="hq-canvas"
					width={SCENE_W}
					height={SCENE_H}
					aria-label="Pixel HQ live agent office"
					onclick={onCanvasClick}
				></canvas>
				<div class="hq-canvas-foot">
					<div class="hq-themes" role="group" aria-label="Office theme">
						{#each THEMES as t (t.id)}
							<button
								type="button"
								class={['hq-chip', { active: snapshot.theme === t.id }]}
								onclick={() => store.setTheme(t.id)}
							>
								{t.label}
							</button>
						{/each}
					</div>
					<span class="hq-hint">Click any character to inspect</span>
				</div>
			</div>

			<div class="hq-sim">
				<span class="hq-label">Simulate:</span>
				<button type="button" class="hq-chip" onclick={() => store.runDemo('sprint')}>
					Sprint
				</button>
				<button type="button" class="hq-chip" onclick={() => store.runDemo('spawn')}>
					Team Spawn
				</button>
				<button type="button" class="hq-chip" onclick={() => store.runDemo('approval')}>
					Approval Bell
				</button>
				<button type="button" class="hq-chip" onclick={() => store.runDemo('party')}>
					Ship Party
				</button>
			</div>

			<div class="hq-roster" aria-label="Office crew">
				{#each snapshot.agents as agent (agent.id)}
					{@const meta = MOOD_META[agent.mood]}
					<button
						type="button"
						class={['hq-agent-chip', { selected: store.selectedId === agent.id }]}
						onclick={() => store.selectAgent(agent.id)}
					>
						<span class="hq-swatch" style:background={agent.shirt}></span>
						<span class="hq-agent-name">{agent.name}</span>
						<span class={['hq-dot', meta.tone]} title={meta.label}></span>
					</button>
				{/each}
			</div>

			{#if snapshot.selected}
				{@const sel = snapshot.selected}
				{@const meta = MOOD_META[sel.mood]}
				<div class="hq-card hq-inspector">
					<div class="hq-card-head">
						<div class="hq-inspector-title">
							<span class="hq-swatch lg" style:background={sel.shirt}></span>
							<div>
								<div class="hq-strong">{sel.name}</div>
								<div class="hq-sub">
									{sel.source === 'custom'
										? 'Custom crew'
										: sel.source === 'cloud'
											? 'Cloud agent'
											: 'Local AI'}
									{#if sel.model}· {sel.model}{/if}
								</div>
							</div>
						</div>
						<span class={['hq-pill', meta.tone]}>{meta.label}</span>
					</div>

					{#if sel.taskText || sel.toolName}
						<div class="hq-now">
							{#if sel.toolName}
								<span class="hq-code">{sel.toolName}</span>
							{/if}
							{#if sel.taskText}
								<span>{sel.taskText}</span>
							{/if}
						</div>
					{/if}

					<div class="hq-metrics">
						<span>{sel.runsDone} runs</span>
						<span>{sel.toolsUsed} tools</span>
						<span>Desk #{sel.deskIndex + 1}</span>
					</div>

					<div class="hq-customize">
						<div class="hq-row">
							<span class="hq-label">Role</span>
							<div class="hq-pills">
								{#each ROLES as r (r.id)}
									<button
										type="button"
										class={['hq-chip', { active: sel.role === r.id }]}
										onclick={() => store.customizeAgent(sel.id, { role: r.id })}
									>
										{r.label}
									</button>
								{/each}
							</div>
						</div>

						<div class="hq-row">
							<span class="hq-label">Style</span>
							<div class="hq-pills">
								<button type="button" class="hq-chip" onclick={() => store.cycleHair(sel)}>
									Hair: {HAIR_LABELS[sel.hair]}
								</button>
								<button
									type="button"
									class={['hq-chip', { active: sel.glasses }]}
									onclick={() => store.customizeAgent(sel.id, { glasses: !sel.glasses })}
								>
									Glasses
								</button>
							</div>
						</div>

						<div class="hq-row">
							<span class="hq-label">Shirt</span>
							<div class="hq-swatches">
								{#each SHIRT_PALETTE as c (c)}
									<button
										type="button"
										class={['hq-color', { active: sel.shirt === c }]}
										style:background={c}
										aria-label={`Shirt color ${c}`}
										onclick={() => store.customizeAgent(sel.id, { shirt: c })}
									></button>
								{/each}
							</div>
						</div>

						<div class="hq-row">
							<span class="hq-label">Tone</span>
							<div class="hq-swatches">
								{#each SKIN_PALETTE as c (c)}
									<button
										type="button"
										class={['hq-color', { active: sel.skin === c }]}
										style:background={c}
										aria-label={`Skin tone ${c}`}
										onclick={() => store.customizeAgent(sel.id, { skin: c })}
									></button>
								{/each}
							</div>
						</div>
					</div>

					{#if sel.source === 'custom'}
						<div class="hq-card-foot">
							<button
								type="button"
								class="hq-btn danger"
								onclick={() => store.removeEmployee(sel.id)}
							>
								Remove teammate
							</button>
						</div>
					{/if}
				</div>
			{/if}
		</section>

		<aside class="hq-side-col">
			{#if store.studioOpen}
				<div class="hq-card">
					<div class="hq-card-head">
						<span class="hq-strong">Company Studio</span>
						<button type="button" class="hq-chip" onclick={() => (store.studioOpen = false)}>
							Done
						</button>
					</div>

					<form class="hq-form" onsubmit={saveStudioMeta}>
						<label class="hq-field">
							<span>Company name</span>
							<input
								type="text"
								maxlength="32"
								bind:value={companyName}
								placeholder="FR5A STUDIO"
							/>
						</label>
						<label class="hq-field">
							<span>Tagline</span>
							<input
								type="text"
								maxlength="80"
								bind:value={companyTagline}
								placeholder="Tiny agents shipping big things"
							/>
						</label>
						<button type="submit" class="hq-btn primary">Save sign</button>
					</form>

					<hr class="hq-rule" />

					<form class="hq-form" onsubmit={hireEmployee}>
						<div class="hq-strong sm">Hire custom pixel teammate</div>
						<div class="hq-inline">
							<input
								type="text"
								maxlength="24"
								bind:value={newEmpName}
								placeholder="Name (e.g. Nova)"
							/>
							<select bind:value={newEmpRole} aria-label="Employee role">
								{#each ROLES as r (r.id)}
									<option value={r.id}>{r.label}</option>
								{/each}
							</select>
							<button type="submit" class="hq-btn primary">Hire</button>
						</div>
					</form>

					<div class="hq-card-foot">
						<button type="button" class="hq-btn" onclick={() => store.resetDefaults()}>
							Reset starter crew
						</button>
					</div>
				</div>
			{/if}

			<div class="hq-card hq-feed">
				<div class="hq-card-head">
					<span class="hq-strong">Live Activity</span>
					<span class="hq-sub">{snapshot.agents.length} at HQ</span>
				</div>

				{#if snapshot.activity.length === 0}
					<p class="hq-empty">
						Run any chat or agent task — your pixel crew will rush to their desks, use tools, send
						subagent couriers, and throw confetti when work ships.
					</p>
				{:else}
					<ul class="hq-feed-list">
						{#each snapshot.activity as item (item.id)}
							<li class={['hq-feed-row', item.tone]}>
								<span class="hq-feed-time">{formatTime(item.at)}</span>
								<span class="hq-feed-agent">{item.agentName}</span>
								<span class="hq-feed-text">{item.summary}</span>
							</li>
						{/each}
					</ul>
				{/if}
			</div>
		</aside>
	</div>
</div>

<style>
	.hq {
		display: flex;
		flex-direction: column;
		gap: 10px;
		height: 100%;
		overflow-y: auto;
		padding: 10px 12px 18px;
		background: var(--bg-primary);
		color: var(--text-main);
		font-size: 12.5px;
		box-sizing: border-box;
	}

	.hq-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		flex-wrap: wrap;
	}

	.hq-brand {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		flex-wrap: wrap;
	}

	.hq-name {
		font-size: 14px;
		font-weight: 700;
		letter-spacing: 0.03em;
		color: var(--text-strong);
	}

	.hq-pill {
		font-size: 11px;
		font-weight: 600;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--bg-secondary);
		color: var(--text-muted);
		border: 1px solid var(--rule);
	}

	.hq-pill.work {
		background: var(--accent-soft);
		color: var(--accent-ink);
		border-color: transparent;
	}

	.hq-pill.warn {
		background: rgba(245, 159, 0, 0.16);
		color: #d97706;
		border-color: rgba(245, 159, 0, 0.35);
	}

	.hq-pill.ok {
		background: rgba(47, 158, 68, 0.15);
		color: #2f9e44;
		border-color: rgba(47, 158, 68, 0.3);
	}

	.hq-pill.err {
		background: rgba(224, 49, 49, 0.14);
		color: var(--danger);
		border-color: rgba(224, 49, 49, 0.3);
	}

	.hq-stat {
		font-size: 11px;
		color: var(--text-muted);
	}

	.hq-actions {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.hq-btn {
		height: 28px;
		padding: 0 10px;
		border-radius: var(--btn-radius, 7px);
		border: 1px solid var(--rule);
		background: var(--bg-secondary);
		color: var(--text-main);
		font-size: 12px;
		font-weight: 500;
		cursor: pointer;
	}

	.hq-btn:hover {
		background: var(--bg-hover);
	}

	.hq-btn.active,
	.hq-btn.primary {
		background: var(--accent);
		color: var(--on-accent);
		border-color: transparent;
	}

	.hq-btn.danger {
		color: var(--danger);
		border-color: rgba(224, 49, 49, 0.35);
		background: transparent;
	}

	.hq-banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 8px 10px;
		border-radius: 8px;
		border: 1px solid var(--rule);
		background: var(--bg-secondary);
	}

	.hq-grid {
		display: grid;
		grid-template-columns: 1fr;
		gap: 10px;
		align-items: start;
	}

	.hq.wide .hq-grid {
		grid-template-columns: minmax(0, 1.45fr) minmax(240px, 0.9fr);
		gap: 14px;
		max-width: 1120px;
		width: 100%;
		margin: 0 auto;
	}

	.hq-stage-col,
	.hq-side-col {
		display: flex;
		flex-direction: column;
		gap: 10px;
		min-width: 0;
	}

	.hq-canvas-card {
		border-radius: 10px;
		border: 1px solid var(--rule);
		background: var(--bg-secondary);
		overflow: hidden;
	}

	.hq-canvas {
		display: block;
		width: 100%;
		height: auto;
		aspect-ratio: 16 / 10;
		image-rendering: pixelated;
		image-rendering: crisp-edges;
		cursor: pointer;
	}

	.hq-canvas-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 6px 8px;
		border-top: 1px solid var(--rule);
		flex-wrap: wrap;
	}

	.hq-themes,
	.hq-sim,
	.hq-roster,
	.hq-pills,
	.hq-swatches {
		display: flex;
		align-items: center;
		gap: 5px;
		flex-wrap: wrap;
	}

	.hq-hint,
	.hq-label,
	.hq-sub {
		font-size: 11px;
		color: var(--text-muted);
	}

	.hq-chip {
		height: 24px;
		padding: 0 8px;
		border-radius: 999px;
		border: 1px solid var(--rule);
		background: var(--bg-primary);
		color: var(--text-main);
		font-size: 11px;
		cursor: pointer;
	}

	.hq-chip:hover {
		background: var(--bg-hover);
	}

	.hq-chip.active {
		background: var(--accent-soft);
		color: var(--accent-ink);
		border-color: var(--accent);
		font-weight: 600;
	}

	.hq-agent-chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 26px;
		padding: 0 9px;
		border-radius: 999px;
		border: 1px solid var(--rule);
		background: var(--bg-secondary);
		color: var(--text-main);
		font-size: 11.5px;
		cursor: pointer;
	}

	.hq-agent-chip.selected {
		border-color: var(--accent);
		background: var(--accent-soft);
		color: var(--accent-ink);
	}

	.hq-swatch {
		width: 8px;
		height: 8px;
		border-radius: 2px;
		flex-shrink: 0;
	}

	.hq-swatch.lg {
		width: 14px;
		height: 14px;
		border-radius: 4px;
	}

	.hq-dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--text-muted);
		opacity: 0.55;
	}

	.hq-dot.work {
		background: #339af0;
		opacity: 1;
	}

	.hq-dot.warn {
		background: #f59f00;
		opacity: 1;
	}

	.hq-dot.ok {
		background: #40c057;
		opacity: 1;
	}

	.hq-dot.err {
		background: #fa5252;
		opacity: 1;
	}

	.hq-card {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 10px 12px;
		border-radius: 10px;
		border: 1px solid var(--rule);
		background: var(--bg-secondary);
	}

	.hq-card-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.hq-inspector-title {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.hq-strong {
		font-weight: 600;
		color: var(--text-strong);
	}

	.hq-strong.sm {
		font-size: 12px;
	}

	.hq-now {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
		padding: 6px 8px;
		border-radius: 6px;
		background: var(--bg-primary);
		font-size: 12px;
	}

	.hq-code {
		font-family: monospace;
		font-size: 11px;
		padding: 1px 5px;
		border-radius: 4px;
		background: var(--accent-soft);
		color: var(--accent-ink);
	}

	.hq-metrics {
		display: flex;
		gap: 12px;
		font-size: 11.5px;
		color: var(--text-muted);
	}

	.hq-customize {
		display: flex;
		flex-direction: column;
		gap: 7px;
		padding-top: 4px;
		border-top: 1px solid var(--rule);
	}

	.hq-row {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}

	.hq-row .hq-label {
		min-width: 36px;
	}

	.hq-color {
		width: 18px;
		height: 18px;
		border-radius: 4px;
		border: 2px solid transparent;
		cursor: pointer;
		padding: 0;
	}

	.hq-color.active {
		border-color: var(--text-strong);
	}

	.hq-form {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.hq-field {
		display: flex;
		flex-direction: column;
		gap: 3px;
		font-size: 11.5px;
		color: var(--text-muted);
	}

	.hq-field input,
	.hq-inline input,
	.hq-inline select {
		height: 30px;
		padding: 0 8px;
		border-radius: 6px;
		border: 1px solid var(--rule);
		background: var(--bg-primary);
		color: var(--text-main);
		font-size: 12.5px;
	}

	.hq-inline {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}

	.hq-inline input {
		flex: 1 1 110px;
		min-width: 90px;
	}

	.hq-rule {
		border: 0;
		border-top: 1px solid var(--rule);
		margin: 2px 0;
	}

	.hq-card-foot {
		display: flex;
		justify-content: flex-end;
		padding-top: 2px;
	}

	.hq-empty {
		margin: 0;
		color: var(--text-muted);
		line-height: 1.45;
		font-size: 12px;
	}

	.hq-feed-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 5px;
	}

	.hq-feed-row {
		display: flex;
		align-items: baseline;
		gap: 6px;
		padding: 4px 6px;
		border-radius: 6px;
		background: var(--bg-primary);
		font-size: 11.5px;
		border-left: 2px solid var(--rule);
	}

	.hq-feed-row.work {
		border-left-color: #339af0;
	}

	.hq-feed-row.warn {
		border-left-color: #f59f00;
	}

	.hq-feed-row.ok {
		border-left-color: #40c057;
	}

	.hq-feed-row.err {
		border-left-color: #fa5252;
	}

	.hq-feed-time {
		font-family: monospace;
		font-size: 10.5px;
		color: var(--text-muted);
		flex-shrink: 0;
	}

	.hq-feed-agent {
		font-weight: 600;
		color: var(--text-strong);
		flex-shrink: 0;
	}

	.hq-feed-text {
		color: var(--text-main);
		min-width: 0;
		word-break: break-word;
	}
</style>
