<script lang="ts">
	import { untrack } from 'svelte';
	import type { ExtensionHost } from './host';
	import { SCENE_H, SCENE_W } from './office/engine';
	import {
		ACCENT_PALETTE,
		ARCHETYPES,
		AURA_STYLES,
		DESK_PROPS,
		DESK_STYLES,
		HEADWEAR_STYLES,
		MONITOR_SETUPS,
		OUTFIT_PALETTE,
		OUTFIT_STYLES,
		SCREEN_STYLES,
		SKIN_PALETTE,
		agentProfileFileName,
		formatInlineSnippet,
		sanitizeBlueprintPatch
	} from './office/profile';
	import { RENDER_SCALE, hitTestScene, renderOffice } from './office/renderer';
	import type {
		AgentBlueprint,
		AgentMood,
		DeskProp,
		OfficeTheme,
		PixelAgent,
		SkyMode
	} from './office/types';
	import type { PixelHqStore } from './store.svelte';

	interface Props {
		host: ExtensionHost;
		store: PixelHqStore;
		mode: 'full' | 'side';
	}

	let { host, store, mode }: Props = $props();

	let rootEl: HTMLDivElement | undefined = $state();
	let stageEl: HTMLDivElement | undefined = $state();
	let canvasEl: HTMLCanvasElement | undefined = $state();
	let hoverCursor = $state<'default' | 'pointer' | 'grab' | 'grabbing'>('default');
	let isFullscreen = $state(false);

	// Fitted canvas size inside full-screen stage + zoom & pan camera controls.
	let stageW = $state(0);
	let stageH = $state(0);
	let zoom = $state(1);
	let panX = $state(0);
	let panY = $state(0);
	let dragging = $state(false);
	let dragStart = { x: 0, y: 0, px: 0, py: 0, moved: false };

	// Studio & Blueprint code editor fields.
	let companyName = $state('');
	let companyTagline = $state('');
	let badgeInput = $state('');
	let codeDraft = $state('');
	let codeError = $state<string | null>(null);
	let lastSyncedAgentKey = $state('');

	const THEMES: { id: OfficeTheme; label: string }[] = [
		{ id: 'cyber', label: 'Cyber' },
		{ id: 'bunker', label: 'Bunker' },
		{ id: 'loft', label: 'Loft' },
		{ id: 'studio', label: 'Studio' }
	];

	const SKY_MODES: { id: SkyMode; label: string }[] = [
		{ id: 'auto', label: 'Auto' },
		{ id: 'day', label: 'Day' },
		{ id: 'night', label: 'Night' }
	];

	const MOOD_META: Record<AgentMood, { label: string; tone: string }> = {
		idle: { label: 'Ready', tone: 'neutral' },
		coffee: { label: 'Coffee break', tone: 'neutral' },
		thinking: { label: 'Thinking', tone: 'work' },
		typing: { label: 'Typing', tone: 'work' },
		tool: { label: 'Using tool', tone: 'work' },
		waiting: { label: 'Needs you!', tone: 'warn' },
		error: { label: 'Hit a snag', tone: 'err' },
		celebrate: { label: 'Shipped!', tone: 'ok' }
	};

	const SOURCE_LABELS: Record<PixelAgent['blueprintSource'], string> = {
		auto: 'Auto-detected',
		instructions: 'AGENT.md code',
		file: 'Blueprint file',
		override: 'Custom override'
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
			summary: engine.summary(),
			agents: [...engine.agents],
			activity: rawActivity.slice(0, mode === 'full' ? 28 : 10),
			ticker: engine.activity.slice(0, 3),
			selected,
			hasOverride: selected ? Boolean(engine.config.overrides[selected.id]) : false
		};
	});

	/** Exact 16:9 CSS box that fills `.hq-stage` edge-to-edge without distorting pixels or hit-testing. */
	const fittedBox = $derived.by(() => {
		if (mode !== 'full' || !stageW || !stageH) return null;
		const scale = Math.min(stageW / SCENE_W, stageH / SCENE_H);
		const w = Math.max(240, Math.floor(SCENE_W * scale * zoom));
		const h = Math.max(135, Math.floor(SCENE_H * scale * zoom));
		return { w, h };
	});

	const drawerVisible = $derived(
		mode === 'full' && Boolean(snapshot.selected || store.activityOpen || store.studioOpen)
	);

	function blueprintToJson(bp: AgentBlueprint): string {
		const out: Record<string, unknown> = {
			archetype: bp.archetype,
			badge: bp.badge,
			outfit: bp.outfit,
			outfitColor: bp.outfitColor,
			headwear: bp.headwear,
			visor: bp.visor,
			glasses: bp.glasses,
			skin: bp.skin,
			accent: bp.accent,
			desk: bp.desk,
			monitors: bp.monitors,
			screen: bp.screen,
			props: bp.props,
			aura: bp.aura
		};
		if (bp.idleText) out.idleText = bp.idleText;
		if (bp.emblem?.length) out.emblem = bp.emblem;
		return JSON.stringify(out, null, 2);
	}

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
		const key = sel ? `${sel.id}:${JSON.stringify(sel.blueprint)}` : '';
		if (sel && key !== lastSyncedAgentKey) {
			untrack(() => {
				lastSyncedAgentKey = key;
				badgeInput = sel.blueprint.badge;
				codeDraft = blueprintToJson(sel.blueprint);
				codeError = null;
			});
		} else if (!sel && lastSyncedAgentKey) {
			untrack(() => {
				lastSyncedAgentKey = '';
				badgeInput = '';
				codeDraft = '';
				codeError = null;
			});
		}
	});

	$effect(() => {
		const el = stageEl;
		if (!el || mode !== 'full') return;
		const update = () => {
			stageW = el.clientWidth;
			stageH = el.clientHeight;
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
		const onFs = () => {
			isFullscreen = Boolean(rootEl && document.fullscreenElement === rootEl);
		};
		document.addEventListener('fullscreenchange', onFs);
		return () => document.removeEventListener('fullscreenchange', onFs);
	});

	$effect(() => {
		return host.ui.onBack(() => {
			if (!rootEl || rootEl.offsetParent === null) return false;
			if (isFullscreen && document.fullscreenElement) {
				void document.exitFullscreen().catch(() => {});
				return true;
			}
			if (store.studioOpen) {
				store.studioOpen = false;
				return true;
			}
			if (store.activityOpen) {
				store.activityOpen = false;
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

	async function toggleFullscreen(): Promise<void> {
		const el = rootEl;
		if (!el) return;
		try {
			if (document.fullscreenElement === el) {
				await document.exitFullscreen();
			} else if (typeof el.requestFullscreen === 'function') {
				await el.requestFullscreen();
			}
		} catch {
			/* ignore when fullscreen is unavailable in embedded/headless hosts */
		}
	}

	function setZoomLevel(next: number): void {
		const clamped = Math.max(1, Math.min(2.5, Math.round(next * 100) / 100));
		zoom = clamped;
		if (clamped <= 1.01) {
			zoom = 1;
			panX = 0;
			panY = 0;
		}
	}

	function resetCamera(): void {
		zoom = 1;
		panX = 0;
		panY = 0;
	}

	function zoomToAgent(agent: PixelAgent): void {
		if (mode !== 'full' || !stageW || !stageH) return;
		const nextZoom = 1.75;
		const baseScale = Math.min(stageW / SCENE_W, stageH / SCENE_H);
		const normX = agent.x / SCENE_W - 0.5;
		const normY = agent.y / SCENE_H - 0.5;
		zoom = nextZoom;
		panX = Math.round(-normX * SCENE_W * baseScale * nextZoom);
		panY = Math.round(-normY * SCENE_H * baseScale * nextZoom);
	}

	function onStageWheel(e: WheelEvent): void {
		if (mode !== 'full' || (!e.ctrlKey && !e.metaKey && zoom === 1 && e.deltaY > 0)) return;
		e.preventDefault();
		const delta = e.deltaY < 0 ? 0.15 : -0.15;
		setZoomLevel(zoom + delta);
	}

	function onStagePointerDown(e: PointerEvent): void {
		if (mode !== 'full' || zoom <= 1 || e.button !== 0) return;
		dragging = true;
		dragStart = { x: e.clientX, y: e.clientY, px: panX, py: panY, moved: false };
		hoverCursor = 'grabbing';
	}

	function onStagePointerMove(e: PointerEvent): void {
		if (!dragging) return;
		const dx = e.clientX - dragStart.x;
		const dy = e.clientY - dragStart.y;
		if (Math.hypot(dx, dy) > 4) dragStart.moved = true;
		panX = dragStart.px + dx;
		panY = dragStart.py + dy;
	}

	function onStagePointerUp(): void {
		if (!dragging) return;
		dragging = false;
		hoverCursor = zoom > 1 ? 'grab' : 'default';
	}

	function onCanvasClick(e: MouseEvent): void {
		if (dragStart.moved) {
			dragStart.moved = false;
			return;
		}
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
			if (store.studioOpen) {
				store.selectedId = null;
				store.activityOpen = false;
			}
		} else if (hit.kind === 'cat') {
			store.petCat();
		}
	}

	function onCanvasDblClick(e: MouseEvent): void {
		if (mode !== 'full') return;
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
		if (hit?.kind === 'agent') {
			store.focusAgent(hit.agent.id);
			zoomToAgent(hit.agent);
		} else {
			resetCamera();
		}
	}

	function onCanvasMove(e: PointerEvent): void {
		if (dragging) return;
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
		hoverCursor = hit ? 'pointer' : zoom > 1 ? 'grab' : 'default';
		store.hoveredId = hit?.kind === 'agent' ? hit.agent.id : null;
	}

	function onCanvasLeave(): void {
		if (!dragging) hoverCursor = 'default';
		store.hoveredId = null;
	}

	function onKeydown(e: KeyboardEvent): void {
		if (!rootEl || rootEl.offsetParent === null) return;
		const target = e.target as HTMLElement | null;
		if (
			target &&
			(target.tagName === 'INPUT' ||
				target.tagName === 'TEXTAREA' ||
				target.tagName === 'SELECT' ||
				target.isContentEditable)
		) {
			return;
		}
		if (mode === 'full' && !e.ctrlKey && !e.metaKey && !e.altKey) {
			if (e.key === 'f' || e.key === 'F') {
				e.preventDefault();
				void toggleFullscreen();
			} else if (e.key === '+' || e.key === '=') {
				e.preventDefault();
				setZoomLevel(zoom + 0.25);
			} else if (e.key === '-') {
				e.preventDefault();
				setZoomLevel(zoom - 0.25);
			} else if (e.key === '0') {
				e.preventDefault();
				resetCamera();
			}
		}
	}

	function toggleStudio(): void {
		const next = !store.studioOpen;
		store.studioOpen = next;
		if (next) {
			store.activityOpen = false;
			store.selectedId = null;
		}
	}

	function toggleActivity(): void {
		const next = !store.activityOpen;
		store.activityOpen = next;
		if (next) {
			store.studioOpen = false;
			store.selectedId = null;
		}
	}

	function saveStudioMeta(e: SubmitEvent): void {
		e.preventDefault();
		store.setCompanyMeta(companyName, companyTagline);
		host.ui.notify('ok', 'HQ sign saved');
	}

	function saveBadge(e: SubmitEvent, id: string): void {
		e.preventDefault();
		const trimmed = badgeInput.trim().toUpperCase().slice(0, 14);
		if (!trimmed) return;
		store.customizeAgent(id, { badge: trimmed });
	}

	function toggleProp(agent: PixelAgent, prop: DeskProp): void {
		const cur = agent.blueprint.props;
		const next = cur.includes(prop) ? cur.filter((p) => p !== prop) : [...cur, prop].slice(-3);
		store.customizeAgent(agent.id, { props: next });
	}

	function applyCodeDraft(agent: PixelAgent, saveToFile = false): void {
		try {
			const parsed = JSON.parse(codeDraft);
			const clean = sanitizeBlueprintPatch(parsed);
			if (Object.keys(clean).length === 0) {
				codeError =
					'Provide at least one valid blueprint field (e.g. archetype, badge, headwear, props).';
				return;
			}
			codeError = null;
			if (saveToFile) {
				void store.saveAgentBlueprintFile(agent.id, agent.name, clean).then((ok) => {
					if (ok) {
						host.ui.notify('ok', `Saved PixelHQ/agents/${agentProfileFileName(agent.id)}`);
					}
				});
			} else {
				store.customizeAgent(agent.id, clean, true);
				host.ui.notify('ok', 'Blueprint applied');
			}
		} catch (err) {
			codeError = err instanceof Error ? err.message : 'Invalid JSON';
		}
	}

	async function copyInlineSnippet(agent: PixelAgent): Promise<void> {
		let patch = sanitizeBlueprintPatch(agent.blueprint);
		try {
			const parsed = JSON.parse(codeDraft);
			const clean = sanitizeBlueprintPatch(parsed);
			if (Object.keys(clean).length > 0) patch = clean;
		} catch {
			/* fall back to live resolved blueprint */
		}
		const snippet = formatInlineSnippet(patch);
		try {
			await navigator.clipboard.writeText(snippet);
			host.ui.notify('ok', 'Copied AGENT.md snippet');
		} catch {
			codeDraft = snippet;
			host.ui.notify('ok', 'Snippet ready in editor');
		}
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

<svelte:window onkeydown={onKeydown} />

{#snippet inspectorPanel(sel: PixelAgent)}
	{@const meta = MOOD_META[sel.mood]}
	{@const bp = sel.blueprint}
	<div class="hq-card hq-inspector">
		<div class="hq-card-head">
			<div class="hq-inspector-title">
				<span class="hq-swatch lg" style:background={bp.accent}></span>
				<div class="hq-title-stack">
					<div class="hq-strong">
						{sel.name}
						<span class="hq-badge" style:background={bp.accent}>{bp.badge}</span>
					</div>
					<div class="hq-sub">
						{sel.source === 'cloud' ? 'Cloud agent' : 'Local AI'}
						· {SOURCE_LABELS[sel.blueprintSource]}
						{#if sel.model}· {sel.model}{/if}
					</div>
				</div>
			</div>
			<div class="hq-head-right">
				<span class={['hq-pill', meta.tone]}>{meta.label}</span>
				<button
					type="button"
					class="hq-chip"
					aria-label="Close inspector"
					onclick={() => store.selectAgent(null)}
				>
					✕
				</button>
			</div>
		</div>

		{#if sel.roleText}
			<p class="hq-role-desc">{sel.roleText}</p>
		{/if}

		{#if sel.bubbleText || sel.taskText || sel.toolName || sel.lastLog}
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
				{#if sel.lastLog && sel.lastLog !== sel.taskText && sel.lastLog !== sel.bubbleText}
					<span class="hq-sub">{sel.lastLog}</span>
				{/if}
			</div>
		{/if}

		<div class="hq-metrics">
			<span>{sel.runsDone} runs</span>
			<span>{sel.toolsUsed} tools</span>
			{#if sel.company}<span>{sel.company}</span>{/if}
			<span>{sel.deskIndex >= 0 ? `Desk #${sel.deskIndex + 1}` : 'Lounge'}</span>
		</div>

		{#if sel.tools?.length || sel.apps?.length}
			<div class="hq-caps">
				{#each sel.apps ?? [] as appName (appName)}
					<span class="hq-cap app">{appName}</span>
				{/each}
				{#each (sel.tools ?? []).slice(0, 6) as t (t)}
					<span class="hq-cap">{t}</span>
				{/each}
			</div>
		{/if}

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
			{#if mode === 'full'}
				<button type="button" class="hq-chip" onclick={() => zoomToAgent(sel)}> Focus </button>
			{/if}
			{#if snapshot.hasOverride}
				<button type="button" class="hq-chip" onclick={() => store.resetAgentLook(sel.id)}>
					Reset auto
				</button>
			{/if}
		</div>

		<div class="hq-tabs" role="tablist" aria-label="Agent appearance mode">
			<button
				type="button"
				role="tab"
				aria-selected={store.inspectorTab === 'visual'}
				class={['hq-tab', { active: store.inspectorTab === 'visual' }]}
				onclick={() => (store.inspectorTab = 'visual')}
			>
				Visual
			</button>
			<button
				type="button"
				role="tab"
				aria-selected={store.inspectorTab === 'code'}
				class={['hq-tab', { active: store.inspectorTab === 'code' }]}
				onclick={() => (store.inspectorTab = 'code')}
			>
				Code / JSON
			</button>
		</div>

		{#if store.inspectorTab === 'visual'}
			<div class="hq-customize">
				<div class="hq-row">
					<span class="hq-label">Preset</span>
					<div class="hq-pills">
						{#each ARCHETYPES as a (a.id)}
							<button
								type="button"
								class={['hq-chip', { active: bp.archetype === a.id }]}
								onclick={() => store.customizeAgent(sel.id, { archetype: a.id }, true)}
							>
								{a.label}
							</button>
						{/each}
					</div>
				</div>

				<form class="hq-inline" onsubmit={(e) => saveBadge(e, sel.id)}>
					<input
						type="text"
						maxlength="14"
						aria-label="Station badge"
						bind:value={badgeInput}
						placeholder="CYBER SEC"
					/>
					<button type="submit" class="hq-btn">Set badge</button>
				</form>

				<div class="hq-row">
					<span class="hq-label">Outfit</span>
					<div class="hq-pills">
						{#each OUTFIT_STYLES as o (o.id)}
							<button
								type="button"
								class={['hq-chip', { active: bp.outfit === o.id }]}
								onclick={() => store.customizeAgent(sel.id, { outfit: o.id })}
							>
								{o.label}
							</button>
						{/each}
					</div>
				</div>

				<div class="hq-row">
					<span class="hq-label">Head</span>
					<div class="hq-pills">
						{#each HEADWEAR_STYLES as h (h.id)}
							<button
								type="button"
								class={['hq-chip', { active: bp.headwear === h.id }]}
								onclick={() => store.customizeAgent(sel.id, { headwear: h.id })}
							>
								{h.label}
							</button>
						{/each}
						<button
							type="button"
							class={['hq-chip', { active: bp.visor }]}
							onclick={() => store.customizeAgent(sel.id, { visor: !bp.visor })}
						>
							Cyber Visor
						</button>
						<button
							type="button"
							class={['hq-chip', { active: bp.glasses }]}
							onclick={() => store.customizeAgent(sel.id, { glasses: !bp.glasses })}
						>
							Glasses
						</button>
					</div>
				</div>

				<div class="hq-row">
					<span class="hq-label">Monitors</span>
					<div class="hq-pills">
						{#each MONITOR_SETUPS as m (m.id)}
							<button
								type="button"
								class={['hq-chip', { active: bp.monitors === m.id }]}
								onclick={() => store.customizeAgent(sel.id, { monitors: m.id })}
							>
								{m.label}
							</button>
						{/each}
					</div>
				</div>

				<div class="hq-row">
					<span class="hq-label">Screen</span>
					<div class="hq-pills">
						{#each SCREEN_STYLES as s (s.id)}
							<button
								type="button"
								class={['hq-chip', { active: bp.screen === s.id }]}
								onclick={() => store.customizeAgent(sel.id, { screen: s.id })}
							>
								{s.label}
							</button>
						{/each}
					</div>
				</div>

				<div class="hq-row">
					<span class="hq-label">Desk</span>
					<div class="hq-pills">
						{#each DESK_STYLES as d (d.id)}
							<button
								type="button"
								class={['hq-chip', { active: bp.desk === d.id }]}
								onclick={() => store.customizeAgent(sel.id, { desk: d.id })}
							>
								{d.label}
							</button>
						{/each}
					</div>
				</div>

				<div class="hq-row">
					<span class="hq-label">Props</span>
					<div class="hq-pills">
						{#each DESK_PROPS as p (p.id)}
							<button
								type="button"
								class={['hq-chip', { active: bp.props.includes(p.id) }]}
								onclick={() => toggleProp(sel, p.id)}
							>
								{p.label}
							</button>
						{/each}
					</div>
				</div>

				<div class="hq-row">
					<span class="hq-label">Aura</span>
					<div class="hq-pills">
						{#each AURA_STYLES as a (a.id)}
							<button
								type="button"
								class={['hq-chip', { active: bp.aura === a.id }]}
								onclick={() => store.customizeAgent(sel.id, { aura: a.id })}
							>
								{a.label}
							</button>
						{/each}
					</div>
				</div>

				<div class="hq-row">
					<span class="hq-label">Accent</span>
					<div class="hq-swatches">
						{#each ACCENT_PALETTE as c (c)}
							<button
								type="button"
								class={['hq-color', { active: bp.accent === c }]}
								style:background={c}
								aria-label={`Accent color ${c}`}
								onclick={() => store.customizeAgent(sel.id, { accent: c })}
							></button>
						{/each}
					</div>
				</div>

				<div class="hq-row">
					<span class="hq-label">Outfit</span>
					<div class="hq-swatches">
						{#each OUTFIT_PALETTE as c (c)}
							<button
								type="button"
								class={['hq-color', { active: bp.outfitColor === c }]}
								style:background={c}
								aria-label={`Outfit color ${c}`}
								onclick={() => store.customizeAgent(sel.id, { outfitColor: c })}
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
								class={['hq-color', { active: bp.skin === c }]}
								style:background={c}
								aria-label={`Skin tone ${c}`}
								onclick={() => store.customizeAgent(sel.id, { skin: c })}
							></button>
						{/each}
					</div>
				</div>
			</div>
		{:else}
			<div class="hq-code-editor">
				<p class="hq-sub">
					Define this agent’s avatar, desk, monitors, props, or custom 8×8 <code>emblem</code> in
					JSON. Agents can also self-write
					<code>PixelHQ/agents/{agentProfileFileName(sel.id)}</code>
					or include
					<code>&lt;!-- pixel-hq: &#123;...&#125; --&gt;</code> in their instructions.
				</p>
				<textarea
					class="hq-code-area"
					rows="12"
					spellcheck="false"
					aria-label="Agent blueprint JSON"
					bind:value={codeDraft}></textarea>
				{#if codeError}
					<p class="hq-code-err" role="alert">{codeError}</p>
				{/if}
				<div class="hq-quick-actions">
					<button type="button" class="hq-btn primary" onclick={() => applyCodeDraft(sel, false)}>
						Apply JSON
					</button>
					<button type="button" class="hq-btn" onclick={() => applyCodeDraft(sel, true)}>
						Save blueprint file
					</button>
					<button type="button" class="hq-chip" onclick={() => void copyInlineSnippet(sel)}>
						Copy AGENT.md snippet
					</button>
				</div>
			</div>
		{/if}
	</div>
{/snippet}

{#snippet studioPanel()}
	<div class="hq-card">
		<div class="hq-card-head">
			<span class="hq-strong">HQ Settings</span>
			<button type="button" class="hq-chip" onclick={() => (store.studioOpen = false)}>
				Done
			</button>
		</div>

		<form class="hq-form" onsubmit={saveStudioMeta}>
			<label class="hq-field">
				<span>HQ sign name</span>
				<input type="text" maxlength="32" bind:value={companyName} placeholder="PIXEL HQ" />
			</label>
			<label class="hq-field">
				<span>Tagline</span>
				<input
					type="text"
					maxlength="80"
					bind:value={companyTagline}
					placeholder="Live view of your agents at work"
				/>
			</label>
			<button type="submit" class="hq-btn primary">Save sign</button>
		</form>

		{#if snapshot.agents.length > 0}
			<hr class="hq-rule" />
			<div class="hq-form">
				<span class="hq-strong sm">Test live reactions (your real agents)</span>
				<div class="hq-pills">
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
			</div>
		{/if}

		<div class="hq-card-foot">
			<button type="button" class="hq-btn" onclick={() => store.resetCompany()}>
				Reset overrides
			</button>
		</div>
	</div>
{/snippet}

{#snippet activityPanel()}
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
				<span class="hq-sub">{snapshot.agents.length} in HQ</span>
				{#if mode === 'full'}
					<button
						type="button"
						class="hq-chip"
						aria-label="Close activity"
						onclick={() => (store.activityOpen = false)}
					>
						✕
					</button>
				{/if}
			</div>
		</div>

		{#if snapshot.activity.length === 0}
			<p class="hq-empty">
				{#if snapshot.agents.length === 0}
					No agents in HQ yet. Add teammates in Team or run an agent to see live runs, tool calls,
					and delegations here.
				{:else}
					Run any chat or task — your agents will react live at their desks as they think, call
					tools, hand off subtasks, ask approvals, and ship work.
				{/if}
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
{/snippet}

<div
	class={['hq', { full: mode === 'full', side: mode === 'side', fullscreen: isFullscreen }]}
	bind:this={rootEl}
	data-hq-mode={mode}
>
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
				{#if snapshot.summary.total === 0}
					No agents
				{:else if snapshot.summary.waiting > 0}
					{snapshot.summary.waiting} waiting
				{:else if snapshot.summary.working > 0}
					{snapshot.summary.working} working
				{:else}
					{snapshot.summary.total} {snapshot.summary.total === 1 ? 'agent' : 'agents'}
				{/if}
			</span>
			{#if snapshot.shipped > 0 || snapshot.summary.total > 0}
				<span class="hq-stat" title="Completed top-level agent runs">
					{snapshot.shipped} shipped
				</span>
			{/if}
		</div>

		<div class="hq-actions">
			{#if mode === 'full' && snapshot.agents.length > 0}
				<div class="hq-zoom-group" role="group" aria-label="Zoom">
					<button
						type="button"
						class="hq-chip"
						title="Zoom out (-)"
						disabled={zoom <= 1}
						onclick={() => setZoomLevel(zoom - 0.25)}
					>
						−
					</button>
					<button type="button" class="hq-chip" title="Fit to screen (0)" onclick={resetCamera}>
						{Math.round(zoom * 100)}%
					</button>
					<button
						type="button"
						class="hq-chip"
						title="Zoom in (+)"
						disabled={zoom >= 2.5}
						onclick={() => setZoomLevel(zoom + 0.25)}
					>
						+
					</button>
				</div>
				<button
					type="button"
					class={['hq-btn', { active: store.activityOpen }]}
					onclick={toggleActivity}
				>
					Activity{#if snapshot.activity.length > 0}
						({snapshot.activity.length}){/if}
				</button>
			{/if}
			<button type="button" class={['hq-btn', { active: store.studioOpen }]} onclick={toggleStudio}>
				HQ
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
			{#if mode === 'side'}
				<button
					type="button"
					class="hq-btn"
					title="Open Pixel HQ full screen"
					onclick={() => host.ui.showView('office')}
				>
					Full screen
				</button>
			{/if}
			{#if mode === 'full'}
				<button
					type="button"
					class={['hq-btn', { primary: !isFullscreen, active: isFullscreen }]}
					title="Toggle full-screen theater mode (F)"
					onclick={() => void toggleFullscreen()}
				>
					{isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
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

	{#if mode === 'full'}
		<div
			class="hq-stage"
			role="application"
			aria-label="Pixel HQ interactive floor"
			bind:this={stageEl}
			onwheel={onStageWheel}
			onpointerdown={onStagePointerDown}
			onpointermove={onStagePointerMove}
			onpointerup={onStagePointerUp}
			onpointercancel={onStagePointerUp}
		>
			<div
				class="hq-canvas-wrap"
				style:width={fittedBox ? `${fittedBox.w}px` : '100%'}
				style:height={fittedBox ? `${fittedBox.h}px` : 'auto'}
				style:transform={zoom > 1 ? `translate(${panX}px, ${panY}px)` : undefined}
			>
				<canvas
					bind:this={canvasEl}
					class="hq-canvas"
					style:cursor={hoverCursor}
					width={SCENE_W * RENDER_SCALE}
					height={SCENE_H * RENDER_SCALE}
					aria-label="Pixel HQ live agent office"
					onclick={onCanvasClick}
					ondblclick={onCanvasDblClick}
					onpointermove={onCanvasMove}
					onpointerleave={onCanvasLeave}
				></canvas>
			</div>

			{#if snapshot.agents.length === 0}
				<div class="hq-empty-overlay" role="status">
					<div class="hq-empty-card">
						<h2>No agents in HQ</h2>
						<p>
							Pixel HQ only displays the real agents you add — no placeholder crew. Create a
							teammate in <strong>Team</strong> or configure an AI provider to populate your headquarters.
						</p>
						<p class="hq-empty-hint">
							Each agent’s look, monitors, and desk gear automatically reflect what it does (like
							Cyber Sec, Dev, Quant, or Research) — or write a <code
								>&lt;!-- pixel-hq: &#123;...&#125; --&gt;</code
							>
							blueprint directly in code.
						</p>
					</div>
				</div>
			{/if}

			{#if !drawerVisible && snapshot.ticker.length > 0}
				<div class="hq-ticker" aria-label="Recent live activity">
					{#each snapshot.ticker as item (item.id)}
						<button
							type="button"
							class={['hq-ticker-item', item.tone]}
							onclick={() => {
								store.focusAgent(item.agentId);
							}}
						>
							<span class="hq-feed-time">{formatTime(item.at)}</span>
							<span class="hq-feed-agent">{item.agentName}</span>
							<span class="hq-ticker-text">{item.summary}</span>
						</button>
					{/each}
				</div>
			{/if}

			{#if drawerVisible}
				<aside class="hq-drawer" aria-label="HQ details">
					{#if snapshot.selected}
						{@render inspectorPanel(snapshot.selected)}
					{:else if store.studioOpen}
						{@render studioPanel()}
					{:else if store.activityOpen}
						{@render activityPanel()}
					{/if}
				</aside>
			{/if}
		</div>

		<footer class="hq-dock">
			<div class="hq-roster" aria-label="Office agents">
				{#if snapshot.agents.length === 0}
					<span class="hq-sub">Waiting for your agents…</span>
				{:else}
					{#each snapshot.agents as agent (agent.id)}
						{@const meta = MOOD_META[agent.mood]}
						<button
							type="button"
							class={['hq-agent-chip', { selected: store.selectedId === agent.id }]}
							onclick={() => store.selectAgent(agent.id)}
							ondblclick={() => {
								store.focusAgent(agent.id);
								zoomToAgent(agent);
							}}
						>
							<span class="hq-swatch" style:background={agent.blueprint.accent}></span>
							<span class="hq-agent-name">{agent.name}</span>
							<span class="hq-chip-badge">{agent.blueprint.badge}</span>
							{#if agent.toolName}
								<span class="hq-chip-tool">{agent.toolName}</span>
							{/if}
							<span class={['hq-dot', meta.tone]} title={meta.label}></span>
						</button>
					{/each}
				{/if}
			</div>

			<div class="hq-dock-tools">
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
		</footer>
	{:else}
		<!-- Side-dock compact layout alongside Chat or Notes -->
		<div class="hq-side-scroll">
			<div class="hq-canvas-card">
				<div class="hq-side-canvas-box">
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
					{#if snapshot.agents.length === 0}
						<div class="hq-empty-side">
							<strong>No agents in HQ</strong>
							<span>Add teammates in Team or configure an AI provider.</span>
						</div>
					{/if}
				</div>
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
						<button type="button" class="hq-chip" onclick={cycleSkyMode}>
							{SKY_MODES.find((m) => m.id === snapshot.skyMode)?.label ?? 'Auto'}
						</button>
						<button
							type="button"
							class={['hq-chip', { active: store.sfxEnabled }]}
							aria-pressed={store.sfxEnabled}
							onclick={() => store.toggleSfx()}
						>
							SFX
						</button>
					</div>
				</div>
			</div>

			{#if snapshot.agents.length > 0}
				<div class="hq-roster" aria-label="Office agents">
					{#each snapshot.agents as agent (agent.id)}
						{@const meta = MOOD_META[agent.mood]}
						<button
							type="button"
							class={['hq-agent-chip', { selected: store.selectedId === agent.id }]}
							onclick={() => store.selectAgent(agent.id)}
						>
							<span class="hq-swatch" style:background={agent.blueprint.accent}></span>
							<span class="hq-agent-name">{agent.name}</span>
							<span class="hq-chip-badge">{agent.blueprint.badge}</span>
							<span class={['hq-dot', meta.tone]} title={meta.label}></span>
						</button>
					{/each}
				</div>
			{/if}

			{#if snapshot.selected}
				{@render inspectorPanel(snapshot.selected)}
			{/if}

			{#if store.studioOpen}
				{@render studioPanel()}
			{/if}

			{@render activityPanel()}
		</div>
	{/if}
</div>

<style>
	.hq {
		flex: 1;
		min-width: 0;
		min-height: 0;
		width: 100%;
		height: 100%;
		display: flex;
		flex-direction: column;
		background: var(--bg-primary);
		color: var(--text-main);
		font-size: 12.5px;
		box-sizing: border-box;
		overflow: hidden;
	}

	.hq.fullscreen {
		background: #0a0d16;
	}

	.hq-bar {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 7px 12px;
		border-bottom: 1px solid var(--rule);
		background: var(--bg-primary);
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
		font-size: 13.5px;
		font-weight: 700;
		letter-spacing: 0.04em;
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

	.hq-actions,
	.hq-zoom-group {
		display: flex;
		align-items: center;
		gap: 5px;
		flex-wrap: wrap;
	}

	.hq-btn {
		height: 27px;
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
		.hq-btn:hover:not(:disabled),
		.hq-chip:hover:not(:disabled),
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
	.hq-feed-row:focus-visible,
	.hq-tab:focus-visible,
	.hq-ticker-item:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 1px;
	}

	.hq-btn.active,
	.hq-btn.primary {
		background: var(--accent);
		color: var(--on-accent);
		border-color: transparent;
	}

	.hq-banner {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 7px 12px;
		border-bottom: 1px solid var(--rule);
		background: var(--bg-secondary);
	}

	.hq-banner.err {
		color: var(--danger);
	}

	/* --- Full-screen stage --------------------------------------------------- */
	.hq-stage {
		position: relative;
		flex: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		overflow: hidden;
		background: #0b0e18;
		user-select: none;
	}

	.hq-canvas-wrap {
		position: relative;
		flex: 0 0 auto;
		max-width: none;
		will-change: transform;
	}

	.hq-canvas {
		display: block;
		width: 100%;
		height: 100%;
		aspect-ratio: 16 / 9;
		image-rendering: pixelated;
		image-rendering: crisp-edges;
	}

	.hq-empty-overlay {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 20px;
		pointer-events: none;
	}

	.hq-empty-card {
		max-width: 440px;
		padding: 20px 24px;
		border-radius: 14px;
		border: 1px solid rgba(255, 255, 255, 0.14);
		background: rgba(12, 16, 28, 0.86);
		color: #f1f5f9;
		text-align: center;
		box-shadow: 0 12px 36px rgba(0, 0, 0, 0.45);
		pointer-events: auto;
	}

	.hq-empty-card h2 {
		margin: 0 0 8px;
		font-size: 16px;
		font-weight: 700;
		color: #ffffff;
	}

	.hq-empty-card p {
		margin: 0 0 8px;
		font-size: 13px;
		line-height: 1.5;
		color: #cbd5e1;
	}

	.hq-empty-card p:last-child {
		margin-bottom: 0;
	}

	.hq-empty-hint {
		font-size: 11.5px;
		color: #94a3b8;
	}

	.hq-empty-card code {
		font-family: var(--font-mono, monospace);
		font-variant-ligatures: none;
		font-size: 11px;
		padding: 1px 4px;
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.1);
		color: #67e8f9;
	}

	.hq-ticker {
		position: absolute;
		left: 12px;
		bottom: 12px;
		z-index: 4;
		display: flex;
		flex-direction: column;
		gap: 4px;
		max-width: min(440px, 65%);
		pointer-events: none;
	}

	.hq-ticker-item {
		pointer-events: auto;
		display: flex;
		align-items: baseline;
		gap: 6px;
		padding: 4px 8px;
		border-radius: 7px;
		border: 1px solid rgba(255, 255, 255, 0.12);
		border-left: 3px solid #74c0fc;
		background: rgba(10, 14, 24, 0.84);
		color: #f8fafc;
		font-size: 11.5px;
		text-align: left;
		cursor: pointer;
	}

	.hq-ticker-item.warn {
		border-left-color: #f59f00;
	}

	.hq-ticker-item.ok {
		border-left-color: #40c057;
	}

	.hq-ticker-item.err {
		border-left-color: #fa5252;
	}

	.hq-ticker-text {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: #e2e8f0;
	}

	.hq-drawer {
		position: absolute;
		top: 10px;
		right: 10px;
		bottom: 10px;
		z-index: 6;
		width: min(370px, calc(100% - 20px));
		overflow-y: auto;
		border-radius: 12px;
		box-shadow: 0 14px 40px rgba(0, 0, 0, 0.38);
	}

	.hq-dock {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 7px 12px;
		border-top: 1px solid var(--rule);
		background: var(--bg-primary);
		flex-wrap: wrap;
	}

	.hq-dock-tools {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
	}

	/* --- Side-dock compact layout ------------------------------------------- */
	.hq-side-scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 10px 10px 18px;
	}

	.hq-canvas-card {
		border-radius: 10px;
		border: 1px solid var(--rule);
		background: var(--bg-secondary);
		overflow: hidden;
	}

	.hq-side-canvas-box {
		position: relative;
		background: #0b0e18;
	}

	.hq-empty-side {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 4px;
		padding: 12px;
		text-align: center;
		background: rgba(10, 14, 24, 0.72);
		color: #f1f5f9;
		font-size: 12px;
		pointer-events: none;
	}

	.hq-empty-side span {
		font-size: 11px;
		color: #cbd5e1;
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

	/* --- Shared controls & cards -------------------------------------------- */
	.hq-themes,
	.hq-foot-tools,
	.hq-roster,
	.hq-pills,
	.hq-swatches,
	.hq-quick-actions,
	.hq-caps,
	.hq-head-right {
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

	.hq-chip-badge {
		font-family: var(--font-mono, monospace);
		font-size: 9.5px;
		font-weight: 700;
		letter-spacing: 0.03em;
		padding: 1px 4px;
		border-radius: 4px;
		background: var(--bg-primary);
		color: var(--text-muted);
	}

	.hq-chip-tool {
		font-family: var(--font-mono, monospace);
		font-size: 10px;
		color: var(--accent-ink);
	}

	.hq-badge {
		display: inline-block;
		margin-left: 5px;
		padding: 1px 5px;
		border-radius: 4px;
		font-family: var(--font-mono, monospace);
		font-size: 9.5px;
		font-weight: 700;
		color: #090d14;
		vertical-align: middle;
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
		padding: 11px 12px;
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
		min-width: 0;
	}

	.hq-title-stack {
		min-width: 0;
	}

	.hq-strong {
		font-weight: 600;
		color: var(--text-strong);
	}

	.hq-strong.sm {
		font-size: 12px;
	}

	.hq-role-desc {
		margin: 0;
		font-size: 12px;
		line-height: 1.4;
		color: var(--text-main);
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
		gap: 10px;
		flex-wrap: wrap;
		font-size: 11.5px;
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}

	.hq-cap {
		font-family: var(--font-mono, monospace);
		font-size: 10px;
		padding: 1px 5px;
		border-radius: 4px;
		background: var(--bg-primary);
		border: 1px solid var(--rule);
		color: var(--text-muted);
	}

	.hq-cap.app {
		color: var(--accent-ink);
		border-color: var(--accent);
	}

	.hq-tabs {
		display: flex;
		gap: 4px;
		padding-top: 4px;
		border-top: 1px solid var(--rule);
	}

	.hq-tab {
		flex: 1;
		height: 26px;
		border-radius: 6px;
		border: 1px solid var(--rule);
		background: var(--bg-primary);
		color: var(--text-muted);
		font-size: 11.5px;
		font-weight: 500;
		cursor: pointer;
	}

	.hq-tab.active {
		background: var(--accent-soft);
		color: var(--accent-ink);
		border-color: var(--accent);
		font-weight: 600;
	}

	.hq-customize,
	.hq-code-editor {
		display: flex;
		flex-direction: column;
		gap: 7px;
	}

	.hq-code-editor code {
		font-family: var(--font-mono, monospace);
		font-variant-ligatures: none;
		font-size: 10.5px;
	}

	.hq-code-area {
		width: 100%;
		box-sizing: border-box;
		padding: 8px;
		border-radius: 7px;
		border: 1px solid var(--rule);
		background: var(--bg-primary);
		color: var(--text-main);
		font-family: var(--font-mono, monospace);
		font-variant-ligatures: none;
		font-size: 11.5px;
		line-height: 1.45;
		resize: vertical;
	}

	.hq-code-err {
		margin: 0;
		font-size: 11.5px;
		color: var(--danger);
	}

	.hq-row {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		flex-wrap: wrap;
	}

	.hq-row .hq-label {
		min-width: 48px;
		padding-top: 4px;
	}

	.hq-color {
		width: 19px;
		height: 19px;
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
	.hq-inline input {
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

	.hq-ticker-item .hq-feed-agent {
		color: #ffffff;
	}

	.hq-ticker-item .hq-feed-time {
		color: #94a3b8;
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
