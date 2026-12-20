<script lang="ts" module>
	// marp-core is its own lazy chunk, loaded the first time a Slides tab opens.
	let marpModule: Promise<typeof import('@marp-team/marp-core')> | undefined;
	const loadMarp = () => (marpModule ??= import('@marp-team/marp-core'));

	// Inside the shadow root, after Marp's own CSS: one slide at a time, fitted to the pane.
	const STAGE_CSS = `
		:host { display: block; }
		div.marpit > svg[data-marpit-svg] { display: block; width: 100%; height: auto; max-height: 100%; }
		div.marpit > svg[data-marpit-svg][hidden] { display: none; }
		:host(.presenting) div.marpit { width: 100%; }
		:host(.presenting) svg[data-marpit-svg] { max-height: calc(100vh - 80px); }
	`;
</script>

<script lang="ts">
	import Icon from '../components/Icon.svelte';
	import type { DocumentContext } from '../extensions/registry';

	let { document }: { document: DocumentContext } = $props();

	let container = $state<HTMLDivElement>();
	let index = $state(0);
	let total = $state(0);
	let ready = $state(false);
	let error = $state('');
	let presenting = $state(false);
	const shown = $derived(Math.max(0, Math.min(index, total - 1)));

	let rendered = false;
	let root: ShadowRoot | undefined;

	function show(): void {
		root?.querySelectorAll('svg[data-marpit-svg]').forEach((svg, i) => {
			svg.toggleAttribute('hidden', i !== shown);
		});
	}

	/** Renders the note into a shadow root (Marp's CSS stays inside), debounced 300 ms after the first time. */
	function stage(el: HTMLElement) {
		const content = document.content;
		root = el.shadowRoot ?? el.attachShadow({ mode: 'open' });
		const target = root;
		let cancelled = false;
		const timer = setTimeout(
			async () => {
				try {
					const { Marp } = await loadMarp();
					if (cancelled) return;
					const { html, css } = new Marp({ html: false, script: false }).render(content);
					target.innerHTML = `<style>${css}${STAGE_CSS}</style>${html}`;
					total = target.querySelectorAll('svg[data-marpit-svg]').length;
					error = '';
					ready = true;
					show();
				} catch (e) {
					if (!cancelled) error = e instanceof Error ? e.message : String(e);
				}
			},
			rendered ? 300 : 0
		);
		rendered = true;
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}

	/** Keeps the visible slide in step with the counter. */
	function current(): void {
		void shown;
		void total;
		show();
	}

	function go(step: number): void {
		index = Math.max(0, Math.min(shown + step, total - 1));
		// At either end the pressed button turns disabled and would drop focus (and ←/→) to <body>.
		if (index <= 0 || index >= total - 1) container?.focus();
	}

	function onkeydown(e: KeyboardEvent): void {
		if (e.key === 'ArrowRight' || e.key === 'PageDown') go(1);
		else if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(-1);
		else return;
		e.preventDefault();
	}

	async function present(): Promise<void> {
		if (!container) return;
		if (container.ownerDocument.fullscreenElement) await container.ownerDocument.exitFullscreen();
		else await container.requestFullscreen().catch(() => {});
		container.focus();
	}

	/** Presenting: a tap on the right half goes forward, on the left half back. */
	function onStageClick(e: MouseEvent): void {
		if (!presenting) return;
		const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
		go(e.clientX - box.left >= box.width / 2 ? 1 : -1);
	}
</script>

<!-- ←/→ step slides while the deck has focus (it takes focus on Present). -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	class={['marp', { presenting }]}
	bind:this={container}
	tabindex="-1"
	role="region"
	aria-label="Slides"
	{onkeydown}
	onfullscreenchange={() => (presenting = container?.ownerDocument.fullscreenElement === container)}
>
	<div class="bar">
		<button class="icon" aria-label="Previous slide" disabled={shown <= 0} onclick={() => go(-1)}
			><Icon name="back" /></button
		>
		<span class="count" aria-live="polite">{ready && total ? `${shown + 1} / ${total}` : ''}</span>
		<button class="icon" aria-label="Next slide" disabled={shown >= total - 1} onclick={() => go(1)}
			><Icon name="chevron" /></button
		>
		<button class="present" aria-pressed={presenting} onclick={present}
			><Icon name="present" /> {presenting ? 'Exit' : 'Present'}</button
		>
	</div>
	{#if error}
		<p role="alert" class="note">These slides could not render: {error}</p>
	{:else if !ready}
		<p class="note">Rendering slides…</p>
	{/if}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class={['stage', { presenting }]}
		{@attach stage}
		{@attach current}
		onclick={onStageClick}
	></div>
</div>

<style>
	.marp {
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-height: 100%;
		outline: none;
	}
	.marp.presenting {
		background: var(--stage-bg);
		justify-content: center;
		padding: 12px;
	}
	.bar {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.count {
		min-width: 4.5em;
		text-align: center;
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}
	button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		height: var(--btn-h);
		min-width: var(--btn-h);
		padding: 0 10px;
		font: inherit;
		color: var(--text);
		background: transparent;
		border: 1px solid var(--rule);
		border-radius: var(--btn-radius);
		cursor: pointer;
		transition: transform var(--dur-fast) var(--ease-out);
	}
	button.icon {
		padding: 0;
	}
	button.present {
		margin-inline-start: auto;
	}
	button:active:not(:disabled) {
		transform: scale(var(--press));
	}
	button.icon:active:not(:disabled) {
		transform: scale(var(--press-icon));
	}
	button:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}
	@media (hover: hover) {
		button:hover:not(:disabled) {
			background: var(--bg-hover);
		}
	}
	:global(html[data-touch]) button {
		height: var(--tap);
		min-width: var(--tap);
	}
	.presenting .bar {
		opacity: 0.7;
	}
	.presenting .bar button,
	.presenting .count {
		color: var(--stage-fg);
		border-color: var(--stage-border);
	}
	.note {
		margin: 0;
		color: var(--text-muted);
	}
	.stage {
		min-height: 0;
	}
	.presenting .stage {
		flex: 1;
		display: flex;
		align-items: center;
		cursor: pointer;
	}
</style>
