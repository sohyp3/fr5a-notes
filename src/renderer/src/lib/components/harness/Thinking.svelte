<script lang="ts">
	import { slide } from 'svelte/transition';
	import Icon from '../Icon.svelte';
	import { ms } from '../../motion';

	/**
	 * The one "working" look of the AI pane. Without `text` it's the waiting
	 * label (sent, nothing back yet). With `text` it's the model's reasoning:
	 * open and following the stream while it thinks, folded to "Thought for Ns"
	 * once the answer starts (unless the reader opened or closed it).
	 */
	let {
		text = '',
		active = true,
		thoughtMs
	}: { text?: string; active?: boolean; thoughtMs?: number } = $props();

	/** The reader's own choice; null = follow `active`. */
	let chosen = $state<boolean | null>(null);
	const open = $derived(chosen ?? active);

	const label = $derived.by(() => {
		if (active) return 'Thinking';
		if (thoughtMs === undefined) return 'Thoughts';
		const s = Math.round(thoughtMs / 1000);
		return s < 2 ? 'Thought for a moment' : `Thought for ${s}s`;
	});

	/** Keeps the newest reasoning in view while it streams (until the reader scrolls up). */
	function follow(node: HTMLElement) {
		let stuck = true;
		const onscroll = () => {
			stuck = node.scrollHeight - node.scrollTop - node.clientHeight < 24;
		};
		node.addEventListener('scroll', onscroll, { passive: true });
		const ro = new MutationObserver(() => {
			if (stuck && active) node.scrollTop = node.scrollHeight;
		});
		ro.observe(node, { childList: true, characterData: true, subtree: true });
		node.scrollTop = node.scrollHeight;
		return () => {
			node.removeEventListener('scroll', onscroll);
			ro.disconnect();
		};
	}
</script>

{#if !text}
	<div class="thinking" role="status">
		<Icon name="ai" size={14} />
		<span class="shimmer">Thinking</span>
	</div>
{:else}
	<div class="reasoning">
		<button
			class="thinking head"
			aria-expanded={open}
			onclick={() => (chosen = !open)}
			title={open ? 'Hide reasoning' : 'Show reasoning'}
		>
			<Icon name="ai" size={14} />
			<span class={{ shimmer: active }}>{label}</span>
			<span class={['chev', { open }]}><Icon name="chevron" size={13} /></span>
		</button>
		{#if open}
			<div class={['body', { live: active }]} transition:slide={{ duration: ms.pop }}>
				<p dir="auto" {@attach follow}>{text}</p>
			</div>
		{/if}
	</div>
{/if}

<style>
	.thinking {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 24px;
		padding: 0 2px;
		color: var(--text-faint);
		font-size: 13px;
	}
	.thinking :global(svg) {
		flex: 0 0 auto;
		color: var(--accent);
	}
	/* A light sweep across the label: the only motion, cheap on a short span. */
	.shimmer {
		background: linear-gradient(
				90deg,
				var(--text-faint) 0%,
				var(--text-faint) 35%,
				var(--text-strong) 50%,
				var(--text-faint) 65%,
				var(--text-faint) 100%
			)
			0 0 / 300% 100%;
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
		animation: shimmer var(--dur-shimmer) linear infinite;
	}
	.head {
		border-radius: 7px;
		padding: 0 6px 0 2px;
		transition: color var(--dur-fast) ease;
	}
	:global(html[data-touch]) .head {
		min-height: var(--tap);
	}
	@media (hover: hover) {
		.head:hover {
			color: var(--text-muted);
		}
	}
	.chev {
		display: inline-flex;
		color: var(--text-faint);
		transition: transform var(--dur-pop) var(--ease-out);
	}
	.chev.open {
		transform: rotate(90deg);
	}
	.body {
		margin: 2px 0 6px 8px;
		padding-inline-start: 12px;
		border-inline-start: 2px solid var(--table-line);
	}
	.body p {
		margin: 0;
		max-height: 220px;
		overflow-y: auto;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		color: var(--text-muted);
		font-size: 12.5px;
		line-height: 1.55;
		user-select: text;
	}
	/* While it streams: a short window onto the newest lines, older ones fading out. */
	.body.live p {
		max-height: 7.75em;
		-webkit-mask-image: linear-gradient(to bottom, transparent 0, var(--mask-solid) 2.4em);
		mask-image: linear-gradient(to bottom, transparent 0, var(--mask-solid) 2.4em);
	}
	@keyframes shimmer {
		from {
			background-position: 100% 0;
		}
		to {
			background-position: 0 0;
		}
	}
</style>
