<script lang="ts">
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import CreditCard from '@lucide/svelte/icons/credit-card';
	import Landmark from '@lucide/svelte/icons/landmark';
	import Wallet from '@lucide/svelte/icons/wallet';
	import type { Snippet } from 'svelte';
	import { formatAmount } from '../ledger/amount';
	import { currencyOf, txKind, type Account, type Tx } from '../ledger/state';
	import type { MoneyStore } from '../store.svelte';

	const MAX_RECENT = 30;

	let {
		store,
		editingId = null,
		isSheetLayout = false,
		onEditTx,
		entry
	}: {
		store: MoneyStore;
		editingId?: string | null;
		isSheetLayout?: boolean;
		onEditTx: (tx: Tx) => void;
		entry?: Snippet;
	} = $props();

	function localDateOffset(daysAgo = 0): string {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- ephemeral local calendar date, not reactive
		const d = new Date();
		d.setDate(d.getDate() - daysAgo);
		const y = String(d.getFullYear()).padStart(4, '0');
		const m = String(d.getMonth() + 1).padStart(2, '0');
		const day = String(d.getDate()).padStart(2, '0');
		return `${y}-${m}-${day}`;
	}

	const todayStr = localDateOffset(0);
	const yesterdayStr = localDateOffset(1);
	const currentYear = Number(todayStr.slice(0, 4));

	function formatDayHeading(dateStr: string): string {
		if (dateStr === todayStr) return 'Today';
		if (dateStr === yesterdayStr) return 'Yesterday';
		const parts = dateStr.split('-');
		if (parts.length !== 3) return dateStr;
		const year = Number(parts[0]);
		const month = Number(parts[1]);
		const day = Number(parts[2]);
		const dt = new Date(Date.UTC(year, month - 1, day));
		return new Intl.DateTimeFormat(undefined, {
			month: 'short',
			day: 'numeric',
			...(year !== currentYear ? { year: 'numeric' } : {}),
			timeZone: 'UTC'
		}).format(dt);
	}

	function accountIconKind(acc: Account): 'card' | 'bank' | 'wallet' {
		if (acc.kind === 'liability') return 'card';
		if (/\b(bank|checking|savings|chequing)\b/i.test(acc.name)) return 'bank';
		return 'wallet';
	}

	function nameOfRef(id: string): string {
		return store.ledger.accounts.get(id)?.name ?? store.ledger.categories.get(id)?.name ?? id;
	}

	function formatTxAmount(tx: Tx): { text: string; tone: 'expense' | 'income' | 'transfer' } {
		const kind = txKind(store.ledger, tx);
		const fromCur = currencyOf(store.ledger, tx.from);
		const toCur = currencyOf(store.ledger, tx.to);
		const amountCur = fromCur ?? toCur ?? store.currency;

		if (kind === 'expense') {
			return { text: `−${formatAmount(tx.amount, amountCur)}`, tone: 'expense' };
		}
		if (kind === 'income') {
			return { text: `+${formatAmount(tx.amount, amountCur)}`, tone: 'income' };
		}
		if (tx.toAmount !== undefined && toCur && toCur !== amountCur) {
			return {
				text: `${formatAmount(tx.amount, amountCur)} / ${formatAmount(tx.toAmount, toCur)}`,
				tone: 'transfer'
			};
		}
		return { text: formatAmount(tx.amount, amountCur), tone: 'transfer' };
	}

	const totalEntries = $derived([...store.totals.entries()]);
	const visibleAccounts = $derived(store.accounts.filter((a) => !a.archived));

	interface DayGroup {
		date: string;
		label: string;
		items: Tx[];
	}

	const recentGroups = $derived.by((): DayGroup[] => {
		if (store.ledger.txs.size === 0) return [];
		const sorted = [...store.ledger.txs.values()].sort((a, b) => {
			if (a.date !== b.date) return a.date < b.date ? 1 : -1;
			if (a.ts !== b.ts) return a.ts < b.ts ? 1 : -1;
			return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
		});
		const recent = sorted.slice(0, MAX_RECENT);
		const groups: DayGroup[] = [];
		for (const tx of recent) {
			const last = groups[groups.length - 1];
			if (last && last.date === tx.date) {
				last.items.push(tx);
			} else {
				groups.push({ date: tx.date, label: formatDayHeading(tx.date), items: [tx] });
			}
		}
		return groups;
	});
