<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import type { Snippet } from 'svelte';

	let {
		open,
		title,
		elevated = false,
		onClose,
		children
	}: {
		open: boolean;
		title: string;
		/** Raises z-index so a picker sheet stacks above a form sheet. */
		elevated?: boolean;
		onClose: () => void;
		children: Snippet;
	} = $props();

	let sheetRoot = $state<HTMLDivElement | null>(null);
	let dragging = $state(false);
	let dragY = $state(0);
	let startY = 0;
	let startTime = 0;
	let activePointerId = -1;
	let scrimPressed = false;

	function handleWindowKeydown(event: KeyboardEvent): void {
		if (!open || event.defaultPrevented || event.key !== 'Escape') return;
		if (!sheetRoot || sheetRoot.closest('[inert]') || sheetRoot.getClientRects().length === 0)
			return;
		event.preventDefault();
		onClose();
	}

	function handleScrimPointerDown(): void {
		scrimPressed = true;
	}

	function handleScrimClick(): void {
		if (!scrimPressed) return;
		scrimPressed = false;
		onClose();
	}

	function attachDrag(el: HTMLDivElement): () => void {
		const onDown = (event: PointerEvent) => {
			if (event.button !== 0 && event.pointerType === 'mouse') return;
			const target = event.target as HTMLElement | null;
			if (target?.closest('button, input, select, textarea, a')) return;
			el.setPointerCapture?.(event.pointerId);
			activePointerId = event.pointerId;
			startY = event.clientY;
			startTime = performance.now();
			dragging = true;
			dragY = 0;
		};
		const onMove = (event: PointerEvent) => {
			if (!dragging || event.pointerId !== activePointerId) return;
			const dy = event.clientY - startY;
			dragY = dy > 0 ? dy : 0;
		};
		const onUp = (event: PointerEvent) => {
			if (!dragging || event.pointerId !== activePointerId) return;
			const dy = Math.max(0, event.clientY - startY);
			const dt = Math.max(1, performance.now() - startTime);
			const velocity = dy / dt;
			dragging = false;
			activePointerId = -1;
			if (dy > 80 || (dy > 24 && velocity > 0.45)) {
				dragY = 0;
				onClose();
			} else {
				dragY = 0;
			}
		};
		const onCancel = (event: PointerEvent) => {
			if (!dragging || event.pointerId !== activePointerId) return;
			dragging = false;
			activePointerId = -1;
			dragY = 0;
		};

		el.addEventListener('pointerdown', onDown);
		el.addEventListener('pointermove', onMove);
		el.addEventListener('pointerup', onUp);
		el.addEventListener('pointercancel', onCancel);
		return () => {
			el.removeEventListener('pointerdown', onDown);
			el.removeEventListener('pointermove', onMove);
			el.removeEventListener('pointerup', onUp);
			el.removeEventListener('pointercancel', onCancel);
		};
	}
</script>

<svelte:window onkeydown={handleWindowKeydown} />

{#if open}
	<div class={['sheet-root', { elevated }]} bind:this={sheetRoot}>
		<button
			type="button"
			class="scrim"
			aria-label="Close {title}"
			tabindex="-1"
			onpointerdown={handleScrimPointerDown}
			onclick={handleScrimClick}
		></button>

		<div
			class={['sheet-panel', { dragging }]}
			role="dialog"
			aria-modal="true"
			aria-label={title}
			style:transform={dragY > 0 ? `translate3d(0, ${dragY}px, 0)` : undefined}
		>
			<div class="sheet-head" {@attach attachDrag}>
				<div class="sheet-handle" aria-hidden="true"></div>
				<div class="sheet-bar">
					<h2 class="sheet-title">{title}</h2>
					<button type="button" class="sheet-close" aria-label="Close {title}" onclick={onClose}>
						<X size={18} strokeWidth={1.9} />
					</button>
				</div>
			</div>

			<div class="sheet-body">
				{@render children()}
			</div>
		</div>
	</div>
{/if}

<style>
	.sheet-root {
		position: fixed;
		inset: 0;
		z-index: 30;
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		align-items: center;
	}

	.sheet-root.elevated {
		z-index: 40;
	}

	.scrim {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		padding: 0;
		border: 0;
		background: rgba(0, 0, 0, 0.36);
		cursor: default;
		animation: sheet-scrim-in var(--dur-sheet, 280ms) var(--ease-out, ease);
	}

	.sheet-panel {
		position: relative;
		z-index: 1;
		width: min(560px, 100%);
		max-height: 92vh;
		max-height: 92dvh;
		background: var(--bg-secondary);
		color: var(--text-main);
		border-radius: var(--sheet-radius, 18px) var(--sheet-radius, 18px) 0 0;
		box-shadow: var(--shadow-pane, 0 -6px 24px rgba(0, 0, 0, 0.16));
		display: flex;
		flex-direction: column;
		overflow: hidden;
		animation: sheet-slide-up var(--dur-sheet, 280ms)
			var(--ease-drawer, cubic-bezier(0.32, 0.72, 0, 1));
		transition: transform var(--dur-sheet, 280ms) var(--ease-drawer, cubic-bezier(0.32, 0.72, 0, 1));
	}

	.sheet-panel.dragging {
		transition: none;
	}

	.sheet-head {
		padding: 8px 14px 6px;
		display: flex;
		flex-direction: column;
		gap: 4px;
		touch-action: none;
		user-select: none;
		flex-shrink: 0;
	}

	.sheet-handle {
		width: 38px;
		height: 4px;
		border-radius: 999px;
		background: var(--rule, rgba(128, 128, 128, 0.45));
		margin: 0 auto 2px;
	}

	.sheet-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.sheet-title {
		margin: 0;
		font-size: 16px;
		font-weight: 700;
		color: var(--text-strong, var(--text-main));
	}

	.sheet-close {
		width: var(--btn-h, 36px);
		height: var(--btn-h, 36px);
		display: grid;
		place-items: center;
		border: 0;
		border-radius: var(--btn-radius, 9px);
		background: transparent;
		color: var(--text-muted, var(--text-main));
		cursor: pointer;
		transition:
			background-color var(--dur-fast, 120ms) var(--ease-out, ease),
			transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	@media (hover: hover) {
		.sheet-close:hover {
			background: var(--bg-hover, rgba(0, 0, 0, 0.05));
		}
	}

	.sheet-close:active {
		transform: scale(var(--press-icon, 0.94));
	}

	.sheet-close:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 2px;
	}

	.sheet-body {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		-webkit-overflow-scrolling: touch;
		padding: 4px 16px calc(16px + env(safe-area-inset-bottom, 0px));
	}

	:global(html[data-touch]) .sheet-close {
		width: var(--tap, 44px);
		height: var(--tap, 44px);
	}

	@keyframes sheet-scrim-in {
		from {
			opacity: 0;
		}
		to {
			opacity: 1;
		}
	}

	@keyframes sheet-slide-up {
		from {
			transform: translate3d(0, 100%, 0);
		}
		to {
			transform: translate3d(0, 0, 0);
		}
	}
</style>
