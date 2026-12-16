<script lang="ts">
	import type { ExtensionHost } from './host';
	import {
		CAMP_UPGRADES,
		CANVAS_H,
		CANVAS_W,
		ORE_COST_SPARKS,
		SPRINT_PRESETS,
		levelFromXp
	} from './game/engine';
	import { RENDER_SCALE, hitTestForgeScene, renderForgeScene } from './game/renderer';
	import type { FocusForgeStore } from './store.svelte';

	interface Props {
		host: ExtensionHost;
		store: FocusForgeStore;
		mode: 'full' | 'side';
	}

	let { host, store, mode }: Props = $props();

	let rootEl: HTMLDivElement | undefined = $state();
	let canvasEl: HTMLCanvasElement | undefined = $state();
	let strikeBtn: HTMLButtonElement | undefined = $state();
	let wide = $state(false);
	let hoverCursor = $state<'default' | 'pointer'>('default');
	let newQuestText = $state('');

	const snap = $derived.by(() => {
		void store.version;
		const e = store.engine;
		const lvl = levelFromXp(e.save.xp);
		const zoneW = e.anvil.zoneEnd - e.anvil.zoneStart;
		const perfectW = zoneW * 0.48;
		const perfectStart = (e.anvil.zoneStart + e.anvil.zoneEnd) / 2 - perfectW / 2;
		return {
			lvl,
			stats: e.combatStats(),
			save: {
				...e.save,
				upgrades: [...e.save.upgrades],
				relics: [...e.save.relics],
				customQuests: [...e.save.customQuests]
			},
			boss: { ...e.boss },
			sprint: { ...e.sprint },
			anvil: {
				...e.anvil,
				strikeResults: [...e.anvil.strikeResults],
				perfectStart,
				perfectW
			},
			banner: e.lastBanner
		};
	});

	$effect(() => {
		const el = rootEl;
		if (!el) return;
		const update = () => {
			wide = el.clientWidth >= 680;
		};
		update();
		if (typeof ResizeObserver === 'undefined') return;
		const ro = new ResizeObserver(update);
		ro.observe(el);
		return () => ro.disconnect();
	});

	// Visibility-aware animation loop; wall-clock sprint heartbeat runs in store independently.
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

		const paintNow = () => {
			renderForgeScene(ctx, store.engine);
		};

		const loop = (now: number) => {
			if (!alive || !visible || document.hidden) {
				raf = 0;
				return;
			}
			const reduced = isReducedMotion();
			// Keep 60fps during Anvil mini-game even under reduced motion so timing stays fair.
			if (!reduced || store.engine.anvil.active || now - lastDrawAt >= 100) {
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
				store.syncWallClock();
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

	const anvilActive = $derived(snap.anvil.active);

	// Global Space shortcut while Anvil is active (and this instance is visible), plus auto-focus.
	$effect(() => {
		if (!anvilActive) return;
		if (rootEl && rootEl.offsetParent !== null) {
			strikeBtn?.focus();
		}
		const onKey = (e: KeyboardEvent) => {
			if (e.code !== 'Space' || e.repeat) return;
			if (!rootEl || rootEl.offsetParent === null) return;
			const target = e.target as HTMLElement | null;
			const tag = target?.tagName;
			if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
				return;
			}
			e.preventDefault();
			store.strikeAnvil();
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});

	$effect(() => {
		return host.ui.onBack(() => {
			if (!rootEl || rootEl.offsetParent === null) return false;
			if (store.activeTab !== 'quests') {
				store.activeTab = 'quests';
				return true;
			}
			return false;
		});
	});

	function formatClock(sec: number): string {
		const m = Math.floor(sec / 60);
		const s = sec % 60;
		return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
	}

	function submitQuest(e: SubmitEvent): void {
		e.preventDefault();
		if (!newQuestText.trim()) return;
		store.addQuest(newQuestText);
		newQuestText = '';
	}

	function onCanvasClick(e: MouseEvent): void {
		const canvas = canvasEl;
		if (!canvas) return;
		const rect = canvas.getBoundingClientRect();
		const hit = hitTestForgeScene(
			store.engine,
			e.clientX - rect.left,
			e.clientY - rect.top,
			rect.width,
			rect.height
		);
		if (hit === 'anvil') store.activeTab = 'anvil';
		else if (hit === 'cat') store.petCat();
		else if (hit === 'campfire') store.stokeCampfire();
	}

	function onCanvasMove(e: PointerEvent): void {
		const canvas = canvasEl;
		if (!canvas || e.pointerType === 'touch') return;
		const rect = canvas.getBoundingClientRect();
		const hit = hitTestForgeScene(
			store.engine,
			e.clientX - rect.left,
			e.clientY - rect.top,
			rect.width,
			rect.height
		);
		hoverCursor = hit ? 'pointer' : 'default';
	}
</script>

<div
	class={['ff', { wide }]}
	bind:this={rootEl}
	data-ff-mode={mode}
	role="region"
	aria-label="Focus Forge game"
>
	<header class="ff-hud">
		<div class="ff-level">
			<span class="ff-lv-badge">LV {snap.lvl.level}</span>
			<div class="ff-xp-track" title={`${snap.lvl.into} / ${snap.lvl.needed} XP`}>
				<div
					class="ff-xp-fill"
					style:width={`${Math.min(100, Math.round((snap.lvl.into / snap.lvl.needed) * 100))}%`}
				></div>
			</div>
		</div>
		<div class="ff-resources">
			<span class="ff-res sparks" title="Sparks earned from focus & quests"
				>✦ {snap.save.sparks}</span
			>
			<span class="ff-res ore" title="Ore for tempering relics at the Anvil">◆ {snap.save.ore}</span
			>
			<span class="ff-res streak" title="Daily focus streak">{snap.save.streakDays}d</span>
			<button
				type="button"
				class={['ff-chip', { active: store.sfxEnabled }]}
				aria-pressed={store.sfxEnabled}
				title="Toggle retro sound effects"
				onclick={() => store.toggleSfx()}
			>
				SFX {store.sfxEnabled ? 'On' : 'Off'}
			</button>
			{#if mode === 'full' && host.ui.openSidePanel}
				<button
					type="button"
					class="ff-chip"
					title="Dock Focus Forge in side tab"
					onclick={() => host.ui.openSidePanel?.('forge')}
				>
					Side tab
				</button>
			{/if}
		</div>
	</header>

	{#if store.locked}
		<div class="ff-banner">
			<span>FocusForge chronicle is locked.</span>
			<button type="button" class="ff-btn primary" onclick={() => void store.unlock()}
				>Unlock</button
			>
		</div>
	{/if}

	{#if store.error}
		<div class="ff-banner err" role="alert">
			<span>Could not save chronicle: {store.error}</span>
			<button type="button" class="ff-chip" onclick={() => store.clearError()}>Dismiss</button>
		</div>
	{/if}

	<div class="ff-layout">
		<section class="ff-stage">
			<div class="ff-canvas-wrap">
				<canvas
					bind:this={canvasEl}
					class="ff-canvas"
					style:cursor={hoverCursor}
					width={CANVAS_W * RENDER_SCALE}
					height={CANVAS_H * RENDER_SCALE}
					aria-label="Focus Forge pixel camp and boss battle"
					onclick={onCanvasClick}
					onpointermove={onCanvasMove}
					onpointerleave={() => (hoverCursor = 'default')}
				></canvas>
				<div class="ff-sprint-bar">
					{#if !snap.sprint.active}
						<div class="ff-presets">
							{#each SPRINT_PRESETS as p (p.sec)}
								<button
									type="button"
									class={['ff-chip', { active: store.selectedPresetSec === p.sec }]}
									onclick={() => store.selectPreset(p.sec, p.label)}
								>
									{p.minutes}m
								</button>
							{/each}
							{#if store.offerBreak}
								<button type="button" class="ff-chip break" onclick={() => store.startBreak()}>
									5m Break
								</button>
							{/if}
						</div>
						<button type="button" class="ff-btn primary" onclick={() => store.startSprint()}>
							Start Raid
						</button>
					{:else}
						<div class="ff-timer-row">
							<span class="ff-clock">{formatClock(snap.sprint.remainingSec)}</span>
							<span class="ff-sub">
								{snap.sprint.paused ? 'Paused' : snap.sprint.label}
								{#if !snap.sprint.isBreak && snap.sprint.combo > 0}
									· {snap.sprint.combo}x combo
								{/if}
							</span>
						</div>
						<div class="ff-timer-actions">
							<button type="button" class="ff-chip" onclick={() => store.togglePause()}>
								{snap.sprint.paused ? 'Resume' : 'Pause'}
							</button>
							<button type="button" class="ff-btn primary" onclick={() => store.finishSprintNow()}>
								{snap.sprint.isBreak ? 'End Break' : 'Complete'}
							</button>
							<button type="button" class="ff-chip" onclick={() => store.stopSprint()}>
								Stop
							</button>
						</div>
					{/if}
				</div>
			</div>

			{#if snap.banner}
				<div class="ff-toast" role="status">{snap.banner}</div>
			{/if}

			<div class="ff-stats-row">
				<span>Bosses: <strong>{snap.save.bossesDefeated}</strong></span>
				<span>Sprints: <strong>{snap.save.sprintsCompleted}</strong></span>
				<span>Quests: <strong>{snap.save.tasksCompleted}</strong></span>
				<span>
					Relics: <strong>{snap.stats.uniqueRelics}/{snap.stats.totalTemplates}</strong>
				</span>
			</div>

			<div class="ff-combat-row" aria-label="Hero combat stats">
				<span title="Damage dealt every 3s during Focus Raids"
					>DPS <strong>{snap.stats.dps}</strong></span
				>
				<span title="Boss damage dealt when checking off a task"
					>Crit <strong>{snap.stats.crit}</strong></span
				>
				{#if snap.stats.xpPct > 0}
					<span>XP <strong>+{snap.stats.xpPct}%</strong></span>
				{/if}
				{#if snap.stats.sparksPct > 0}
					<span>Sparks <strong>+{snap.stats.sparksPct}%</strong></span>
				{/if}
			</div>
		</section>

		<section class="ff-panels">
			<div class="ff-tabs" role="tablist">
				<button
					type="button"
					role="tab"
					aria-selected={store.activeTab === 'quests'}
					class={['ff-tab', { active: store.activeTab === 'quests' }]}
					onclick={() => (store.activeTab = 'quests')}
				>
					Quests
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={store.activeTab === 'anvil'}
					class={['ff-tab', { active: store.activeTab === 'anvil' }]}
					onclick={() => (store.activeTab = 'anvil')}
				>
					Anvil {#if snap.save.ore > 0}<span class="ff-pill">{snap.save.ore}</span>{/if}
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={store.activeTab === 'camp'}
					class={['ff-tab', { active: store.activeTab === 'camp' }]}
					onclick={() => (store.activeTab = 'camp')}
				>
					Camp ({snap.save.upgrades.length}/{CAMP_UPGRADES.length})
				</button>
			</div>

			{#if store.activeTab === 'quests'}
				<div class="ff-card">
					<form class="ff-add-row" onsubmit={submitQuest}>
						<input
							type="text"
							maxlength="90"
							bind:value={newQuestText}
							placeholder="Add a micro-quest to crit the boss…"
						/>
						<button type="submit" class="ff-btn primary">Add</button>
					</form>

					{#if store.noteQuests.length > 0}
						{@const visibleNotes = store.showAllNoteQuests
							? store.noteQuests
							: store.noteQuests.slice(0, 10)}
						<div class="ff-sec-head">
							<span>From your notes (- [ ])</span>
							<span class="ff-sub">{store.noteQuests.filter((q) => !q.done).length} open</span>
						</div>
						<ul class="ff-list">
							{#each visibleNotes as nq (nq.key)}
								<li class={['ff-quest', { done: nq.done }]}>
									<label class="ff-check">
										<input
											type="checkbox"
											checked={nq.done}
											onchange={() => void store.toggleNoteQuest(nq)}
										/>
										<span class="ff-q-text">{nq.text}</span>
									</label>
									<span class="ff-note-tag" title={nq.noteId}>{nq.noteTitle}</span>
								</li>
							{/each}
						</ul>
						{#if store.noteQuests.length > 10}
							<button
								type="button"
								class="ff-chip ff-more-btn"
								onclick={() => (store.showAllNoteQuests = !store.showAllNoteQuests)}
							>
								{store.showAllNoteQuests
									? 'Show fewer'
									: `Show all ${store.noteQuests.length} note tasks`}
							</button>
						{/if}
					{/if}

					<div class="ff-sec-head">
						<span>Forge Quests</span>
						<span class="ff-sub">Check off to Crit!</span>
					</div>
					{#if snap.save.customQuests.length === 0}
						<p class="ff-empty">
							Add a quick task above or write <code>- [ ]</code> items in any note.
						</p>
					{:else}
						<ul class="ff-list">
							{#each snap.save.customQuests as q (q.id)}
								<li class={['ff-quest', { done: q.done }]}>
									<label class="ff-check">
										<input
											type="checkbox"
											checked={q.done}
											onchange={() => store.toggleQuest(q.id)}
										/>
										<span class="ff-q-text">{q.text}</span>
									</label>
									<button
										type="button"
										class="ff-x"
										aria-label={`Delete ${q.text}`}
										onclick={() => store.removeQuest(q.id)}
									>
										×
									</button>
								</li>
							{/each}
						</ul>
					{/if}
				</div>
			{:else if store.activeTab === 'anvil'}
				<div class="ff-card">
					<div class="ff-sec-head">
						<span>Anvil Tempering</span>
						<span class="ff-sub">Ore: {snap.save.ore}</span>
					</div>
					<p class="ff-empty">
						Strike inside the glowing gold core 3 times to forge or upgrade a relic! Higher rarity
						relics scale their passive perks up to 2×.
					</p>

					{#if snap.anvil.active}
						<div class="ff-anvil-stage">
							<button
								type="button"
								class="ff-track"
								aria-label="Anvil timing bar — click or press Space to strike"
								onclick={() => store.strikeAnvil()}
							>
								<span
									class="ff-zone"
									style:left={`${snap.anvil.zoneStart * 100}%`}
									style:width={`${(snap.anvil.zoneEnd - snap.anvil.zoneStart) * 100}%`}
								></span>
								<span
									class="ff-zone-perfect"
									style:left={`${snap.anvil.perfectStart * 100}%`}
									style:width={`${snap.anvil.perfectW * 100}%`}
								></span>
								<span class="ff-cursor" style:left={`${store.anvilCursor * 100}%`}></span>
							</button>
							<div class="ff-anvil-meta">
								<span class="ff-sub">Heat: <strong>{snap.anvil.score}</strong> / 300</span>
								<span class="ff-sub">150 Rare · 220 Epic · 285 Legendary</span>
							</div>
							<div class="ff-anvil-controls">
								<div class="ff-strikes">
									{#each Array.from({ length: snap.anvil.maxStrikes }, (_, i) => i) as idx (idx)}
										{@const res = snap.anvil.strikeResults[idx]}
										<span class={['ff-pip', res ?? 'pending']} title={res ?? 'Pending strike'}>
											{res === 'perfect' ? '★' : res === 'good' ? '●' : res === 'miss' ? '×' : '○'}
										</span>
									{/each}
								</div>
								<button
									bind:this={strikeBtn}
									type="button"
									class="ff-btn primary strike"
									onclick={() => store.strikeAnvil()}
								>
									STRIKE! ({snap.anvil.strikesLeft} left)
								</button>
							</div>
						</div>
					{:else}
						<div class="ff-anvil-idle">
							<button
								type="button"
								class="ff-btn primary"
								disabled={snap.save.ore < 1}
								onclick={() => store.startAnvil()}
							>
								Heat Ore (1 ◆)
							</button>
							<button
								type="button"
								class="ff-btn"
								disabled={snap.save.sparks < ORE_COST_SPARKS}
								onclick={() => store.buyOre()}
							>
								Smelt Ore ({ORE_COST_SPARKS} ✦)
							</button>
						</div>
					{/if}

					{#if snap.anvil.lastResult}
						{@const r = snap.anvil.lastResult}
						<div class={['ff-forged', r.rarity]}>
							<span class={['ff-rarity', r.rarity]}>
								{snap.anvil.lastUpgraded ? `Upgraded · ${r.rarity}` : r.rarity}
							</span>
							<strong>{r.name}</strong>
							<span class="ff-sub">{r.perk}</span>
						</div>
					{/if}

					{#if snap.save.relics.length > 0}
						<div class="ff-sec-head">
							<span>Relic Codex</span>
							<span class="ff-sub">
								{snap.stats.uniqueRelics}/{snap.stats.totalTemplates} unique
							</span>
						</div>
						<ul class="ff-relics">
							{#each snap.save.relics.slice(0, 12) as r (r.id)}
								<li class={['ff-relic', r.rarity]}>
									<span class={['ff-rarity', r.rarity]}>{r.rarity}</span>
									<span class="ff-relic-name">{r.name}</span>
									<span class="ff-sub">{r.perk}</span>
								</li>
							{/each}
						</ul>
					{/if}
				</div>
			{:else}
				<div class="ff-card">
					<div class="ff-sec-head">
						<span>Camp Upgrades</span>
						<span class="ff-sub">Visible in your pixel camp</span>
					</div>
					<ul class="ff-upgrades">
						{#each CAMP_UPGRADES as u (u.id)}
							{@const owned = snap.save.upgrades.includes(u.id)}
							<li class={['ff-up-row', { owned }]}>
								<div class="ff-up-info">
									<strong>{u.name}</strong>
									<span class="ff-sub">{u.perk}</span>
								</div>
								{#if owned}
									<span class="ff-owned">Built</span>
								{:else}
									<button
										type="button"
										class="ff-btn primary"
										disabled={snap.save.sparks < u.cost}
										onclick={() => store.buyUpgrade(u.id)}
									>
										{u.cost} ✦
									</button>
								{/if}
							</li>
						{/each}
					</ul>
				</div>
			{/if}
		</section>
	</div>
</div>

<style>
	.ff {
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

	.ff-hud {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		flex-wrap: wrap;
	}

	.ff-level {
		display: flex;
		align-items: center;
		gap: 7px;
	}

	.ff-lv-badge {
		font-family: var(--font-mono, monospace);
		font-weight: 700;
		font-size: 11px;
		padding: 2px 7px;
		border-radius: 6px;
		background: var(--accent);
		color: var(--on-accent);
	}

	.ff-xp-track {
		width: 68px;
		height: 6px;
		border-radius: 999px;
		background: var(--bg-secondary);
		border: 1px solid var(--rule);
		overflow: hidden;
	}

	.ff-xp-fill {
		height: 100%;
		background: var(--accent);
	}

	.ff-resources {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
	}

	.ff-res {
		font-family: var(--font-mono, monospace);
		font-size: 11.5px;
		font-weight: 700;
		padding: 2px 7px;
		border-radius: 999px;
		background: var(--bg-secondary);
		border: 1px solid var(--rule);
		font-variant-numeric: tabular-nums;
	}

	.ff-res.sparks {
		color: #b45309;
	}

	:global(html[data-theme='dark']) .ff-res.sparks {
		color: #ffd43b;
	}

	.ff-res.ore {
		color: #2b4acb;
	}

	:global(html[data-theme='dark']) .ff-res.ore {
		color: #74c0fc;
	}

	.ff-layout {
		display: grid;
		grid-template-columns: 1fr;
		gap: 10px;
		align-items: start;
	}

	.ff.wide .ff-layout {
		grid-template-columns: minmax(0, 1.25fr) minmax(260px, 1fr);
		gap: 14px;
		max-width: 1080px;
		width: 100%;
		margin: 0 auto;
	}

	.ff-stage,
	.ff-panels {
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
	}

	.ff-canvas-wrap {
		border-radius: 10px;
		border: 1px solid var(--rule);
		background: var(--bg-secondary);
		overflow: hidden;
	}

	.ff-canvas {
		display: block;
		width: 100%;
		height: auto;
		aspect-ratio: 280 / 150;
		image-rendering: pixelated;
		image-rendering: crisp-edges;
	}

	.ff-sprint-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 7px 9px;
		border-top: 1px solid var(--rule);
		flex-wrap: wrap;
	}

	.ff-presets,
	.ff-timer-row,
	.ff-timer-actions {
		display: flex;
		align-items: center;
		gap: 5px;
		flex-wrap: wrap;
	}

	.ff-clock {
		font-family: var(--font-mono, monospace);
		font-size: 16px;
		font-weight: 700;
		color: var(--text-strong);
		font-variant-numeric: tabular-nums;
	}

	.ff-toast {
		padding: 6px 9px;
		border-radius: 8px;
		background: var(--accent-soft);
		color: var(--accent-ink);
		font-size: 12px;
		font-weight: 500;
	}

	.ff-stats-row,
	.ff-combat-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
		padding: 6px 10px;
		border-radius: 8px;
		background: var(--bg-secondary);
		border: 1px solid var(--rule);
		font-size: 11.5px;
		color: var(--text-muted);
		flex-wrap: wrap;
		font-variant-numeric: tabular-nums;
	}

	.ff-combat-row {
		justify-content: flex-start;
		gap: 12px;
		font-size: 11px;
		padding: 4px 10px;
	}

	.ff-stats-row strong,
	.ff-combat-row strong {
		color: var(--text-strong);
	}

	.ff-tabs {
		display: flex;
		gap: 4px;
		padding: 3px;
		border-radius: 8px;
		background: var(--bg-secondary);
		border: 1px solid var(--rule);
	}

	.ff-tab {
		flex: 1;
		height: 28px;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: var(--text-muted);
		font-size: 12px;
		font-weight: 600;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
	}

	.ff-tab.active {
		background: var(--bg-primary);
		color: var(--text-strong);
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
	}

	.ff-pill {
		font-size: 10px;
		padding: 0 5px;
		border-radius: 999px;
		background: var(--accent);
		color: var(--on-accent);
	}

	.ff-card {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 10px 11px;
		border-radius: 10px;
		border: 1px solid var(--rule);
		background: var(--bg-secondary);
	}

	.ff-sec-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		font-weight: 600;
		color: var(--text-strong);
		font-size: 12px;
	}

	.ff-sub {
		font-size: 11px;
		color: var(--text-muted);
		font-weight: 400;
	}

	.ff-btn {
		height: 28px;
		padding: 0 10px;
		border-radius: var(--btn-radius, 7px);
		border: 1px solid var(--rule);
		background: var(--bg-primary);
		color: var(--text-main);
		font-size: 12px;
		font-weight: 600;
		cursor: pointer;
	}

	@media (hover: hover) {
		.ff-btn:hover:not(:disabled),
		.ff-chip:hover:not(:disabled) {
			background: var(--bg-hover);
		}
		.ff-btn.primary:hover:not(:disabled) {
			filter: brightness(0.95);
		}
	}

	.ff-btn:focus-visible,
	.ff-chip:focus-visible,
	.ff-tab:focus-visible,
	.ff-track:focus-visible,
	.ff-x:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 1px;
	}

	.ff-btn.primary {
		background: var(--accent);
		color: var(--on-accent);
		border-color: transparent;
	}

	.ff-btn:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.ff-btn.strike {
		height: 34px;
		padding: 0 16px;
		font-size: 13px;
	}

	.ff-chip {
		height: 24px;
		padding: 0 8px;
		border-radius: 999px;
		border: 1px solid var(--rule);
		background: var(--bg-primary);
		color: var(--text-main);
		font-size: 11px;
		cursor: pointer;
	}

	.ff-chip.active {
		background: var(--accent-soft);
		color: var(--accent-ink);
		border-color: var(--accent);
		font-weight: 600;
	}

	.ff-chip.break {
		border-color: rgba(47, 158, 68, 0.45);
		color: #23703c;
	}

	:global(html[data-theme='dark']) .ff-chip.break {
		color: #69db7c;
	}

	.ff-more-btn {
		align-self: flex-start;
	}

	.ff-banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 8px 10px;
		border-radius: 8px;
		border: 1px solid var(--rule);
		background: var(--bg-secondary);
	}

	.ff-banner.err {
		border-color: rgba(224, 49, 49, 0.35);
		color: var(--danger);
	}

	.ff-add-row {
		display: flex;
		gap: 6px;
	}

	.ff-add-row input {
		flex: 1;
		min-width: 0;
		height: 28px;
		padding: 0 8px;
		border-radius: 6px;
		border: 1px solid var(--rule);
		background: var(--bg-primary);
		color: var(--text-main);
		font-size: 12px;
	}

	.ff-list,
	.ff-relics,
	.ff-upgrades {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 5px;
	}

	.ff-quest {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
		padding: 5px 7px;
		border-radius: 7px;
		background: var(--bg-primary);
	}

	.ff-quest.done .ff-q-text {
		text-decoration: line-through;
		color: var(--text-muted);
	}

	.ff-check {
		display: flex;
		align-items: center;
		gap: 7px;
		min-width: 0;
		flex: 1;
		cursor: pointer;
	}

	.ff-q-text {
		word-break: break-word;
	}

	.ff-note-tag {
		font-size: 10.5px;
		padding: 1px 6px;
		border-radius: 4px;
		background: var(--bg-secondary);
		color: var(--text-muted);
		max-width: 96px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		flex-shrink: 0;
	}

	.ff-x {
		border: 0;
		background: transparent;
		color: var(--text-muted);
		font-size: 15px;
		cursor: pointer;
		padding: 0 4px;
	}

	.ff-empty {
		margin: 0;
		color: var(--text-muted);
		font-size: 12px;
		line-height: 1.45;
	}

	.ff-anvil-stage {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 10px;
		border-radius: 8px;
		background: var(--bg-primary);
		border: 1px solid var(--rule);
	}

	.ff-track {
		position: relative;
		display: block;
		width: 100%;
		height: 26px;
		padding: 0;
		border: 1px solid #3c4257;
		border-radius: 6px;
		background: #1d212e;
		overflow: hidden;
		cursor: pointer;
	}

	.ff-zone {
		position: absolute;
		top: 0;
		bottom: 0;
		background: rgba(245, 159, 0, 0.55);
	}

	.ff-zone-perfect {
		position: absolute;
		top: 0;
		bottom: 0;
		background: linear-gradient(90deg, #fcc419, #fff3bf, #fcc419);
		box-shadow: 0 0 8px rgba(255, 212, 59, 0.65);
	}

	.ff-cursor {
		position: absolute;
		top: 1px;
		bottom: 1px;
		width: 5px;
		margin-left: -2.5px;
		border-radius: 2px;
		background: #ffffff;
		box-shadow: 0 0 6px #ffffff;
	}

	.ff-anvil-meta {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
		flex-wrap: wrap;
	}

	.ff-anvil-controls,
	.ff-anvil-idle {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		flex-wrap: wrap;
	}

	.ff-strikes {
		display: flex;
		gap: 6px;
	}

	.ff-pip {
		font-size: 14px;
		color: var(--text-muted);
	}

	.ff-pip.perfect {
		color: #f59f00;
	}

	.ff-pip.good {
		color: #40c057;
	}

	.ff-forged,
	.ff-relic {
		display: flex;
		align-items: center;
		gap: 7px;
		padding: 6px 8px;
		border-radius: 7px;
		background: var(--bg-primary);
		border-left: 3px solid var(--rule);
		flex-wrap: wrap;
	}

	.ff-forged.rare,
	.ff-relic.rare {
		border-left-color: #339af0;
	}

	.ff-forged.epic,
	.ff-relic.epic {
		border-left-color: #ae3ec9;
	}

	.ff-forged.legendary,
	.ff-relic.legendary {
		border-left-color: #f59f00;
	}

	.ff-rarity {
		font-size: 10px;
		font-weight: 700;
		text-transform: uppercase;
		color: var(--text-muted);
	}

	.ff-rarity.rare {
		color: #1971c2;
	}

	:global(html[data-theme='dark']) .ff-rarity.rare {
		color: #74c0fc;
	}

	.ff-rarity.epic {
		color: #9c36b5;
	}

	:global(html[data-theme='dark']) .ff-rarity.epic {
		color: #da77f2;
	}

	.ff-rarity.legendary {
		color: #b45309;
	}

	:global(html[data-theme='dark']) .ff-rarity.legendary {
		color: #ffd43b;
	}

	.ff-relic-name {
		font-weight: 600;
		color: var(--text-strong);
	}

	.ff-up-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 7px 9px;
		border-radius: 8px;
		background: var(--bg-primary);
	}

	.ff-up-row.owned {
		opacity: 0.85;
	}

	.ff-up-info {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.ff-owned {
		font-size: 11px;
		font-weight: 600;
		color: #23703c;
	}

	:global(html[data-theme='dark']) .ff-owned {
		color: #69db7c;
	}

	:global(html[data-touch]) .ff-btn {
		min-height: 36px;
	}

	:global(html[data-touch]) .ff-btn.strike {
		min-height: 44px;
	}

	:global(html[data-touch]) .ff-chip,
	:global(html[data-touch]) .ff-tab {
		min-height: 34px;
	}

	:global(html[data-touch]) .ff-x {
		min-width: 34px;
		min-height: 34px;
	}
</style>