</script>

<div class="home">
	<section class="totals-strip" aria-label="Totals">
		{#if totalEntries.length === 0}
			<div class="total-hero">
				<span class="total-amount">{formatAmount(0, store.currency)}</span>
				<span class="total-code">{store.currency}</span>
			</div>
		{:else}
			{#each totalEntries as [currency, minor], i (currency)}
				<div class={['total-hero', { secondary: i > 0 }]}>
					<span class={['total-amount', { neg: minor < 0 }]}>
						{formatAmount(minor, currency)}
					</span>
					<span class="total-code">{currency}</span>
				</div>
			{/each}
		{/if}
	</section>

	{#if entry}
		{@render entry()}
	{/if}

	<div class={['home-grid', { stacked: isSheetLayout }]}>
		<section class="panel" aria-label="Accounts">
			<h2 class="section-label">Accounts</h2>
			{#if visibleAccounts.length === 0}
				<p class="empty-hint">No accounts in this book.</p>
			{:else}
				<ul class="account-list">
					{#each visibleAccounts as acc (acc.id)}
						{@const bal = store.balanceOf(acc.id)}
						{@const icon = accountIconKind(acc)}
						<li class="account-row">
							<div class="account-left">
								<span class="account-icon" aria-hidden="true">
									{#if icon === 'card'}
										<CreditCard size={17} strokeWidth={1.75} />
									{:else if icon === 'bank'}
										<Landmark size={17} strokeWidth={1.75} />
									{:else}
										<Wallet size={17} strokeWidth={1.75} />
									{/if}
								</span>
								<div class="account-info">
									<span class="account-name">{acc.name}</span>
									<span class="account-meta">
										{acc.kind === 'liability' ? 'Liability' : 'Asset'} · {acc.currency}
									</span>
								</div>
							</div>
							<span class={['account-bal', { neg: bal < 0 }]}>
								{formatAmount(bal, acc.currency)}
							</span>
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		<section class="panel" aria-label="Recent transactions">
			<h2 class="section-label">Recent</h2>
			{#if recentGroups.length === 0}
				<p class="empty-hint">
					{isSheetLayout
						? 'No transactions yet. Tap + to add one.'
						: 'No transactions yet. Add your first one above.'}
				</p>
			{:else}
				<div class="day-groups">
					{#each recentGroups as group (group.date)}
						<div class="day-group">
							<h3 class="day-heading">{group.label}</h3>
							<ul class="tx-list">
								{#each group.items as tx (tx.id)}
									{@const amt = formatTxAmount(tx)}
									<li class="tx-item">
										<button
											type="button"
											class={['tx-row', { active: tx.id === editingId }]}
											onclick={() => onEditTx(tx)}
										>
											<span class="tx-main">
												<span class="tx-route">
													<span class="tx-party">{nameOfRef(tx.from)}</span>
													<span class="tx-arrow" aria-hidden="true">
														<ArrowRight size={13} strokeWidth={2} />
													</span>
													<span class="tx-party">{nameOfRef(tx.to)}</span>
												</span>
												{#if tx.note}
													<span class="tx-note">{tx.note}</span>
												{/if}
											</span>
											<span class={['tx-amount', amt.tone]}>{amt.text}</span>
										</button>
									</li>
								{/each}
							</ul>
						</div>
					{/each}
				</div>
			{/if}
		</section>
	</div>
</div>

<style>
	.home {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	.totals-strip {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 12px 24px;
		padding: 4px 2px;
	}

	.total-hero {
		display: inline-flex;
		align-items: baseline;
		gap: 7px;
	}

	.total-amount {
		font-size: 32px;
		font-weight: 700;
		letter-spacing: -0.02em;
		line-height: 1.1;
		color: var(--text-strong, var(--text-main));
		font-variant-numeric: tabular-nums;
	}

	.total-hero.secondary .total-amount {
		font-size: 22px;
		color: var(--text-muted, var(--text-main));
	}

	.total-code {
		font-size: 13px;
		font-weight: 600;
		color: var(--text-muted, var(--text-main));
	}

	.home-grid {
		display: grid;
		grid-template-columns: minmax(250px, 0.85fr) minmax(0, 1.35fr);
		gap: 16px;
		align-items: start;
	}

	.home-grid.stacked {
		grid-template-columns: minmax(0, 1fr);
	}

	@media (max-width: 820px) {
		.home-grid {
			grid-template-columns: minmax(0, 1fr);
		}
		.total-amount {
			font-size: 28px;
		}
	}

	.panel {
		background: var(--bg-secondary);
		border-radius: var(--dialog-radius, 14px);
		padding: 16px;
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-width: 0;
	}

	.section-label {
		margin: 0;
		font-size: 12px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--text-muted, var(--text-main));
	}

	.empty-hint {
		margin: 0;
		font-size: 13.5px;
		color: var(--text-muted, var(--text-main));
	}

	.account-list,
	.tx-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.account-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 9px 6px;
		border-radius: var(--btn-radius, 9px);
	}

	.account-left {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}

	.account-icon {
		width: 34px;
		height: 34px;
		border-radius: 9px;
		display: grid;
		place-items: center;
		background: var(--bg-primary);
		color: var(--text-muted, var(--text-main));
		flex-shrink: 0;
	}

	.account-info {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.account-name {
		font-size: 14.5px;
		font-weight: 600;
		color: var(--text-strong, var(--text-main));
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.account-meta {
		font-size: 12px;
		color: var(--text-muted, var(--text-main));
	}

	.account-bal {
		font-size: 14.5px;
		font-weight: 600;
		color: var(--text-strong, var(--text-main));
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.day-groups {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.day-group {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.day-heading {
		margin: 0;
		padding: 0 8px;
		font-size: 11.5px;
		font-weight: 700;
		color: var(--text-faint, var(--text-muted, var(--text-main)));
	}

	.tx-item {
		margin: 0;
	}

	.tx-row {
		width: 100%;
		min-height: 42px;
		padding: 8px;
		border: 0;
		border-radius: var(--btn-radius, 9px);
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		cursor: pointer;
		transition:
			background-color var(--dur-fast, 120ms) var(--ease-out, ease),
			transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.tx-row.active {
		background: var(--accent-soft, var(--bg-selected));
	}

	@media (hover: hover) {
		.tx-row:hover {
			background: var(--bg-hover, rgba(0, 0, 0, 0.045));
		}
		.tx-row.active:hover {
			background: var(--accent-soft, var(--bg-selected));
		}
	}

	.tx-row:active {
		transform: scale(var(--press-wide, 0.985));
	}

	.tx-row:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 0;
	}

	.tx-main {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.tx-route {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		min-width: 0;
		font-size: 14px;
		font-weight: 600;
		color: var(--text-strong, var(--text-main));
	}

	.tx-party {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tx-arrow {
		color: var(--text-faint, var(--text-muted, var(--text-main)));
		display: inline-flex;
		flex-shrink: 0;
	}

	.tx-note {
		font-size: 12.5px;
		color: var(--text-muted, var(--text-main));
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tx-amount {
		font-size: 14px;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		flex-shrink: 0;
	}

	.tx-amount.expense,
	.neg {
		color: var(--del-fg, var(--danger, #a83a31));
	}

	.tx-amount.income {
		color: var(--add-fg, var(--ok, #23703c));
	}

	.tx-amount.transfer {
		color: var(--text-strong, var(--text-main));
	}

	:global(html[data-touch]) .tx-row {
		min-height: var(--tap, 44px);
	}
</style>
