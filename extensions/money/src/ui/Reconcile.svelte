<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import X from '@lucide/svelte/icons/x';
	import { onDestroy, untrack } from 'svelte';
	import type { ExtensionHost } from '../host';
	import { formatAmount, parseAmount } from '../ledger/amount';
	import { isValidDate } from '../ledger/ops';
	import type { Account } from '../ledger/state';
	import type { MoneyStore } from '../store.svelte';
	import Sheet from './Sheet.svelte';

	let {
		store,
		host,
		account,
		onClose,
		onDone
	}: {
		store: MoneyStore;
		host: ExtensionHost;
		account: Account;
		onClose: () => void;
		/** Called after the ops are committed, with the signed difference adjusted. */
		onDone: (diff: number) => void;
	} = $props();

	function localToday(): string {
		const d = new Date();
		const y = String(d.getFullYear()).padStart(4, '0');
		const m = String(d.getMonth() + 1).padStart(2, '0');
		const day = String(d.getDate()).padStart(2, '0');
		return `${y}-${m}-${day}`;
	}

	let amountText = $state('');
	let date = $state(localToday());
	let error = $state('');

	const isSheet = $derived(store.layout === 'phone' || store.layout === 'tablet');
	const liability = $derived(account.kind === 'liability');
	const cur = $derived(account.currency);
	const validDate = $derived(isValidDate(date));
	const appBalance = $derived(store.balanceOf(account.id, validDate ? date : undefined));
	const last = $derived(store.lastReconOf(account.id));
	const title = $derived(`Reconcile ${account.name}`);

	/**
	 * The real balance typed, as a signed account balance in minor units. A leading minus
	 * is allowed (an overdraft, or a card in credit); a liability's field is the amount owed,
	 * so it is negated.
	 */
	const actual = $derived.by((): number | null => {
		let text = amountText.trim();
		let neg = false;
		if (text[0] === '-' || text[0] === '−') {
			neg = true;
			text = text.slice(1).trim();
		}
		const minor = parseAmount(text, cur);
		if (minor === null || minor < 0) return null;
		const signed = neg ? -minor : minor;
		return liability ? -signed : signed;
	});
	const diff = $derived(actual === null ? null : actual - appBalance);

	const extHost = untrack(() => host);
	const offBack = extHost.ui.onBack(() => {
		onClose();
		return true;
	});
	onDestroy(() => offBack());

	function shown(minor: number): string {
		return formatAmount(liability ? -minor : minor, cur);
	}

	function focusFirst(el: HTMLInputElement): void {
		// Touch: don't raise the keyboard over the sheet before the user taps the field.
		if (!store.touch) el.focus();
	}

	function submit(event: SubmitEvent): void {
		event.preventDefault();
		error = '';
		if (actual === null) {
			error = liability ? 'Type the amount you owe' : 'Type the real balance';
			return;
		}
		if (!validDate) {
			error = 'Use a date like 2026-01-31';
			return;
		}
		try {
			const adjusted = store.reconcile(account.id, actual, date);
			onDone(adjusted);
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		}
	}

	function onWindowKeydown(event: KeyboardEvent): void {
		if (isSheet || event.defaultPrevented) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			onClose();
		}
	}
</script>

<svelte:window onkeydown={onWindowKeydown} />

