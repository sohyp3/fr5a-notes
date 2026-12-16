<script lang="ts">
	import { untrack } from 'svelte';
	import type { ExtensionHost } from './host';
	import { MAX_DESKS, SCENE_H, SCENE_W, SHIRT_PALETTE, SKIN_PALETTE } from './office/engine';
	import { RENDER_SCALE, hitTestScene, renderOffice } from './office/renderer';
	import type { AgentMood, AgentRole, OfficeTheme, SkyMode } from './office/types';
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
	let hoverCursor = $state<'default' | 'pointer'>('default');

	// Studio & inspector form fields.
	let companyName = $state('');
	let companyTagline = $state('');
	let newEmpName = $state('');
	let newEmpRole = $state<AgentRole>('coder');
	let editAgentName = $state('');
	let editAgentId = $state<string | null>(null);

	const THEMES: { id: OfficeTheme; label: string }[] = [
		{ id: 'loft', label: 'Loft' },
		{ id: 'studio', label: 'Studio' },
		{ id: 'cyber', label: 'Cyber' },
		{ id: 'bunker', label: 'Bunker' }
	];

	const SKY_MODES: { id: SkyMode; label: string }[] = [
		{ id: 'auto', label: 'Auto' },
		{ id: 'day', label: 'Day' },
		{ id: 'night', label: 'Night' }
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
		const selected = store.selectedAgent();
		const filterId = store.activityFilter === 'selected' && selected ? selected.id : null;
		const rawActivity = filterId
			? engine.activity.filter((a) => a.agentId === filterId)
			: engine.activity;
		return {
			name: engine.config.name,
			tagline: engine.config.tagline,
			theme: engine.config.theme,
			skyMode: engine.config.skyMode,
			shipped: engine.config.shipped,
			canHire: engine.canHire(),
			summary: engine.summary(),
			agents: [...engine.agents],
			activity: rawActivity.slice(0, wide ? 14 : 8),
			selected
		};
	});

	$effect(() => {
		if (store.studioOpen) {
			untrack(() => {
				companyName = store.engine.config.name;
				companyTagline = store.engine.config.tagline;
			});
		}
	});

	$effect(() => {
		const sel = snapshot.selected;
		if (sel && sel.id !== editAgentId) {
			editAgentId = sel.id;
			editAgentName = sel.name;
		} else if (!sel) {
			editAgentId = null;
			editAgentName = '';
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

	// Visibility-aware animation loop: pauses completely when hidden or offscreen.
	$effect(() => {
		const canvas = canvasEl;
		if (!canvas) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		let raf = 0;
		let alive = true;
		let visible = typeof IntersectionObserver === 'undefined';
		let lastDrawAt = 0;

		const isReducedMotion = () =>
			document.documentElement.dataset.motion === 'off' ||
			window.matchMedia('(prefers-reduced-motion: reduce)').matches;

		const isDarkHost = () => {
			const theme = document.documentElement.dataset.theme;
			if (theme === 'dark') return true;
			if (theme === 'light') return false;
			return window.matchMedia('(prefers-color-scheme: dark)').matches;
		};

		const paintNow = () => {
			renderOffice(ctx, store.engine, store.selectedId, isDarkHost(), store.hoveredId);
		};

		const loop = (now: number) => {
			if (!alive || !visible || document.hidden) {
				raf = 0;
				return;
			}
			const reduced = isReducedMotion();
			if (!reduced || now - lastDrawAt >= 95) {
				lastDrawAt = now;
				store.tickFrame(now, reduced);
				paintNow();
			}
			raf = requestAnimationFrame(loop);
		};

		const syncRunning = () => {
			if (!alive) return;
			const shouldRun = visible && !document.hidden;
			if (shouldRun && !raf) {
				store.resetFrameClock();
				paintNow();
				raf = requestAnimationFrame(loop);
			} else if (!shouldRun && raf) {
				cancelAnimationFrame(raf);
				raf = 0;
			}
		};

		let io: IntersectionObserver | null = null;
		if (typeof IntersectionObserver !== 'undefined') {
			io = new IntersectionObserver(
				(entries) => {
					visible = entries.some((e) => e.isIntersecting);
					syncRunning();
				},
				{ threshold: 0.01 }
			);
			io.observe(canvas);
		}

		const onVis = () => syncRunning();
		document.addEventListener('visibilitychange', onVis);
		syncRunning();

		return () => {
			alive = false;
			if (raf) cancelAnimationFrame(raf);
			io?.disconnect();
			document.removeEventListener('visibilitychange', onVis);
		};
	});

	$effect(() => {
		return host.ui.onBack(() => {
			if (!rootEl || rootEl.offsetParent === null) return false;
			if (store.studioOpen) {
				store.studioOpen = false;
				return true;
			}
			if (store.selectedId) {
				store.selectedId = null;
				store.activityFilter = 'all';
				return true;
			}
			return false;
		});
	});

	function onCanvasClick(e: MouseEvent): void {
		const canvas = canvasEl;
		if (!canvas) return;
		const rect = canvas.getBoundingClientRect();
		const hit = hitTestScene(
			store.engine,
			e.clientX - rect.left,
			e.clientY - rect.top,
			rect.width,
			rect.height
		);
		if (!hit) {
			store.selectAgent(null);
			return;
		}
		if (hit.kind === 'agent') {
			store.selectAgent(hit.agent.id);
		} else if (hit.kind === 'coffee') {
			store.sendForCoffee();
		} else if (hit.kind === 'bell') {
			store.ringBell();
		} else if (hit.kind === 'whiteboard') {
			store.studioOpen = !store.studioOpen;
		} else if (hit.kind === 'cat') {
			store.petCat();
		}
	}

	function onCanvasMove(e: PointerEvent): void {
		const canvas = canvasEl;
		if (!canvas || e.pointerType === 'touch') return;
		const rect = canvas.getBoundingClientRect();
		const hit = hitTestScene(
			store.engine,
			e.clientX - rect.left,
			e.clientY - rect.top,
			rect.width,
			rect.height
		);
		hoverCursor = hit ? 'pointer' : 'default';
		store.hoveredId = hit?.kind === 'agent' ? hit.agent.id : null;
	}

	function onCanvasLeave(): void {
		hoverCursor = 'default';
		store.hoveredId = null;
	}

	function saveStudioMeta(e: SubmitEvent): void {
		e.preventDefault();
		store.setCompanyMeta(companyName, companyTagline);
		host.ui.notify('ok', 'Company details saved');
	}

	function hireEmployee(e: SubmitEvent): void {
		e.preventDefault();
		if (!newEmpName.trim()) return;
		if (store.addEmployee(newEmpName, newEmpRole)) {
			newEmpName = '';
			host.ui.notify('ok', 'New pixel teammate hired!');
		}
	}

	function saveAgentName(e: SubmitEvent, id: string): void {
		e.preventDefault();
		const trimmed = editAgentName.trim();
		if (!trimmed) return;
		store.customizeAgent(id, { name: trimmed });
		host.ui.notify('ok', 'Teammate renamed');
	}

	function cycleSkyMode(): void {
		const idx = SKY_MODES.findIndex((m) => m.id === snapshot.skyMode);
		const next = SKY_MODES[(idx + 1) % SKY_MODES.length];
		store.setSkyMode(next.id);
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
			<span class="hq-stat" title="Completed top-level agent runs">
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

	{#if store.error}
		<div class="hq-banner err" role="alert">
			<span>Could not sync Pixel HQ: {store.error}</span>
			<button type="button" class="hq-chip" onclick={() => store.clearError()}>Dismiss</button>
		</div>
	{/if}

	<div class="hq-grid">
		<section class="hq-stage-col">
			<div class="hq-canvas-card">
				<canvas
					bind:this={canvasEl}
					class="hq-canvas"
					style:cursor={hoverCursor}
					width={SCENE_W * RENDER_SCALE}
					height={SCENE_H * RENDER_SCALE}
					aria-label="Pixel HQ live agent office"
					onclick={onCanvasClick}
					onpointermove={onCanvasMove}
					onpointerleave={onCanvasLeave}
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
					<div class="hq-foot-tools">
						<button
							type="button"
							class="hq-chip"
							title="Switch window sky lighting (Auto / Day / Night)"
							onclick={cycleSkyMode}
						>
							Sky: {SKY_MODES.find((m) => m.id === snapshot.skyMode)?.label ?? 'Auto'}
						</button>
						<button
							type="button"
							class={['hq-chip', { active: store.sfxEnabled }]}
							aria-pressed={store.sfxEnabled}
							title="Toggle subtle retro sound chimes"
							onclick={() => store.toggleSfx()}
						>
							SFX {store.sfxEnabled ? 'On' : 'Off'}
						</button>
					</div>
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

					{#if sel.bubbleText || sel.taskText || sel.toolName}
						<div class="hq-now">
							{#if sel.toolName}
								<span class="hq-code">{sel.toolName}</span>
							{/if}
							{#if sel.bubbleText && sel.bubbleText !== sel.taskText}
								<span class="hq-bubble-quote">“{sel.bubbleText}”</span>
							{/if}
							{#if sel.taskText}
								<span>{sel.taskText}</span>
							{/if}
						</div>
					{/if}

					<div class="hq-metrics">
						<span>{sel.runsDone} runs</span>
						<span>{sel.toolsUsed} tools</span>
						<span>{sel.deskIndex >= 0 ? `Desk #${sel.deskIndex + 1}` : 'Lounge'}</span>
					</div>

					<div class="hq-quick-actions">
						<button
							type="button"
							class="hq-chip"
							disabled={sel.activeRuns.length > 0}
							onclick={() => store.sendForCoffee(sel.id)}
						>
							Coffee break
						</button>
						<button type="button" class="hq-chip" onclick={() => store.cheerAgent(sel.id)}>
							Cheer
						</button>
					</div>

					<div class="hq-customize">
						{#if sel.source === 'custom'}
							<form class="hq-inline" onsubmit={(e) => saveAgentName(e, sel.id)}>
								<input
									type="text"
									maxlength="28"
									aria-label="Teammate name"
									bind:value={editAgentName}
									placeholder="Teammate name"
								/>
								<button type="submit" class="hq-btn">Rename</button>
							</form>
						{/if}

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
						<div class="hq-card-head">
							<span class="hq-strong sm">Hire custom pixel teammate</span>
							<span class="hq-sub">{snapshot.agents.length}/{MAX_DESKS} desks</span>
						</div>
						<div class="hq-inline">
							<input
								type="text"
								maxlength="24"
								bind:value={newEmpName}
								disabled={!snapshot.canHire}
								placeholder={snapshot.canHire ? 'Name (e.g. Nova)' : 'Office is full'}
							/>
							<select
								bind:value={newEmpRole}
								disabled={!snapshot.canHire}
								aria-label="Employee role"
							>
								{#each ROLES as r (r.id)}
									<option value={r.id}>{r.label}</option>
								{/each}
							</select>
							<button type="submit" class="hq-btn primary" disabled={!snapshot.canHire}>
								Hire
							</button>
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
					<div class="hq-foot-tools">
						{#if snapshot.selected}
							<button
								type="button"
								class={['hq-chip', { active: store.activityFilter === 'selected' }]}
								onclick={() =>
									(store.activityFilter = store.activityFilter === 'selected' ? 'all' : 'selected')}
							>
								{store.activityFilter === 'selected' ? snapshot.selected.name : 'All'}
							</button>
						{/if}
						<span class="hq-sub">{snapshot.agents.length} at HQ</span>
					</div>
				</div>

				{#if snapshot.activity.length === 0}
					<p class="hq-empty">
						Run any chat or agent task — your pixel crew will rush to their desks, use tools, send
						subagent couriers, and throw confetti when work ships. Click the coffee bar, bell,
						whiteboard, or office cat to interact!
					</p>
				{:else}
					<ul class="hq-feed-list">
						{#each snapshot.activity as item (item.id)}
							<li>
								<button
									type="button"
									class={['hq-feed-row', item.tone]}
									onclick={() => store.focusAgent(item.agentId)}
								>
									<span class="hq-feed-time">{formatTime(item.at)}</span>
									<span class="hq-feed-agent">{item.agentName}</span>
									<span class="hq-feed-text">{item.summary}</span>
									{#if item.simulated}
										<span class="hq-sim-tag">sim</span>
									{/if}
								</button>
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
		flex: 1;
		min-width: 0;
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
		color: #b45309;
		border-color: rgba(245, 159, 0, 0.35);
	}

	:global(html[data-theme='dark']) .hq-pill.warn {
		color: #ffd43b;
	}

	.hq-pill.ok {
		background: rgba(47, 158, 68, 0.15);
		color: #23703c;
		border-color: rgba(47, 158, 68, 0.3);
	}

	:global(html[data-theme='dark']) .hq-pill.ok {
		color: #69db7c;
	}

	.hq-pill.err {
		background: rgba(224, 49, 49, 0.14);
		color: var(--danger);
		border-color: rgba(224, 49, 49, 0.3);
	}

	.hq-stat {
		font-size: 11px;
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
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

	@media (hover: hover) {
		.hq-btn:hover:not(:disabled) {
			background: var(--bg-hover);
		}
		.hq-chip:hover:not(:disabled) {
			background: var(--bg-hover);
		}
		.hq-feed-row:hover {
			background: var(--bg-hover);
		}
	}

	.hq-btn:disabled,
	.hq-chip:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.hq-btn:focus-visible,
	.hq-chip:focus-visible,
	.hq-agent-chip:focus-visible,
	.hq-color:focus-visible,
	.hq-feed-row:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 1px;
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

	.hq-banner.err {
		border-color: rgba(224, 49, 49, 0.35);
		color: var(--danger);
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
	}

	.hq-canvas-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
		padding: 6px 8px;
		border-top: 1px solid var(--rule);
		flex-wrap: wrap;
	}

	.hq-themes,
	.hq-foot-tools,
	.hq-sim,
	.hq-roster,
	.hq-pills,
	.hq-swatches,
	.hq-quick-actions {
		display: flex;
		align-items: center;
		gap: 5px;
		flex-wrap: wrap;
	}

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

	.hq-bubble-quote {
		color: var(--accent-ink);
		font-weight: 500;
	}

	.hq-code {
		font-family: var(--font-mono, monospace);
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
		font-variant-numeric: tabular-nums;
	}

	.hq-customize {
		display: flex;
		flex-direction: column;
		gap: 7px;
		padding-top: 6px;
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
		width: 20px;
		height: 20px;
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
		width: 100%;
		text-align: left;
		display: flex;
		align-items: baseline;
		gap: 6px;
		padding: 5px 7px;
		border-radius: 6px;
		border: 0;
		background: var(--bg-primary);
		color: inherit;
		font: inherit;
		font-size: 11.5px;
		border-left: 2px solid var(--rule);
		cursor: pointer;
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
		font-family: var(--font-mono, monospace);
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
		flex: 1;
		word-break: break-word;
	}

	.hq-sim-tag {
		font-size: 9.5px;
		text-transform: uppercase;
		padding: 0 4px;
		border-radius: 4px;
		background: var(--bg-secondary);
		color: var(--text-muted);
		flex-shrink: 0;
	}

	:global(html[data-touch]) .hq-btn {
		min-height: 36px;
	}

	:global(html[data-touch]) .hq-chip,
	:global(html[data-touch]) .hq-agent-chip {
		min-height: 32px;
	}

	:global(html[data-touch]) .hq-color {
		width: 28px;
		height: 28px;
	}
</style>
