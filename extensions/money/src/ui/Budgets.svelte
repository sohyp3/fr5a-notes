<script lang="ts">
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import List from '@lucide/svelte/icons/list';
	import Plus from '@lucide/svelte/icons/plus';
	import type { ExtensionHost } from '../host';
	import { formatAmount } from '../ledger/amount';
	import {
		budgetMonth,
		monthOf,
		monthRange,
		shiftMonth,
		type BudgetProgress
	} from '../ledger/budgets';
	import type { Budget } from '../ledger/state';
	import type { MoneyStore } from '../store.svelte';
	import BudgetEdit from './BudgetEdit.svelte';
	import { defaultFilter, localDate } from './filters';

	let {
		store,
		host,
		onShowTransactions
	}: {
		store: MoneyStore;
		host: ExtensionHost;
		/** Open the Transactions tab (its filter already set). */
		onShowTransactions: () => void;
	} = $props();

	const today = localDate();
	let month = $state(monthOf(today));
	/** The open editor: a budget, a new one (with starting categories), or none. */
	let editing = $state.raw<null | { budget: Budget | null; preset: string[] }>(null);

	const view = $derived(budgetMonth(store.ledger, month, today));
	const current = $derived(month === monthOf(today));
	const title = $derived.by(() => {
		const [y, m] = month.split('-').map(Number);
		return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
	});
	const catName = (id: string) => store.ledger.categories.get(id)?.name ?? 'Deleted category';

	const pct = (part: number, whole: number) =>
		whole > 0 ? Math.max(0, Math.min(1, part / whole)) : part > 0 ? 1 : 0;

	function showTransactions(categories: string[]): void {
		const { from, to } = monthRange(month);
		store.txFilter = { ...defaultFilter(), categories, period: 'custom', from, to };
		onShowTransactions();
	}

	function line(r: BudgetProgress): string {
		const cur = r.budget.currency;
		if (r.left < 0) return `${formatAmount(-r.left, cur)} over`;
		if (r.perDay !== null)
			return `${formatAmount(r.left, cur)} left · ${formatAmount(r.perDay, cur)}/day`;
		return `${formatAmount(r.left, cur)} left`;
	}
</script>