{#snippet body()}
	<form class="recon" onsubmit={submit} aria-label={title}>
		<div class="facts">
			<div class="fact">
				<span class="fact-label">{liability ? 'Owed in the app' : 'Balance in the app'}</span>
				<span class="fact-value" data-testid="recon-app-balance">{shown(appBalance)}</span>
			</div>
			<p class="last">
				{#if last}
					Last reconciled {last.date} at {shown(last.balance)}
				{:else}
					Never reconciled
				{/if}
			</p>
		</div>

		<label class="field">
			<span class="field-label">{liability ? 'Real amount owed' : 'Real balance'}</span>
			<input
				type="text"
				inputmode="decimal"
				autocomplete="off"
				placeholder={formatAmount(0, cur)}
				bind:value={amountText}
				{@attach focusFirst}
			/>
		</label>

		<label class="field">
			<span class="field-label">Date</span>
			<input type="date" bind:value={date} required />
		</label>

		<p class={['diff', { ok: diff === 0 }]} role="status" aria-live="polite">
			{#if diff === null}
				<span class="muted">
					{liability ? 'Type what the card statement says you owe.' : 'Type what your bank shows.'}
				</span>
			{:else if diff === 0}
				<Check size={16} strokeWidth={2.2} aria-hidden="true" />
				<span>Matches</span>
			{:else}
				<span>Difference: {formatAmount(diff, cur, { sign: true })}</span>
			{/if}
		</p>

		{#if error}
			<p class="error" role="alert">{error}</p>
		{/if}

		<div class="actions">
			<button type="button" class="btn secondary" onclick={onClose}>Cancel</button>
			<button type="submit" class="btn primary" disabled={actual === null || !validDate}>
				Reconcile
			</button>
		</div>
	</form>
{/snippet}

{#if isSheet}
	<Sheet open={true} {title} {onClose}>
		{@render body()}
	</Sheet>
{:else}
	<div class="dialog-root">
		<button type="button" class="scrim" aria-label="Close {title}" tabindex="-1" onclick={onClose}
		></button>
		<div class="dialog" role="dialog" aria-modal="true" aria-label={title}>
			<div class="dialog-head">
				<h2 class="dialog-title">{title}</h2>
				<button type="button" class="icon-btn" aria-label="Close {title}" onclick={onClose}>
					<X size={18} strokeWidth={1.9} />
				</button>
			</div>
			{@render body()}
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
		animation: recon-fade var(--dur-pop, 180ms) var(--ease-out, ease);
	}

	.dialog {
		position: relative;
		z-index: 1;
		width: min(400px, 100%);
		padding: 16px 18px 18px;
		border-radius: var(--dialog-radius, 14px);
		background: var(--bg-secondary);
		color: var(--text-main);
		box-shadow: var(--shadow-pane, 0 8px 32px rgba(0, 0, 0, 0.22));
		animation: recon-pop var(--dur-pop, 180ms) var(--ease-out, ease);
	}

	.dialog-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 8px;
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

	.recon {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.facts {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.fact {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
	}

	.fact-label,
	.field-label {
		font-size: 12.5px;
		font-weight: 600;
		color: var(--text-muted, var(--text-main));
	}

	.fact-value {
		font-size: 20px;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		color: var(--text-strong, var(--text-main));
	}

	.last {
		margin: 0;
		font-size: 12.5px;
		color: var(--text-faint, var(--text-muted, var(--text-main)));
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	input {
		font: inherit;
		font-size: 14.5px;
		color: var(--text-strong, var(--text-main));
		background: var(--bg-primary);
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.3));
		border-radius: var(--btn-radius, 9px);
		min-height: var(--btn-h, 36px);
		padding: 0 12px;
		box-sizing: border-box;
		width: 100%;
	}

	input[inputmode='decimal'] {
		font-variant-numeric: tabular-nums;
	}

	input:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 0;
	}

	.diff {
		margin: 0;
		min-height: 22px;
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 14px;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		color: var(--text-strong, var(--text-main));
	}

	.diff.ok {
		color: var(--add-fg, var(--ok, #23703c));
	}

	.muted {
		font-weight: 400;
		font-size: 13px;
		color: var(--text-muted, var(--text-main));
	}

	.error {
		margin: 0;
		font-size: 13px;
		color: var(--danger, #c23b2b);
	}

	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}

	.btn {
		font: inherit;
		font-size: 14px;
		font-weight: 600;
		min-height: var(--btn-h, 36px);
		padding: 0 14px;
		border-radius: var(--btn-radius, 9px);
		border: 1px solid transparent;
		cursor: pointer;
		transition:
			background-color var(--dur-fast, 120ms) var(--ease-out, ease),
			transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.btn.primary {
		background: var(--accent);
		color: var(--on-accent, #ffffff);
	}

	.btn.secondary {
		background: transparent;
		color: var(--text-main);
		border-color: var(--table-line, rgba(128, 128, 128, 0.35));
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
		transition:
			background-color var(--dur-fast, 120ms) var(--ease-out, ease),
			transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	@media (hover: hover) {
		.btn.primary:hover:not(:disabled) {
			filter: brightness(0.95);
		}
		.btn.secondary:hover,
		.icon-btn:hover {
			background: var(--bg-hover, rgba(0, 0, 0, 0.05));
		}
	}

	.btn:active:not(:disabled) {
		transform: scale(var(--press, 0.97));
	}

	.icon-btn:active {
		transform: scale(var(--press-icon, 0.94));
	}

	.btn:focus-visible,
	.icon-btn:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 2px;
	}

	.btn:disabled {
		opacity: 0.55;
		cursor: not-allowed;
	}

	:global(html[data-touch]) .recon input,
	:global(html[data-touch]) .recon .btn {
		min-height: var(--tap, 44px);
	}

	:global(html[data-touch]) .recon .actions .btn {
		min-height: var(--btn-h-sheet, 50px);
		flex: 1;
	}

	@keyframes recon-fade {
		from {
			opacity: 0;
		}
	}

	@keyframes recon-pop {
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
