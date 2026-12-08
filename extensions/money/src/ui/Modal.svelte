<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import { onDestroy, untrack, type Snippet } from 'svelte';
	import type { ExtensionHost } from '../host';
	import Sheet from './Sheet.svelte';

	/** A dialog on desktop, a bottom sheet on phones and tablets (Back closes either). */
	let {
		host,
		title,
		sheet,
		wide = false,
		onClose,
		children
	}: {
		host: ExtensionHost;
		title: string;
		sheet: boolean;
		wide?: boolean;
		onClose: () => void;
		children: Snippet;
	} = $props();

	let dialogRoot = $state<HTMLDivElement | null>(null);

	const offBack = untrack(() => host).ui.onBack(() => {
		onClose();
		return true;
	});
	onDestroy(() => offBack());

	function onWindowKeydown(event: KeyboardEvent): void {
		if (sheet || event.defaultPrevented || event.key !== 'Escape') return;
		if (!dialogRoot || dialogRoot.closest('[inert]') || dialogRoot.getClientRects().length === 0)
			return;
		event.preventDefault();
		onClose();
	}
</script>

<svelte:window onkeydown={onWindowKeydown} />

{#if sheet}
	<Sheet open={true} {title} {onClose}>
		<div class="modal">{@render children()}</div>
	</Sheet>
{:else}
	<div class="dialog-root" bind:this={dialogRoot}>
		<button type="button" class="scrim" aria-label="Close {title}" tabindex="-1" onclick={onClose}
		></button>
		<div class={['dialog', { wide }]} role="dialog" aria-modal="true" aria-label={title}>
			<div class="dialog-head">
				<h2 class="dialog-title">{title}</h2>
				<button type="button" class="icon-btn" aria-label="Close {title}" onclick={onClose}>
					<X size={18} strokeWidth={1.9} />
				</button>
			</div>
			<div class="dialog-body modal">
				{@render children()}
			</div>
		</div>
	</div>
{/if}

<style>
	.dialog-root {
		position: fixed;
		inset: 0;
		z-index: 30;
		display: grid;
		place-items: center;
		padding: 16px;
	}

	.scrim {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		padding: 0;
		border: 0;
		background: rgba(0, 0, 0, 0.32);
		cursor: default;
		animation: modal-fade var(--dur-pop, 180ms) var(--ease-out, ease);
	}

	.dialog {
		position: relative;
		z-index: 1;
		display: flex;
		flex-direction: column;
		width: min(420px, 100%);
		max-height: calc(100vh - 32px);
		padding: 16px 18px 18px;
		box-sizing: border-box;
		border-radius: var(--dialog-radius, 14px);
		background: var(--bg-secondary);
		color: var(--text-main);
		box-shadow: var(--shadow-pane, 0 8px 32px rgba(0, 0, 0, 0.22));
		animation: modal-pop var(--dur-pop, 180ms) var(--ease-out, ease);
	}

	.dialog.wide {
		width: min(760px, 100%);
	}

	.dialog-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 8px;
	}

	.dialog-body {
		min-height: 0;
		overflow: auto;
	}

	.dialog-title {
		margin: 0;
		font-size: 16px;
		font-weight: 700;
		color: var(--text-strong, var(--text-main));
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.icon-btn {
		width: var(--btn-h, 36px);
		height: var(--btn-h, 36px);
		display: grid;
		place-items: center;
		background: transparent;
		color: var(--text-muted, var(--text-main));
		border: 0;
		border-radius: var(--btn-radius, 9px);
		cursor: pointer;
		transition: background-color var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	@media (hover: hover) {
		.icon-btn:hover {
			background: var(--bg-hover, rgba(0, 0, 0, 0.05));
		}
	}

	.icon-btn:active {
		transform: scale(var(--press-icon, 0.94));
	}

	.icon-btn:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 2px;
	}

	/* Shared by the dialogs' content (Export, Import). */
	.modal,
	.modal :global(.stack) {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.modal :global(.hint) {
		margin: 0;
		font-size: 13px;
		color: var(--text-muted, var(--text-main));
	}

	.modal :global(.error) {
		margin: 0;
		font-size: 13px;
		color: var(--danger, #c23b2b);
	}

	.modal :global(.label) {
		padding: 0;
		font-size: 12.5px;
		font-weight: 600;
		color: var(--text-muted, var(--text-main));
	}

	.modal :global(.check) {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: var(--btn-h, 36px);
		font-size: 14px;
		cursor: pointer;
	}

	.modal :global(input[type='checkbox']),
	.modal :global(input[type='radio']) {
		accent-color: var(--accent);
		width: 17px;
		height: 17px;
		margin: 0;
		flex: none;
	}

	.modal :global(select),
	.modal :global(input[type='number']) {
		font: inherit;
		font-size: 14px;
		color: var(--text-strong, var(--text-main));
		background: var(--bg-primary);
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.3));
		border-radius: var(--btn-radius, 9px);
		min-height: var(--btn-h, 36px);
		padding: 0 10px;
		box-sizing: border-box;
		width: 100%;
		min-width: 0;
	}

	.modal :global(.actions) {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}

	.modal :global(.btn) {
		font: inherit;
		font-size: 14px;
		font-weight: 600;
		min-height: var(--btn-h, 36px);
		padding: 0 14px;
		border-radius: var(--btn-radius, 9px);
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.35));
		background: transparent;
		color: var(--text-main);
		cursor: pointer;
		transition: background-color var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.modal :global(.btn.primary) {
		border-color: transparent;
		background: var(--accent);
		color: var(--on-accent, #ffffff);
	}

	@media (hover: hover) {
		.modal :global(.btn.primary:hover:not(:disabled)) {
			filter: brightness(0.95);
		}
		.modal :global(.btn:not(.primary):hover) {
			background: var(--bg-hover, rgba(0, 0, 0, 0.05));
		}
	}

	.modal :global(.btn:active:not(:disabled)) {
		transform: scale(var(--press, 0.97));
	}

	.modal :global(.btn:disabled) {
		opacity: 0.55;
		cursor: not-allowed;
	}

	.modal :global(:focus-visible) {
		outline: 2px solid var(--focus-ring);
		outline-offset: 1px;
	}

	:global(html[data-touch]) .modal :global(select),
	:global(html[data-touch]) .modal :global(input[type='number']) {
		min-height: var(--tap, 44px);
	}

	:global(html[data-touch]) .modal :global(.actions .btn) {
		min-height: var(--btn-h-sheet, 50px);
		flex: 1;
	}

	@keyframes modal-fade {
		from {
			opacity: 0;
		}
	}

	@keyframes modal-pop {
		from {
			opacity: 0;
			transform: translate3d(0, 6px, 0);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.scrim,
		.dialog {
			animation: none;
		}
	}

	:global(html[data-motion='off']) .scrim,
	:global(html[data-motion='off']) .dialog {
		animation: none;
	}
</style>