<section class="budgets" aria-label="Budgets">
	<div class="bar">
		<div class="month">
			<button
				type="button"
				class="icon-btn"
				aria-label="Previous month"
				onclick={() => (month = shiftMonth(month, -1))}
			>
				<ChevronLeft size={18} strokeWidth={1.9} />
			</button>
			<h2 class="month-title" aria-live="polite">{title}</h2>
			<button
				type="button"
				class="icon-btn"
				aria-label="Next month"
				onclick={() => (month = shiftMonth(month, 1))}
			>
				<ChevronRight size={18} strokeWidth={1.9} />
			</button>
			{#if !current}
				<button type="button" class="link" onclick={() => (month = monthOf(today))}
					>This month</button
				>
			{/if}
		</div>
		<button
			type="button"
			class={['btn primary', { compact: store.layout === 'phone' }]}
			aria-label="New budget"
			onclick={() => (editing = { budget: null, preset: [] })}
		>
			<Plus size={16} strokeWidth={2} />
			{#if store.layout !== 'phone'}<span>New budget</span>{/if}
		</button>
	</div>

	{#if view.rows.length === 0}
		<div class="empty">
			<p class="empty-title">No budgets yet</p>
			<p>
				A budget is a monthly amount for one or more categories, like Food for Groceries and Eating
				out. Money shows what you spent, what is left and what you can spend per day.
			</p>
		</div>
	{:else}
		{#each [...view.totals] as [cur, t] (cur)}
			<div class="summary">
				<div class="summary-top">
					<span class="summary-spent">{formatAmount(t.spent, cur)}</span>
					<span class="muted">of {formatAmount(t.amount, cur)} budgeted</span>
				</div>
				<div class="track" aria-hidden="true">
					<span
						class={['fill', { over: t.spent > t.amount }]}
						style:transform="scaleX({pct(t.spent, t.amount)})"
					></span>
					{#if current}
						<span class="pace" style:left="{view.elapsed * 100}%"></span>
					{/if}
				</div>
				<p class="muted small">
					{#if t.spent > t.amount}
						{formatAmount(t.spent - t.amount, cur)} over in total
					{:else}
						{formatAmount(t.amount - t.spent, cur)} left{current && view.daysLeft
							? ` · ${view.daysLeft} ${view.daysLeft === 1 ? 'day' : 'days'} to go`
							: ''}
					{/if}
				</p>
			</div>
		{/each}

		<ul class="rows">
			{#each view.rows as r (r.budget.id)}
				<li class={['row', r.status]}>
					<button
						type="button"
						class="row-main"
						onclick={() => (editing = { budget: r.budget, preset: [] })}
						aria-label="Edit {r.budget.name}"
					>
						<span class="row-top">
							<span class="row-name">{r.budget.name}</span>
							<span class="row-amount">
								{formatAmount(r.spent, r.budget.currency)}
								<span class="muted">/ {formatAmount(r.budget.amount, r.budget.currency)}</span>
							</span>
						</span>
						<span class="track" aria-hidden="true">
							<span class="fill" style:transform="scaleX({pct(r.spent, r.budget.amount)})"></span>
							{#if current && r.budget.paced}
								<span class="pace" style:left="{view.elapsed * 100}%"></span>
							{/if}
						</span>
						<span class="row-bottom">
							<span class="row-cats">
								{r.budget.categories.map(catName).join(', ')}{r.budget.paced
									? ''
									: ' · once a month'}
							</span>
							<span class="row-left">
								{line(r)}{r.status === 'ahead' ? ' · ahead of pace' : ''}
							</span>
						</span>
					</button>
					<button
						type="button"
						class="icon-btn"
						aria-label="Transactions for {r.budget.name}"
						title="Transactions"
						onclick={() => showTransactions(r.budget.categories)}
					>
						<List size={17} strokeWidth={1.8} />
					</button>
				</li>
			{/each}
		</ul>
	{/if}

	{#if view.unbudgeted.length}
		<h3 class="section">Not budgeted</h3>
		<ul class="rows plain">
			{#each view.unbudgeted as u (`${u.category}:${u.currency}`)}
				<li class="row">
					<button
						type="button"
						class="row-main flat"
						onclick={() => showTransactions([u.category])}
					>
						<span class="row-name">{catName(u.category)}</span>
						<span class="row-amount">{formatAmount(u.spent, u.currency)}</span>
					</button>
					{#if u.currency === store.currency}
						<button
							type="button"
							class="btn secondary dense"
							onclick={() => (editing = { budget: null, preset: [u.category] })}
						>
							Budget it
						</button>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</section>

{#if editing}
	<BudgetEdit
		{store}
		{host}
		budget={editing.budget}
		preset={editing.preset}
		onClose={() => (editing = null)}
	/>
{/if}

<style>
	.budgets {
		display: flex;
		flex-direction: column;
		gap: 14px;
		width: 100%;
		max-width: 760px;
		margin: 0 auto;
		padding-top: 4px;
	}

	.bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.btn.compact {
		padding: 0;
		width: var(--tap, 44px);
	}

	.month {
		display: flex;
		align-items: center;
		gap: 2px;
		min-width: 0;
		flex-wrap: wrap;
	}

	.month-title {
		margin: 0 4px;
		min-width: 8.5em;
		text-align: center;
		font-size: 16px;
		font-weight: 650;
		color: var(--text-strong, var(--text-main));
	}

	.link {
		font: inherit;
		font-size: 13px;
		font-weight: 600;
		color: var(--accent-ink, var(--accent));
		background: none;
		border: 0;
		padding: 6px 8px;
		border-radius: var(--btn-radius, 9px);
		cursor: pointer;
	}

	.summary {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 14px 16px;
		border-radius: 14px;
		background: var(--bg-secondary);
	}

	.summary-top {
		display: flex;
		align-items: baseline;
		gap: 8px;
		flex-wrap: wrap;
	}

	.summary-spent {
		font-size: 24px;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		color: var(--text-strong, var(--text-main));
	}

	.muted {
		color: var(--text-muted, var(--text-main));
		font-weight: 400;
	}

	.small {
		margin: 0;
		font-size: 13px;
	}

	.track {
		position: relative;
		display: block;
		height: 8px;
		border-radius: 999px;
		background: var(--table-line, rgba(128, 128, 128, 0.2));
		overflow: hidden;
	}

	.fill {
		position: absolute;
		inset: 0;
		transform-origin: left center;
		border-radius: inherit;
		background: var(--accent);
		transition: transform var(--dur-pane, 260ms) var(--ease-out, ease);
	}

	.row.ahead .fill {
		background: var(--warn, #c98a1b);
	}

	.row.over .fill,
	.fill.over {
		background: var(--danger, #c23b2b);
	}

	.pace {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 2px;
		margin-left: -1px;
		background: var(--text-strong, var(--text-main));
		opacity: 0.55;
	}

	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.row {
		display: flex;
		align-items: center;
		gap: 4px;
		border-radius: 12px;
		background: var(--bg-secondary);
		padding-right: 6px;
	}

	.rows.plain .row {
		background: transparent;
		border-bottom: 1px solid var(--table-line, rgba(128, 128, 128, 0.2));
		border-radius: 0;
	}

	.row-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 7px;
		padding: 11px 12px;
		font: inherit;
		text-align: left;
		color: inherit;
		background: none;
		border: 0;
		border-radius: 12px;
		cursor: pointer;
		transition: transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.row-main.flat {
		flex-direction: row;
		justify-content: space-between;
		align-items: center;
		padding: 8px 6px;
	}

	.row-top,
	.row-bottom {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 10px;
		min-width: 0;
	}

	.row-name {
		font-size: 14.5px;
		font-weight: 600;
		color: var(--text-strong, var(--text-main));
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.row-amount {
		font-size: 14px;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.row-cats {
		font-size: 12.5px;
		color: var(--text-muted, var(--text-main));
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		min-width: 0;
	}

	.row-left {
		font-size: 12.5px;
		font-variant-numeric: tabular-nums;
		color: var(--text-muted, var(--text-main));
		white-space: nowrap;
	}

	.row.over .row-left {
		color: var(--danger, #c23b2b);
		font-weight: 600;
	}

	.row.ahead .row-left {
		color: var(--warn-ink, var(--warn, #9a6510));
	}

	.section {
		margin: 8px 0 0;
		font-size: 13px;
		font-weight: 650;
		color: var(--text-muted, var(--text-main));
	}

	.empty {
		padding: 28px 16px;
		text-align: center;
		color: var(--text-muted, var(--text-main));
		font-size: 14px;
		line-height: 1.5;
	}

	.empty p {
		margin: 0 auto;
		max-width: 46ch;
	}

	.empty-title {
		font-size: 16px;
		font-weight: 650;
		color: var(--text-strong, var(--text-main));
		margin-bottom: 6px !important;
	}

	.btn {
		font: inherit;
		font-size: 14px;
		font-weight: 600;
		min-height: var(--btn-h, 36px);
		padding: 0 14px;
		border-radius: var(--btn-radius, 9px);
		border: 1px solid transparent;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		cursor: pointer;
		flex-shrink: 0;
		transition:
			background-color var(--dur-fast, 120ms) var(--ease-out, ease),
			transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.btn.dense {
		min-height: var(--btn-h-dense, 32px);
		padding: 0 11px;
		font-size: 13px;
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

	.btn:active {
		transform: scale(var(--press, 0.97));
	}

	.btn:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 2px;
	}

	:global(html[data-touch]) .btn {
		min-height: var(--tap, 44px);
	}

	.icon-btn {
		width: var(--btn-h, 36px);
		height: var(--btn-h, 36px);
		flex-shrink: 0;
		display: grid;
		place-items: center;
		background: transparent;
		color: var(--text-muted, var(--text-main));
		border: 0;
		border-radius: var(--btn-radius, 9px);
		cursor: pointer;
		transition: transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	@media (hover: hover) {
		.btn.primary:hover {
			filter: brightness(0.95);
		}
		.btn.secondary:hover,
		.row-main:hover,
		.icon-btn:hover,
		.link:hover {
			background: var(--bg-hover, rgba(0, 0, 0, 0.05));
		}
	}

	.row-main:active {
		transform: scale(var(--press-wide, 0.99));
	}

	.icon-btn:active {
		transform: scale(var(--press-icon, 0.94));
	}

	.row-main:focus-visible,
	.icon-btn:focus-visible,
	.link:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 2px;
	}

	:global(html[data-touch]) .icon-btn {
		width: var(--tap, 44px);
		height: var(--tap, 44px);
	}

	:global(html[data-touch]) .row-main.flat {
		min-height: var(--tap, 44px);
	}

	@media (prefers-reduced-motion: reduce) {
		.fill {
			transition: none;
		}
	}

	:global(html[data-motion='off']) .fill {
		transition: none;
	}
</style>
