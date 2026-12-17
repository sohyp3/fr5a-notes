<script lang="ts">
	import { untrack } from 'svelte';
	import type { ExtensionHost } from '../host';
	import { parseAmount, toDecimal } from '../ledger/amount';
	import { budgetData, validateBudget } from '../ledger/budgets';
	import type { BudgetData } from '../ledger/ops';
	import type { Budget } from '../ledger/state';
	import type { MoneyStore } from '../store.svelte';
	import Modal from './Modal.svelte';

	let {
		store,
		host,
		budget,
		preset = [],
		onClose
	}: {
		store: MoneyStore;
		host: ExtensionHost;
		/** The budget to edit, or `null` for a new one. */
		budget: Budget | null;
		/** Categories a new budget starts with. */
		preset?: string[];
		onClose: () => void;
	} = $props();

	const initial = untrack(() => budget);
	const currency = untrack(() => initial?.currency ?? store.currency);

	let name = $state(
		initial?.name ??
			untrack(() =>
				preset.length === 1 ? (store.ledger.categories.get(preset[0])?.name ?? '') : ''
			)
	);
	let amountText = $state(initial ? toDecimal(initial.amount, initial.currency) : '');
	let picked = $state<string[]>(initial ? [...initial.categories] : untrack(() => [...preset]));
	let paced = $state(initial?.paced ?? true);
	let error = $state<string | null>(null);

	const sheet = $derived(store.layout !== 'desktop');
	/** Expense categories, plus any archived one the budget already covers. */
	const choices = $derived(
		[...store.ledger.categories.values()]
			.filter((c) => c.kind === 'expense' && (!c.archived || picked.includes(c.id)))
			.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
	);

	function toggle(id: string): void {
		picked = picked.includes(id) ? picked.filter((c) => c !== id) : [...picked, id];
	}

	function save(event: SubmitEvent): void {
		event.preventDefault();
		const amount = parseAmount(amountText, currency);
		const problem = validateBudget(store.ledger, { name, categories: picked, amount }, initial?.id);
		if (problem || amount === null) {
			error = problem ?? 'Amount must be greater than zero';
			return;
		}
		const current = initial ? store.ledger.budgets.get(initial.id) : undefined;
		const data: BudgetData = {
			...(current ? budgetData(current) : {}),
			name: name.trim(),
			categories: picked,
			amount: toDecimal(amount, currency),
			currency
		};
		if (paced) delete data.paced;
		else data.paced = false;
		if (current) store.editBudget(current.id, data);
		else store.addBudget(data);
		host.ui.notify('ok', current ? 'Saved' : `Added ${data.name}`);
		onClose();
	}

	async function remove(): Promise<void> {
		if (!initial) return;
		const ok = await host.ui.confirm({
			title: `Delete the budget “${initial.name}”?`,
			message: 'Transactions stay as they are.',
			confirm: 'Delete',
			danger: true
		});
		if (!ok) return;
		store.removeBudget(initial.id);
		host.ui.notify('ok', 'Deleted');
		onClose();
	}
</script>

<Modal {host} title={initial ? 'Edit budget' : 'New budget'} {sheet} {onClose}>
	<form
		class="stack budget-form"
		onsubmit={save}
		aria-label={initial ? 'Edit budget' : 'New budget'}
	>
		<label class="stack field">
			<span class="label">Name</span>
			<input type="text" bind:value={name} placeholder="Food" autocomplete="off" />
		</label>

		<label class="stack field">
			<span class="label">Each month</span>
			<span class="amount">
				<input
					type="text"
					inputmode="decimal"
					bind:value={amountText}
					placeholder="400"
					autocomplete="off"
					aria-label="Amount each month"
				/>
				<span class="cur">{currency}</span>
			</span>
		</label>

		<fieldset class="cats">
			<legend class="label">Categories</legend>
			{#each choices as c (c.id)}
				<label class="check">
					<input type="checkbox" checked={picked.includes(c.id)} onchange={() => toggle(c.id)} />
					<span>{c.name}</span>
				</label>
			{:else}
				<p class="hint">No expense categories yet: add some in Manage.</p>
			{/each}
		</fieldset>

		<label class="check">
			<input type="checkbox" bind:checked={paced} />
			<span>Spread across the month</span>
		</label>
		<p class="hint">
			{paced
				? 'Shows a daily pace and what is left per day.'
				: 'Paid in one go, like rent or a bill: no daily pace.'}
		</p>

		{#if error}
			<p class="error" role="alert">{error}</p>
		{/if}

		<div class="actions">
			{#if initial}
				<button type="button" class="btn danger" onclick={() => void remove()}>Delete</button>
				<span class="spacer"></span>
			{/if}
			<button type="button" class="btn" onclick={onClose}>Cancel</button>
			<button type="submit" class="btn primary">{initial ? 'Save' : 'Add budget'}</button>
		</div>
	</form>
</Modal>

<style>
	.budget-form input[type='text'] {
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
		min-width: 0;
	}

	.field {
		gap: 6px;
	}

	.amount {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.cur {
		font-size: 13px;
		font-weight: 600;
		color: var(--text-muted, var(--text-main));
	}

	.cats {
		margin: 0;
		padding: 0;
		border: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
		column-gap: 12px;
		max-height: 40vh;
		overflow-y: auto;
	}

	.cats legend {
		margin-bottom: 4px;
	}

	.spacer {
		flex: 1;
	}

	.budget-form :global(.btn.danger) {
		color: var(--danger, #c23b2b);
	}

	:global(html[data-touch]) .budget-form input[type='text'] {
		min-height: var(--tap, 44px);
	}
</style>
