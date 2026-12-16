<script lang="ts">
	import BookOpen from '@lucide/svelte/icons/book-open';
	import Cat from '@lucide/svelte/icons/cat';
	import Check from '@lucide/svelte/icons/check';
	import CircleQuestionMark from '@lucide/svelte/icons/circle-question-mark';
	import Coffee from '@lucide/svelte/icons/coffee';
	import Flame from '@lucide/svelte/icons/flame';
	import Flower from '@lucide/svelte/icons/flower';
	import Gem from '@lucide/svelte/icons/gem';
	import Hammer from '@lucide/svelte/icons/hammer';
	import ListChecks from '@lucide/svelte/icons/list-checks';
	import PanelRight from '@lucide/svelte/icons/panel-right';
	import Pause from '@lucide/svelte/icons/pause';
	import Play from '@lucide/svelte/icons/play';
	import Plus from '@lucide/svelte/icons/plus';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import Square from '@lucide/svelte/icons/square';
	import Star from '@lucide/svelte/icons/star';
	import Telescope from '@lucide/svelte/icons/telescope';
	import Tent from '@lucide/svelte/icons/tent';
	import Volume2 from '@lucide/svelte/icons/volume-2';
	import VolumeX from '@lucide/svelte/icons/volume-x';
	import X from '@lucide/svelte/icons/x';
	import type { ExtensionHost } from './host';
	import {
		CAMP_UPGRADES,
		CANVAS_H,
		CANVAS_W,
		ORE_COST_SPARKS,
		SPRINT_PRESETS,
		levelFromXp,
		rarityForAnvilScore
	} from './game/engine';
	import {
		RENDER_SCALE,
		hitTestForgeScene,
		renderForgeScene,
		type ForgeSceneHit
	} from './game/renderer';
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
	let hoverProp = $state<ForgeSceneHit>(null);
	let newQuestText = $state('');

	const snap = $derived.by(() => {
		void store.version;
		const e = store.engine;
		const lvl = levelFromXp(e.save.xp);
		const zoneW = e.anvil.zoneEnd - e.anvil.zoneStart;
		const perfectW = zoneW * 0.48;
		const perfectStart = (e.anvil.zoneStart + e.anvil.zoneEnd) / 2 - perfectW / 2;
		const anvilProjectedScore = e.anvil.score + (e.hasUpgrade('telescope') ? 25 : 0);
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
				perfectW,
				tier: rarityForAnvilScore(anvilProjectedScore)
			},
			banner: e.lastBanner
		};
	});

	const openNoteCount = $derived(store.noteQuests.filter((q) => !q.done).length);
	const openCustomCount = $derived(snap.save.customQuests.filter((q) => !q.done).length);
	const totalOpenTasks = $derived(openNoteCount + openCustomCount);
	const bossHpPct = $derived(
		snap.boss.maxHp > 0 ? Math.max(0, Math.min(100, (snap.boss.hp / snap.boss.maxHp) * 100)) : 0
	);
	const xpPct = $derived(
		snap.lvl.needed > 0 ? Math.min(100, Math.round((snap.lvl.into / snap.lvl.needed) * 100)) : 0
	);
	const hoverHint = $derived(
		hoverProp === 'campfire'
			? 'Click campfire to stoke'
			: hoverProp === 'cat'
				? 'Click cat to pet'
				: hoverProp === 'anvil'
					? 'Click anvil to open Forge'
					: ''
	);

	$effect(() => {
		const el = rootEl;
		if (!el) return;
		const update = () => {
			wide = el.clientWidth >= 720;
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
			// Keep 60fps during Forge mini-game even under reduced motion so timing stays fair.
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

	// Global Space shortcut while Forging is active (and this instance is visible), plus auto-focus.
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
			if (store.showHelp) {
				store.showHelp = false;
				return true;
			}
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
		hoverProp = hitTestForgeScene(
			store.engine,
			e.clientX - rect.left,
			e.clientY - rect.top,
			rect.width,
			rect.height
		);
	}
</script>

<div
	class={['ff', { wide, side: mode === 'side' }]}
	bind:this={rootEl}
	data-ff-mode={mode}
	role="region"
	aria-label="Focus Forge"
>
	<div class="ff-inner">
		<header class="ff-top">
			<div class="ff-hero-meta">
				<span
					class="ff-lv"
					title={`${snap.lvl.into} / ${snap.lvl.needed} XP to Level ${snap.lvl.level + 1}`}
				>
					Lv {snap.lvl.level}
				</span>
				<div
					class="ff-xp-track"
					title={`${snap.lvl.into} / ${snap.lvl.needed} XP`}
					aria-label={`Level ${snap.lvl.level}, ${xpPct}% to next level`}
				>
					<div class="ff-xp-fill" style:width={`${xpPct}%`}></div>
				</div>
				{#if snap.save.streakDays > 0}
					<span class="ff-streak" title={`${snap.save.streakDays}-day focus streak`}>
						<Flame size={12} strokeWidth={2.2} />
						{snap.save.streakDays}d
					</span>
				{/if}
			</div>

			<div class="ff-actions">
				<span class="ff-sparks" title="Sparks — spend them in Camp or to craft Ore">
					<Sparkles size={13} strokeWidth={2.2} />
					<strong>{snap.save.sparks}</strong>
					<span class="ff-sparks-label">Sparks</span>
				</span>

				<button
					type="button"
					class={['ff-icon-btn', { active: store.sfxEnabled }]}
					aria-pressed={store.sfxEnabled}
					aria-label={store.sfxEnabled ? 'Mute sound effects' : 'Enable sound effects'}
					title={store.sfxEnabled ? 'Sound on' : 'Sound off'}
					onclick={() => store.toggleSfx()}
				>
					{#if store.sfxEnabled}
						<Volume2 size={15} strokeWidth={2} />
					{:else}
						<VolumeX size={15} strokeWidth={2} />
					{/if}
				</button>

				<button
					type="button"
					class={['ff-icon-btn', { active: store.showHelp }]}
					aria-expanded={store.showHelp}
					aria-label="How Focus Forge works"
					title="How it works"
					onclick={() => (store.showHelp = !store.showHelp)}
				>
					<CircleQuestionMark size={15} strokeWidth={2} />
				</button>

				{#if mode === 'full' && host.ui.openSidePanel}
					<button
						type="button"
						class="ff-icon-btn"
						aria-label="Open Focus Forge in side panel"
						title="Dock beside notes"
						onclick={() => host.ui.openSidePanel?.('forge')}
					>
						<PanelRight size={15} strokeWidth={2} />
					</button>
				{/if}
			</div>
		</header>

		{#if store.showHelp}
			<section class="ff-help" aria-label="How Focus Forge works">
				<div class="ff-help-head">
					<strong>How it works</strong>
					<button
						type="button"
						class="ff-icon-btn sm"
						aria-label="Close help"
						onclick={() => (store.showHelp = false)}
					>
						<X size={14} />
					</button>
				</div>
				<ol class="ff-help-steps">
					<li>
						<strong>Start Focus</strong> to run a timer. Your hero steadily battles the distraction
						monster and earns <strong>Sparks</strong> + <strong>Ore</strong>.
					</li>
					<li>
						<strong>Check off tasks</strong> from your notes (<code>- [ ]</code>) or add quick ones
						to land big hits and earn bonus Sparks.
					</li>
					<li>
						Spend Sparks in <strong>Camp</strong> to decorate your scene, or use Ore at the
						<strong>Forge</strong> to craft passive relics.
					</li>
				</ol>
			</section>
		{/if}

		{#if store.locked}
			<div class="ff-alert">
				<span>FocusForge chronicle is locked.</span>
				<button type="button" class="ff-btn primary" onclick={() => void store.unlock()}>
					Unlock
				</button>
			</div>
		{/if}

		{#if store.error}
			<div class="ff-alert err" role="alert">
				<span>Could not save progress: {store.error}</span>
				<button type="button" class="ff-btn ghost sm" onclick={() => store.clearError()}>
					Dismiss
				</button>
			</div>
		{/if}

		<div class="ff-grid">
			<section class="ff-stage-col">
				<div class="ff-stage-card">
					<div class="ff-boss-bar">
						<div class="ff-boss-title">
							<span class="ff-boss-name">{snap.boss.name}</span>
							{#if wide}
								<span class="ff-boss-sub">{snap.boss.title}</span>
							{/if}
						</div>
						<div class="ff-hp-wrap" title={`Monster HP: ${snap.boss.hp} of ${snap.boss.maxHp}`}>
							<span class="ff-hp-num">{snap.boss.hp}/{snap.boss.maxHp}</span>
							<div class="ff-hp-track">
								<div class="ff-hp-fill" style:width={`${bossHpPct}%`}></div>
							</div>
						</div>
					</div>

					<div class="ff-scene">
						<canvas
							bind:this={canvasEl}
							class="ff-canvas"
							style:cursor={hoverProp ? 'pointer' : 'default'}
							width={CANVAS_W * RENDER_SCALE}
							height={CANVAS_H * RENDER_SCALE}
							aria-label="Focus Forge pixel camp and boss battle"
							onclick={onCanvasClick}
							onpointermove={onCanvasMove}
							onpointerleave={() => (hoverProp = null)}
						></canvas>

						{#if snap.sprint.active}
							<div
								class={[
									'ff-scene-badge',
									{
										break: snap.sprint.isBreak,
										paused: snap.sprint.paused
									}
								]}
							>
								<span class="ff-dot"></span>
								{snap.sprint.isBreak ? 'Camp Break' : snap.sprint.paused ? 'Paused' : 'Focusing'}
							</div>
						{/if}

						{#if hoverHint}
							<div class="ff-scene-hint">{hoverHint}</div>
						{/if}
					</div>

					<div class="ff-focus-bar">
						{#if !snap.sprint.active}
							<div class="ff-durations" role="group" aria-label="Focus duration">
								{#each SPRINT_PRESETS as p (p.sec)}
									<button
										type="button"
										class={['ff-dur', { on: store.selectedPresetSec === p.sec }]}
										aria-pressed={store.selectedPresetSec === p.sec}
										onclick={() => store.selectPreset(p.sec, p.label)}
									>
										{p.minutes}m
									</button>
								{/each}
							</div>

							<div class="ff-focus-cta">
								{#if store.offerBreak}
									<button type="button" class="ff-btn break" onclick={() => store.startBreak()}>
										<Coffee size={14} strokeWidth={2} />
										5m Break
									</button>
								{/if}
								<button type="button" class="ff-btn primary" onclick={() => store.startSprint()}>
									<Play size={13} strokeWidth={2.4} />
									Start Focus
								</button>
							</div>
						{:else}
							<div class="ff-live-timer">
								<span class="ff-clock">{formatClock(snap.sprint.remainingSec)}</span>
								{#if wide || (!snap.sprint.isBreak && snap.sprint.combo > 0)}
									<span class="ff-live-sub">
										{#if wide}
											{snap.sprint.paused ? 'Paused' : snap.sprint.label}
										{/if}
										{#if !snap.sprint.isBreak && snap.sprint.combo > 0}
											{#if wide}·
											{/if}{snap.sprint.combo}×
										{/if}
									</span>
								{/if}
							</div>

							<div class="ff-live-controls">
								<button
									type="button"
									class={['ff-btn ghost', { sm: !wide }]}
									aria-label={snap.sprint.paused ? 'Resume timer' : 'Pause timer'}
									onclick={() => store.togglePause()}
								>
									{#if snap.sprint.paused}
										<Play size={13} strokeWidth={2.2} />
										{#if wide}Resume{/if}
									{:else}
										<Pause size={13} strokeWidth={2.2} />
										{#if wide}Pause{/if}
									{/if}
								</button>
								<button
									type="button"
									class={['ff-btn primary', { sm: !wide }]}
									onclick={() => store.finishSprintNow()}
								>
									<Check size={14} strokeWidth={2.4} />
									{snap.sprint.isBreak ? 'End Break' : 'Finish'}
								</button>
								<button
									type="button"
									class="ff-icon-btn"
									aria-label="Cancel timer"
									title="Cancel session"
									onclick={() => store.stopSprint()}
								>
									<Square size={13} strokeWidth={2.2} />
								</button>
							</div>
						{/if}
					</div>
				</div>

				<p class={['ff-status-line', { live: Boolean(snap.banner) }]} role="status">
					{snap.banner || 'Start a focus timer or check off a task to battle the monster.'}
				</p>
			</section>

			<section class="ff-panel-col">
				<div class="ff-tabs" role="tablist" aria-label="Focus Forge sections">
					<button
						type="button"
						role="tab"
						aria-selected={store.activeTab === 'quests'}
						class={['ff-tab', { on: store.activeTab === 'quests' }]}
						onclick={() => (store.activeTab = 'quests')}
					>
						<ListChecks size={14} strokeWidth={2} />
						<span>Tasks</span>
						{#if totalOpenTasks > 0}
							<span class="ff-tab-count">{totalOpenTasks}</span>
						{/if}
					</button>

					<button
						type="button"
						role="tab"
						aria-selected={store.activeTab === 'camp'}
						class={['ff-tab', { on: store.activeTab === 'camp' }]}
						onclick={() => (store.activeTab = 'camp')}
					>
						<Tent size={14} strokeWidth={2} />
						<span>Camp</span>
						<span class="ff-tab-count">{snap.save.upgrades.length}/{CAMP_UPGRADES.length}</span>
					</button>

					<button
						type="button"
						role="tab"
						aria-selected={store.activeTab === 'anvil'}
						class={['ff-tab', { on: store.activeTab === 'anvil' }]}
						onclick={() => (store.activeTab = 'anvil')}
					>
						<Hammer size={14} strokeWidth={2} />
						<span>Forge</span>
						{#if snap.save.ore > 0}
							<span class="ff-tab-badge">{snap.save.ore}</span>
						{/if}
					</button>
				</div>

				{#if store.activeTab === 'quests'}
					<div class="ff-card">
						<form class="ff-add-form" onsubmit={submitQuest}>
							<input
								type="text"
								maxlength="90"
								bind:value={newQuestText}
								placeholder="Add a quick task…"
								aria-label="Add a quick task"
							/>
							<button
								type="submit"
								class={['ff-btn icon-text', newQuestText.trim() ? 'primary' : 'ghost']}
								disabled={!newQuestText.trim()}
							>
								<Plus size={14} strokeWidth={2.4} />
								Add
							</button>
						</form>

						{#if store.noteQuests.length > 0}
							{@const visibleNotes = store.showAllNoteQuests
								? store.noteQuests
								: store.noteQuests.slice(0, 8)}
							<div class="ff-sec-head">
								<span>From your notes</span>
								<span class="ff-muted">{openNoteCount} open</span>
							</div>
							<ul class="ff-task-list">
								{#each visibleNotes as nq (nq.key)}
									<li class={['ff-quest', { done: nq.done }]}>
										<label class="ff-check-row">
											<input
												type="checkbox"
												class="ff-checkbox"
												checked={nq.done}
												onchange={() => void store.toggleNoteQuest(nq)}
											/>
											<span class="ff-q-text">{nq.text}</span>
										</label>
										<span class="ff-note-pill" title={nq.noteId}>{nq.noteTitle}</span>
									</li>
								{/each}
							</ul>
							{#if store.noteQuests.length > 8}
								<button
									type="button"
									class="ff-link-btn"
									onclick={() => (store.showAllNoteQuests = !store.showAllNoteQuests)}
								>
									{store.showAllNoteQuests
										? 'Show fewer'
										: `Show all ${store.noteQuests.length} note tasks`}
								</button>
							{/if}
						{/if}

						{#if snap.save.customQuests.length > 0}
							{#if store.noteQuests.length > 0}
								<div class="ff-sec-head">
									<span>Quick tasks</span>
									<span class="ff-muted">{openCustomCount} open</span>
								</div>
							{/if}
							<ul class="ff-task-list">
								{#each snap.save.customQuests as q (q.id)}
									<li class={['ff-quest', { done: q.done }]}>
										<label class="ff-check-row">
											<input
												type="checkbox"
												class="ff-checkbox"
												checked={q.done}
												onchange={() => store.toggleQuest(q.id)}
											/>
											<span class="ff-q-text">{q.text}</span>
										</label>
										<button
											type="button"
											class="ff-del"
											aria-label={`Delete ${q.text}`}
											onclick={() => store.removeQuest(q.id)}
										>
											<X size={13} />
										</button>
									</li>
								{/each}
							</ul>
						{/if}

						{#if store.noteQuests.length === 0 && snap.save.customQuests.length === 0}
							<p class="ff-empty">
								Add a quick task above, or write <code>- [ ]</code> items in any note. Checking one off
								deals a big hit to the monster.
							</p>
						{/if}
					</div>
				{:else if store.activeTab === 'camp'}
					<div class="ff-card">
						<div class="ff-sec-head">
							<span>Camp Upgrades</span>
							<span class="ff-muted">Appear in your scene</span>
						</div>

						<ul class="ff-upgrades">
							{#each CAMP_UPGRADES as u (u.id)}
								{@const owned = snap.save.upgrades.includes(u.id)}
								<li class={['ff-up-row', { owned }]}>
									<div class={['ff-up-ico', { owned }]}>
										{#if u.id === 'campfire'}
											<Flame size={16} strokeWidth={2} />
										{:else if u.id === 'cat'}
											<Cat size={16} strokeWidth={2} />
										{:else if u.id === 'bonsai'}
											<Flower size={16} strokeWidth={2} />
										{:else if u.id === 'espresso'}
											<Coffee size={16} strokeWidth={2} />
										{:else if u.id === 'bookshelf'}
											<BookOpen size={16} strokeWidth={2} />
										{:else}
											<Telescope size={16} strokeWidth={2} />
										{/if}
									</div>
									<div class="ff-up-info">
										<strong>{u.name}</strong>
										<span class="ff-muted">{u.perk}</span>
									</div>
									{#if owned}
										<span class="ff-built">
											<Check size={13} strokeWidth={2.5} />
											Built
										</span>
									{:else}
										<button
											type="button"
											class="ff-btn primary sm"
											disabled={snap.save.sparks < u.cost}
											onclick={() => store.buyUpgrade(u.id)}
										>
											<Sparkles size={12} strokeWidth={2.2} />
											{u.cost}
										</button>
									{/if}
								</li>
							{/each}
						</ul>

						<footer class="ff-summary" aria-label="Focus Forge summary">
							<span><strong>{snap.save.bossesDefeated}</strong> defeated</span>
							<span class="ff-sep">·</span>
							<span><strong>{snap.save.sprintsCompleted}</strong> sessions</span>
							<span class="ff-sep">·</span>
							<span><strong>{snap.save.tasksCompleted}</strong> tasks</span>
							<span class="ff-sep">·</span>
							<span
								><strong>{snap.stats.uniqueRelics}/{snap.stats.totalTemplates}</strong> relics</span
							>
						</footer>
					</div>
				{:else}
					<div class="ff-card">
						<div class="ff-sec-head">
							<span>Relic Forge</span>
							<span class="ff-ore-pill" title="Earned from focus sessions & defeated monsters">
								<Gem size={12} strokeWidth={2.2} />
								{snap.save.ore} Ore
							</span>
						</div>

						{#if snap.anvil.active}
							<div class="ff-anvil-stage">
								<p class="ff-anvil-guide">
									Hit <strong>Space</strong> or click when the marker enters the gold center.
								</p>

								<button
									type="button"
									class="ff-track"
									aria-label="Forge timing bar — click or press Space to strike"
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

								<div class="ff-anvil-controls">
									<div class="ff-anvil-left">
										<div class="ff-strikes" aria-label="Strike results">
											{#each Array.from({ length: snap.anvil.maxStrikes }, (_, i) => i) as idx (idx)}
												{@const res = snap.anvil.strikeResults[idx]}
												<span class={['ff-pip', res ?? 'pending']} title={res ?? 'Upcoming strike'}>
													{#if res === 'perfect'}
														<Star size={12} strokeWidth={2.4} />
													{:else if res === 'good'}
														<Check size={12} strokeWidth={2.6} />
													{:else if res === 'miss'}
														<X size={12} strokeWidth={2.4} />
													{:else}
														<span class="ff-pip-dot"></span>
													{/if}
												</span>
											{/each}
										</div>
										<span class={['ff-tier', snap.anvil.tier]}>{snap.anvil.tier}</span>
									</div>

									<button
										bind:this={strikeBtn}
										type="button"
										class="ff-btn primary strike"
										onclick={() => store.strikeAnvil()}
									>
										Strike ({snap.anvil.strikesLeft} left)
									</button>
								</div>
							</div>
						{:else}
							<div class="ff-forge-intro">
								{#if snap.save.ore >= 1}
									<p class="ff-empty">
										Play a quick 3-strike timing mini-game to forge a permanent passive relic.
									</p>
									<button
										type="button"
										class="ff-btn primary forge-cta"
										onclick={() => store.startAnvil()}
									>
										<Hammer size={14} strokeWidth={2.2} />
										Forge Relic (1 Ore)
									</button>
								{:else}
									<p class="ff-empty">
										No Ore yet. Finish a focus session or defeat a monster to earn 1 Ore, or craft
										one using Sparks.
									</p>
								{/if}

								<div class="ff-craft-row">
									<span class="ff-muted">Want another try?</span>
									<button
										type="button"
										class="ff-btn ghost sm"
										disabled={snap.save.sparks < ORE_COST_SPARKS}
										onclick={() => store.buyOre()}
									>
										<Gem size={12} strokeWidth={2.1} />
										Craft 1 Ore · {ORE_COST_SPARKS} Sparks
									</button>
								</div>
							</div>
						{/if}

						{#if snap.anvil.lastResult}
							{@const r = snap.anvil.lastResult}
							<div class={['ff-forged', r.rarity]}>
								<span class={['ff-rarity', r.rarity]}>
									{snap.anvil.lastUpgraded ? `Upgraded · ${r.rarity}` : r.rarity}
								</span>
								<strong>{r.name}</strong>
								<span class="ff-muted">{r.perk}</span>
							</div>
						{/if}

						{#if snap.save.relics.length > 0}
							<div class="ff-sec-head">
								<span>Your Relics</span>
								<span class="ff-muted">
									{snap.stats.uniqueRelics}/{snap.stats.totalTemplates} collected
								</span>
							</div>
							<ul class="ff-relics">
								{#each snap.save.relics.slice(0, 12) as r (r.id)}
									<li class={['ff-relic', r.rarity]}>
										<span class={['ff-rarity', r.rarity]}>{r.rarity}</span>
										<span class="ff-relic-name">{r.name}</span>
										<span class="ff-muted ff-relic-perk">{r.perk}</span>
									</li>
								{/each}
							</ul>
						{/if}
					</div>
				{/if}
			</section>
		</div>
	</div>
</div>

<style>
	.ff {
		flex: 1;
		min-width: 0;
		height: 100%;
		overflow-y: auto;
		padding: 16px 20px 28px;
		background: var(--bg-primary);
		color: var(--text-main);
		font-family: var(--font-ui, system-ui, sans-serif);
		font-size: 13px;
		box-sizing: border-box;
	}

	.ff.side {
		background: var(--bg-editor, var(--bg-secondary));
		padding: 12px 14px 20px;
	}

	.ff-inner {
		display: flex;
		flex-direction: column;
		gap: 12px;
		width: 100%;
		margin: 0 auto;
	}

	.ff.wide .ff-inner {
		max-width: 980px;
		gap: 16px;
	}

	/* --- Top header --------------------------------------------------------- */
	.ff-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}

	.ff-hero-meta {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}

	.ff-lv {
		font-size: 12px;
		font-weight: 700;
		color: var(--text-strong);
		letter-spacing: -0.01em;
		white-space: nowrap;
	}

	.ff-xp-track {
		width: 56px;
		height: 5px;
		border-radius: 999px;
		background: var(--bg-active, rgba(128, 128, 128, 0.16));
		overflow: hidden;
		flex-shrink: 0;
	}

	.ff-xp-fill {
		height: 100%;
		border-radius: 999px;
		background: var(--accent);
		transition: width var(--dur-pop, 160ms) var(--ease-out, ease);
	}

	.ff-streak {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		font-size: 11.5px;
		font-weight: 600;
		color: #c25e00;
		font-variant-numeric: tabular-nums;
	}

	:global(html[data-theme='dark']) .ff-streak {
		color: #ffa94d;
	}

	.ff-actions {
		display: flex;
		align-items: center;
		gap: 4px;
		flex-shrink: 0;
	}

	.ff-sparks {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 28px;
		padding: 0 9px;
		margin-right: 2px;
		border-radius: 999px;
		background: var(--accent-soft);
		color: var(--accent-ink);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}

	.ff-sparks strong {
		font-weight: 700;
	}

	.ff-sparks-label {
		font-weight: 500;
		opacity: 0.9;
	}

	.ff-icon-btn {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		padding: 0;
		border: 0;
		border-radius: 8px;
		background: transparent;
		color: var(--text-muted);
		cursor: pointer;
		transition:
			background-color var(--dur-fast, 120ms) var(--ease-out, ease),
			color var(--dur-fast, 120ms) var(--ease-out, ease),
			transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.ff-icon-btn.sm {
		width: 24px;
		height: 24px;
		border-radius: 6px;
	}

	.ff-icon-btn.active {
		background: var(--accent-soft);
		color: var(--accent-ink);
	}

	.ff-icon-btn:active {
		transform: scale(var(--press-icon, 0.94));
	}

	/* --- Help popover card -------------------------------------------------- */
	.ff-help {
		padding: 12px 14px;
		border-radius: 12px;
		background: var(--bg-secondary);
		box-shadow: var(--shadow-pane);
	}

	.ff.side .ff-help {
		background: var(--bg-list, var(--bg-primary));
		box-shadow: none;
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.14));
	}

	.ff-help-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: 6px;
		font-size: 12.5px;
		color: var(--text-strong);
	}

	.ff-help-steps {
		margin: 0;
		padding-left: 18px;
		display: flex;
		flex-direction: column;
		gap: 5px;
		font-size: 12px;
		line-height: 1.5;
		color: var(--text-muted);
	}

	.ff-help-steps strong {
		color: var(--text-strong);
		font-weight: 600;
	}

	.ff-help-steps code {
		font-family: var(--font-mono, monospace);
		font-size: 11px;
		padding: 1px 4px;
		border-radius: 4px;
		background: var(--code-bg, rgba(128, 128, 128, 0.12));
	}

	/* --- Alerts ------------------------------------------------------------- */
	.ff-alert {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 10px 12px;
		border-radius: 10px;
		background: var(--bg-secondary);
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.16));
		font-size: 12.5px;
	}

	.ff-alert.err {
		background: var(--danger-soft, rgba(212, 67, 58, 0.12));
		border-color: transparent;
		color: var(--danger);
	}

	/* --- Main grid ---------------------------------------------------------- */
	.ff-grid {
		display: grid;
		grid-template-columns: 1fr;
		gap: 12px;
		align-items: start;
	}

	.ff.wide .ff-grid {
		grid-template-columns: minmax(0, 1.2fr) minmax(300px, 1fr);
		gap: 18px;
	}

	.ff-stage-col,
	.ff-panel-col {
		display: flex;
		flex-direction: column;
		gap: 10px;
		min-width: 0;
	}

	/* --- Stage Card (Boss bar + Pixel diorama + Focus timer) ---------------- */
	.ff-stage-card {
		border-radius: 14px;
		background: var(--bg-secondary);
		box-shadow: var(--shadow-pane);
		overflow: hidden;
	}

	.ff.side .ff-stage-card {
		background: var(--bg-list, var(--bg-primary));
		box-shadow: none;
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.14));
	}

	.ff-boss-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 10px 13px;
	}

	.ff-boss-title {
		display: flex;
		align-items: baseline;
		gap: 7px;
		min-width: 0;
	}

	.ff-boss-name {
		font-size: 13px;
		font-weight: 650;
		color: var(--text-strong);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.ff-boss-sub {
		font-size: 11.5px;
		color: var(--text-muted);
		white-space: nowrap;
	}

	.ff-hp-wrap {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-shrink: 0;
	}

	.ff-hp-num {
		font-family: var(--font-mono, monospace);
		font-size: 11px;
		font-weight: 600;
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}

	.ff-hp-track {
		width: 76px;
		height: 7px;
		border-radius: 999px;
		background: var(--bg-active, rgba(128, 128, 128, 0.18));
		overflow: hidden;
	}

	.ff.wide .ff-hp-track {
		width: 104px;
	}

	.ff-hp-fill {
		height: 100%;
		border-radius: 999px;
		background: linear-gradient(90deg, #e04f47, #ff786b);
		transition: width var(--dur-pop, 160ms) var(--ease-out, ease);
	}

	.ff-scene {
		position: relative;
		background: #11162a;
	}

	.ff-canvas {
		display: block;
		width: 100%;
		height: auto;
		aspect-ratio: 280 / 150;
		image-rendering: pixelated;
		image-rendering: crisp-edges;
	}

	.ff-scene-badge {
		position: absolute;
		top: 10px;
		left: 10px;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 3px 9px;
		border-radius: 999px;
		background: rgba(17, 22, 42, 0.78);
		color: #fff4cc;
		font-size: 11px;
		font-weight: 600;
		pointer-events: none;
	}

	.ff-scene-badge .ff-dot {
		width: 6px;
		height: 6px;
		border-radius: 999px;
		background: #ffd43b;
	}

	.ff-scene-badge.break .ff-dot {
		background: #69db7c;
	}

	.ff-scene-badge.paused .ff-dot {
		background: #adb5bd;
	}

	.ff-scene-hint {
		position: absolute;
		bottom: 8px;
		left: 10px;
		padding: 3px 8px;
		border-radius: 6px;
		background: rgba(15, 18, 34, 0.8);
		color: #f3f1ee;
		font-size: 11px;
		font-weight: 500;
		pointer-events: none;
	}

	.ff-focus-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 10px 12px;
		flex-wrap: wrap;
	}

	.ff-durations {
		display: inline-flex;
		align-items: center;
		padding: 3px;
		gap: 2px;
		border-radius: var(--btn-radius, 9px);
		background: var(--bg-primary);
	}

	.ff.side .ff-durations {
		background: var(--bg-primary);
	}

	.ff-dur {
		font: inherit;
		font-size: 12px;
		font-weight: 600;
		height: 26px;
		padding: 0 9px;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: var(--text-muted);
		cursor: pointer;
		font-variant-numeric: tabular-nums;
		transition:
			background-color var(--dur-fast, 120ms) var(--ease-out, ease),
			color var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.ff-dur.on {
		background: var(--bg-secondary);
		color: var(--text-strong);
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);
	}

	.ff.side .ff-dur.on {
		background: var(--bg-editor, var(--bg-secondary));
	}

	.ff-focus-cta,
	.ff-live-controls {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.ff-live-timer {
		display: flex;
		align-items: baseline;
		gap: 8px;
		min-width: 0;
	}

	.ff-clock {
		font-family: var(--font-mono, monospace);
		font-size: 18px;
		font-weight: 700;
		color: var(--text-strong);
		font-variant-numeric: tabular-nums;
		letter-spacing: -0.02em;
	}

	.ff-live-sub {
		font-size: 12px;
		color: var(--text-muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.ff-status-line {
		margin: 0;
		padding: 0 4px;
		font-size: 12px;
		line-height: 1.4;
		color: var(--text-muted);
	}

	.ff-status-line.live {
		color: var(--text-main);
	}

	/* --- Segmented Tabs ----------------------------------------------------- */
	.ff-tabs {
		display: flex;
		gap: 3px;
		padding: 3px;
		border-radius: 10px;
		background: var(--bg-secondary);
		box-shadow: var(--shadow-pane);
	}

	.ff.side .ff-tabs {
		background: var(--bg-primary);
		box-shadow: none;
		border: 0;
	}

	.ff-tab {
		flex: 1;
		font: inherit;
		height: 30px;
		padding: 0 8px;
		border: 0;
		border-radius: 7px;
		background: transparent;
		color: var(--text-muted);
		font-size: 12.5px;
		font-weight: 600;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		transition:
			background-color var(--dur-fast, 120ms) var(--ease-out, ease),
			color var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.ff-tab.on {
		background: var(--bg-primary);
		color: var(--text-strong);
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
	}

	.ff.side .ff-tab.on {
		background: var(--bg-editor, var(--bg-secondary));
	}

	.ff-tab-count {
		font-size: 11px;
		font-weight: 500;
		color: var(--text-faint, var(--text-muted));
		font-variant-numeric: tabular-nums;
	}

	.ff-tab-badge {
		font-size: 10.5px;
		font-weight: 700;
		line-height: 16px;
		min-width: 16px;
		padding: 0 5px;
		border-radius: 999px;
		background: var(--accent);
		color: var(--on-accent);
		text-align: center;
		font-variant-numeric: tabular-nums;
	}

	/* --- Panel Cards -------------------------------------------------------- */
	.ff-card {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 14px;
		border-radius: 14px;
		background: var(--bg-secondary);
		box-shadow: var(--shadow-pane);
	}

	.ff.side .ff-card {
		background: var(--bg-list, var(--bg-primary));
		box-shadow: none;
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.14));
		padding: 12px;
	}

	.ff-sec-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		font-size: 12px;
		font-weight: 650;
		color: var(--text-strong);
	}

	.ff-muted {
		font-size: 11.5px;
		font-weight: 450;
		color: var(--text-muted);
	}

	/* --- Buttons ------------------------------------------------------------ */
	.ff-btn {
		font: inherit;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		height: 32px;
		padding: 0 12px;
		border-radius: var(--btn-radius, 9px);
		border: 0;
		background: var(--bg-primary);
		color: var(--text-strong);
		font-size: 12.5px;
		font-weight: 600;
		cursor: pointer;
		white-space: nowrap;
		transition:
			background-color var(--dur-fast, 120ms) var(--ease-out, ease),
			filter var(--dur-fast, 120ms) var(--ease-out, ease),
			transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.ff-btn.sm {
		height: 28px;
		padding: 0 10px;
		font-size: 12px;
		border-radius: 7px;
	}

	.ff-btn.primary {
		background: var(--accent);
		color: var(--on-accent);
	}

	.ff-btn.ghost {
		background: var(--bg-hover, rgba(128, 128, 128, 0.08));
		color: var(--text-main);
	}

	.ff-btn.break {
		background: var(--add-bg, rgba(47, 143, 78, 0.12));
		color: var(--add-fg, #23703c);
	}

	:global(html[data-theme='dark']) .ff-btn.break {
		color: #69db7c;
	}

	.ff-btn:active:not(:disabled) {
		transform: scale(var(--press, 0.97));
	}

	.ff-btn:disabled {
		opacity: 0.42;
		cursor: not-allowed;
	}

	.ff-btn.strike {
		height: 36px;
		padding: 0 18px;
		font-size: 13px;
	}

	.ff-btn.forge-cta {
		width: 100%;
		height: 36px;
		font-size: 13px;
	}

	.ff-link-btn {
		font: inherit;
		align-self: flex-start;
		padding: 2px 0;
		border: 0;
		background: transparent;
		color: var(--accent-ink);
		font-size: 12px;
		font-weight: 600;
		cursor: pointer;
	}

	/* --- Tasks tab ---------------------------------------------------------- */
	.ff-add-form {
		display: flex;
		gap: 6px;
	}

	.ff-add-form input {
		flex: 1;
		min-width: 0;
		height: 32px;
		padding: 0 11px;
		border-radius: var(--btn-radius, 9px);
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.2));
		background: var(--bg-primary);
		color: var(--text-strong);
		font: inherit;
		font-size: 12.5px;
		box-sizing: border-box;
	}

	.ff.side .ff-add-form input {
		background: var(--bg-editor, var(--bg-secondary));
	}

	.ff-add-form input::placeholder {
		color: var(--text-faint, var(--text-muted));
	}

	.ff-task-list,
	.ff-upgrades,
	.ff-relics {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	.ff-quest {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 6px 8px;
		margin: 0 -4px;
		border-radius: var(--row-radius, 8px);
		transition: background-color var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.ff-check-row {
		display: flex;
		align-items: flex-start;
		gap: 9px;
		min-width: 0;
		flex: 1;
		cursor: pointer;
	}

	.ff-checkbox {
		appearance: none;
		-webkit-appearance: none;
		margin: 1px 0 0;
		width: 16px;
		height: 16px;
		border-radius: 5px;
		border: 1.5px solid var(--text-faint, #888);
		background: transparent;
		cursor: pointer;
		flex-shrink: 0;
		position: relative;
		transition:
			background-color var(--dur-fast, 120ms) var(--ease-out, ease),
			border-color var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.ff-checkbox:checked {
		background: var(--accent);
		border-color: var(--accent);
	}

	.ff-checkbox:checked::after {
		content: '';
		position: absolute;
		left: 4px;
		top: 1px;
		width: 4px;
		height: 8px;
		border: solid var(--on-accent);
		border-width: 0 2px 2px 0;
		transform: rotate(45deg);
	}

	.ff-q-text {
		font-size: 13px;
		line-height: 1.38;
		color: var(--text-main);
		word-break: break-word;
	}

	.ff-quest.done .ff-q-text {
		text-decoration: line-through;
		color: var(--text-faint, var(--text-muted));
	}

	.ff-note-pill {
		font-size: 11px;
		padding: 2px 7px;
		border-radius: 5px;
		background: var(--bg-primary);
		color: var(--text-muted);
		max-width: 96px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		flex-shrink: 0;
	}

	.ff.side .ff-note-pill {
		background: var(--bg-editor, var(--bg-secondary));
	}

	.ff-del {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		padding: 0;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: var(--text-faint, var(--text-muted));
		cursor: pointer;
		opacity: 0.6;
		transition:
			opacity var(--dur-fast, 120ms) ease,
			background-color var(--dur-fast, 120ms) ease;
	}

	.ff-empty {
		margin: 0;
		color: var(--text-muted);
		font-size: 12.5px;
		line-height: 1.5;
	}

	.ff-empty code {
		font-family: var(--font-mono, monospace);
		font-size: 11.5px;
		padding: 1px 5px;
		border-radius: 4px;
		background: var(--code-bg, rgba(128, 128, 128, 0.12));
	}

	/* --- Camp tab ----------------------------------------------------------- */
	.ff-upgrades {
		gap: 6px;
	}

	.ff-up-row {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 10px;
		border-radius: 10px;
		background: var(--bg-primary);
	}

	.ff.side .ff-up-row {
		background: var(--bg-editor, var(--bg-secondary));
	}

	.ff-up-row.owned {
		opacity: 0.88;
	}

	.ff-up-ico {
		width: 34px;
		height: 34px;
		border-radius: 9px;
		display: grid;
		place-items: center;
		background: var(--bg-hover, rgba(128, 128, 128, 0.08));
		color: var(--text-muted);
		flex-shrink: 0;
	}

	.ff-up-ico.owned {
		background: var(--accent-soft);
		color: var(--accent-ink);
	}

	.ff-up-info {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		flex: 1;
	}

	.ff-up-info strong {
		font-size: 13px;
		font-weight: 600;
		color: var(--text-strong);
	}

	.ff-built {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: 11.5px;
		font-weight: 600;
		color: var(--add-fg, #23703c);
		padding: 4px 8px;
		border-radius: 999px;
		background: var(--add-bg, rgba(47, 143, 78, 0.12));
		flex-shrink: 0;
	}

	:global(html[data-theme='dark']) .ff-built {
		color: #69db7c;
	}

	.ff-summary {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		flex-wrap: wrap;
		padding-top: 8px;
		border-top: 1px solid var(--table-line, rgba(128, 128, 128, 0.14));
		font-size: 11.5px;
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}

	.ff-summary strong {
		color: var(--text-strong);
		font-weight: 600;
	}

	.ff-sep {
		opacity: 0.5;
	}

	/* --- Forge tab ---------------------------------------------------------- */
	.ff-ore-pill {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--bg-primary);
		color: #2b4acb;
		font-size: 11.5px;
		font-weight: 650;
		font-variant-numeric: tabular-nums;
	}

	.ff.side .ff-ore-pill {
		background: var(--bg-editor, var(--bg-secondary));
	}

	:global(html[data-theme='dark']) .ff-ore-pill {
		color: #74c0fc;
	}

	.ff-forge-intro {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.ff-craft-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding-top: 8px;
		border-top: 1px solid var(--table-line, rgba(128, 128, 128, 0.14));
		flex-wrap: wrap;
	}

	.ff-anvil-stage {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 12px;
		border-radius: 12px;
		background: var(--bg-primary);
	}

	.ff.side .ff-anvil-stage {
		background: var(--bg-editor, var(--bg-secondary));
	}

	.ff-anvil-guide {
		margin: 0;
		font-size: 12px;
		color: var(--text-muted);
	}

	.ff-anvil-guide strong {
		color: var(--text-strong);
	}

	.ff-track {
		position: relative;
		display: block;
		width: 100%;
		height: 34px;
		padding: 0;
		border: 0;
		border-radius: 9px;
		background: #1a1e2e;
		box-shadow: inset 0 2px 5px rgba(0, 0, 0, 0.45);
		overflow: hidden;
		cursor: pointer;
	}

	.ff-zone {
		position: absolute;
		top: 0;
		bottom: 0;
		background: rgba(245, 159, 0, 0.42);
	}

	.ff-zone-perfect {
		position: absolute;
		top: 0;
		bottom: 0;
		background: linear-gradient(90deg, #f59f00, #fff3bf, #f59f00);
		box-shadow: 0 0 12px rgba(255, 212, 59, 0.7);
	}

	.ff-cursor {
		position: absolute;
		top: 3px;
		bottom: 3px;
		width: 5px;
		margin-left: -2.5px;
		border-radius: 999px;
		background: #ffffff;
		box-shadow: 0 0 8px rgba(255, 255, 255, 0.9);
	}

	.ff-anvil-controls {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		flex-wrap: wrap;
	}

	.ff-anvil-left {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.ff-strikes {
		display: flex;
		align-items: center;
		gap: 5px;
	}

	.ff-pip {
		width: 24px;
		height: 24px;
		border-radius: 999px;
		display: grid;
		place-items: center;
		background: var(--bg-hover, rgba(128, 128, 128, 0.12));
		color: var(--text-muted);
	}

	.ff-pip-dot {
		width: 6px;
		height: 6px;
		border-radius: 999px;
		background: var(--text-faint, #888);
	}

	.ff-pip.perfect {
		background: rgba(245, 159, 0, 0.18);
		color: #d97706;
	}

	:global(html[data-theme='dark']) .ff-pip.perfect {
		color: #ffd43b;
	}

	.ff-pip.good {
		background: var(--add-bg, rgba(47, 143, 78, 0.15));
		color: var(--add-fg, #23703c);
	}

	:global(html[data-theme='dark']) .ff-pip.good {
		color: #69db7c;
	}

	.ff-tier,
	.ff-rarity {
		font-size: 10.5px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.03em;
		padding: 2px 7px;
		border-radius: 999px;
		background: var(--bg-hover, rgba(128, 128, 128, 0.1));
		color: var(--text-muted);
	}

	.ff-tier.rare,
	.ff-rarity.rare {
		background: rgba(51, 154, 240, 0.14);
		color: #1971c2;
	}

	:global(html[data-theme='dark']) .ff-tier.rare,
	:global(html[data-theme='dark']) .ff-rarity.rare {
		color: #74c0fc;
	}

	.ff-tier.epic,
	.ff-rarity.epic {
		background: rgba(174, 62, 201, 0.14);
		color: #9c36b5;
	}

	:global(html[data-theme='dark']) .ff-tier.epic,
	:global(html[data-theme='dark']) .ff-rarity.epic {
		color: #da77f2;
	}

	.ff-tier.legendary,
	.ff-rarity.legendary {
		background: rgba(245, 159, 0, 0.18);
		color: #b45309;
	}

	:global(html[data-theme='dark']) .ff-tier.legendary,
	:global(html[data-theme='dark']) .ff-rarity.legendary {
		color: #ffd43b;
	}

	.ff-forged {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 10px 12px;
		border-radius: 10px;
		background: var(--accent-soft);
		flex-wrap: wrap;
	}

	.ff-forged strong {
		color: var(--text-strong);
		font-size: 13px;
	}

	.ff-relics {
		gap: 5px;
	}

	.ff-relic {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 7px 10px;
		border-radius: 9px;
		background: var(--bg-primary);
		flex-wrap: wrap;
	}

	.ff.side .ff-relic {
		background: var(--bg-editor, var(--bg-secondary));
	}

	.ff-relic-name {
		font-weight: 600;
		color: var(--text-strong);
		font-size: 12.5px;
	}

	.ff-relic-perk {
		margin-left: auto;
	}

	/* --- Hover & Focus States ----------------------------------------------- */
	@media (hover: hover) {
		.ff-icon-btn:hover {
			background: var(--bg-hover);
			color: var(--text-strong);
		}
		.ff-dur:not(.on):hover,
		.ff-tab:not(.on):hover {
			background: var(--bg-hover);
			color: var(--text-strong);
		}
		.ff-btn.ghost:hover:not(:disabled) {
			background: var(--bg-active);
		}
		.ff-btn.primary:hover:not(:disabled) {
			filter: brightness(0.95);
		}
		.ff-quest:hover {
			background: var(--bg-hover);
		}
		.ff-del:hover {
			opacity: 1;
			background: var(--bg-active);
			color: var(--text-strong);
		}
	}

	.ff-btn:focus-visible,
	.ff-icon-btn:focus-visible,
	.ff-dur:focus-visible,
	.ff-tab:focus-visible,
	.ff-track:focus-visible,
	.ff-del:focus-visible,
	.ff-link-btn:focus-visible,
	.ff-add-form input:focus-visible,
	.ff-checkbox:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 1px;
	}

	/* --- Touch ergonomics --------------------------------------------------- */
	:global(html[data-touch]) .ff-btn {
		min-height: 38px;
	}

	:global(html[data-touch]) .ff-btn.strike {
		min-height: 44px;
	}

	:global(html[data-touch]) .ff-icon-btn {
		width: 38px;
		height: 38px;
	}

	:global(html[data-touch]) .ff-tab,
	:global(html[data-touch]) .ff-dur {
		min-height: 34px;
	}

	:global(html[data-touch]) .ff-del {
		width: 34px;
		height: 34px;
		opacity: 0.85;
	}
</style>
