<script lang="ts">
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import Search from '@lucide/svelte/icons/search';
	import SquarePen from '@lucide/svelte/icons/square-pen';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import X from '@lucide/svelte/icons/x';
	import { untrack } from 'svelte';
	import type { GridHandle, GridRow, MoneyGrid } from '../grid/index';
	import type { ExtensionHost } from '../host';
	import { formatAmount } from '../ledger/amount';
	import { currencyOf, txKind, type Tx, type TxKind } from '../ledger/state';
	import type { MoneyStore } from '../store.svelte';
	import {
		defaultFilter,
		filterTxs,
		isNarrowed,
		PERIODS,
		shiftDate,
		sumTxs,
		type Period,
		type TxFilter
	} from './filters';
	import {
		ADJUSTMENT_LABEL,
		amountCurrency,
		CELL_TITLES,
		cellText,
		editCell,
		type CellKey
	} from './txCells';

	let {
		store,
		host,
		onEditTx,
		onExport,
		onImport
	}: {
		store: MoneyStore;
		host: ExtensionHost;
		onEditTx: (tx: Tx) => void;
		onExport: () => void;
		onImport: () => void;
	} = $props();

	/** Rows the viewer shows at most; the rest wait for narrower filters. */
	const ROW_LIMIT = 5000;
	const KINDS: { id: TxKind; label: string }[] = [
		{ id: 'expense', label: 'Expense' },
		{ id: 'income', label: 'Income' },
		{ id: 'transfer', label: 'Transfer' }
	];

	const today = $derived(store.today);
	const filter = $derived(store.txFilter);
	const isPhone = $derived(store.layout === 'phone');
	/** Portrait tablets: From moves into the selected row's detail. */
	const compact = $derived(store.layout === 'tablet');

	const matching = $derived(filterTxs(store.ledger, filter, today));
	const shown = $derived(matching.length > ROW_LIMIT ? matching.slice(0, ROW_LIMIT) : matching);
	const sums = $derived(sumTxs(store.ledger, matching, filter.accounts));

	function setFilter(patch: Partial<TxFilter>): void {
		store.txFilter = { ...store.txFilter, ...patch };
	}

	function toggleKind(kind: TxKind): void {
		const kinds = filter.kinds.includes(kind)
			? filter.kinds.filter((k) => k !== kind)
			: [...filter.kinds, kind];
		setFilter({ kinds });
	}

	function addRef(event: Event): void {
		const select = event.currentTarget as HTMLSelectElement;
		const id = select.value;
		select.value = '';
		if (!id) return;
		if (store.ledger.accounts.has(id)) {
			if (!filter.accounts.includes(id)) setFilter({ accounts: [...filter.accounts, id] });
		} else if (!filter.categories.includes(id)) {
			setFilter({ categories: [...filter.categories, id] });
		}
	}

	function removeRef(id: string): void {
		setFilter({
			accounts: filter.accounts.filter((a) => a !== id),
			categories: filter.categories.filter((c) => c !== id)
		});
	}

	function clearFilters(): void {
		setFilter({ ...defaultFilter(), period: filter.period, from: filter.from, to: filter.to });
	}

	const chosenRefs = $derived([...filter.accounts, ...filter.categories]);
	const pickableAccounts = $derived(
		store.accounts.filter((a) => !a.archived && !filter.accounts.includes(a.id))
	);
	const pickableCategories = $derived(
		store.categories.filter((c) => !c.archived && !filter.categories.includes(c.id))
	);

	function nameOf(id: string): string {
		return store.ledger.accounts.get(id)?.name ?? store.ledger.categories.get(id)?.name ?? id;
	}

	function amountLabel(tx: Tx): { text: string; tone: TxKind } {
		const kind = txKind(store.ledger, tx);
		const cur = amountCurrency(store.ledger, tx);
		const toCur = currencyOf(store.ledger, tx.to);
		if (kind === 'transfer' && tx.toAmount !== undefined && toCur && toCur !== cur) {
			return {
				text: `${formatAmount(tx.amount, cur)} / ${formatAmount(tx.toAmount, toCur)}`,
				tone: kind
			};
		}
		const text = formatAmount(tx.amount, cur);
		return {
			text: kind === 'expense' ? `−${text}` : kind === 'income' ? `+${text}` : text,
			tone: kind
		};
	}

	// --- grid (desktop / tablet) ----------------------------------------------

	const columns = $derived<CellKey[]>(
		compact
			? ['date', 'amount', 'to', 'note']
			: ['date', 'amount', 'currency', 'from', 'to', 'note']
	);
	const WIDTHS: Record<CellKey, number> = {
		date: 104,
		amount: 112,
		currency: 92,
		from: 150,
		to: 150,
		note: 260
	};
	/** Portrait tablets (640px+ wide): four columns that fit without scrolling sideways. */
	const COMPACT_WIDTHS: Partial<Record<CellKey, number>> = {
		date: 100,
		amount: 100,
		to: 140,
		note: 200
	};

	const gridRows = $derived.by((): GridRow[] => {
		if (isPhone) return [];
		const ledger = store.ledger;
		const keys = columns;
		return shown.map((tx) => ({ id: tx.id, cells: keys.map((k) => cellText(ledger, tx, k)) }));
	});

	let gridError = $state('');
	let handle = $state.raw<GridHandle | null>(null);
	const gridState = $derived(gridError ? 'error' : handle ? 'ready' : 'loading');
	let selectedIds = $state.raw<string[]>([]);

	const shownIds = $derived(new Set(shown.map((tx) => tx.id)));
	const visibleSelected = $derived(selectedIds.filter((id) => shownIds.has(id)));
	const selectedTx = $derived(
		visibleSelected.length === 1 ? (store.ledger.txs.get(visibleSelected[0]) ?? null) : null
	);
	const deletable = $derived(visibleSelected.filter((id) => store.ledger.txs.has(id)));

	function onEdit(id: string, key: string, text: string): boolean {
		const tx = store.ledger.txs.get(id);
		if (!tx) return false;
		const result = editCell(store.ledger, tx, key as CellKey, text);
		if (!result.ok) {
			host.ui.notify('error', result.error);
			return false;
		}
		try {
			store.editTx(id, result.data);
			return true;
		} catch (err) {
			host.ui.notify('error', err instanceof Error ? err.message : String(err));
			return false;
		}
	}

	/** Loads `grid.js` the first time a grid shows, then builds the sheet in `el`. */
	function grid(el: HTMLDivElement): () => void {
		let destroyed = false;
		let mine: GridHandle | null = null;
		const keys = untrack(() => columns);
		const compactGrid = untrack(() => compact);
		host
			.load<MoneyGrid>('grid.js')
			.then(({ createGrid }) => {
				if (destroyed) return;
				mine = createGrid(el, {
					columns: keys.map((k) => ({
						key: k,
						title: CELL_TITLES[k],
						width: (compactGrid ? COMPACT_WIDTHS[k] : undefined) ?? WIDTHS[k],
						align: k === 'amount' ? 'right' : 'left',
						readOnly: k === 'currency'
					})),
					rows: untrack(() => gridRows),
					onEdit,
					onSelect: (ids) => {
						selectedIds = ids;
					}
				});
				handle = mine;
			})
			.catch((err: unknown) => {
				if (destroyed) return;
				gridError = err instanceof Error ? err.message : String(err);
			});
		return () => {
			destroyed = true;
			mine?.destroy();
			if (handle === mine) handle = null;
			selectedIds = [];
		};
	}

	// Drives the third-party grid: every ledger / filter change patches its rows.
	$effect(() => {
		const rows = gridRows;
		handle?.update(rows);
	});

	async function deleteSelected(): Promise<void> {
		const ids = deletable;
		if (ids.length === 0) return;
		const ok = await host.ui.confirm({
			title: ids.length === 1 ? 'Delete this transaction?' : `Delete ${ids.length} transactions?`,
			message: 'This changes your balances.',
			confirm: 'Delete',
			danger: true
		});
		if (!ok) return;
		const deleted = store.removeTxs(ids);
		selectedIds = [];
		if (deleted > 0) host.ui.notify('ok', deleted === 1 ? 'Deleted' : `Deleted ${deleted}`);
	}

	// --- list (phone) ---------------------------------------------------------

	const ROW_H = 60;
	const HEAD_H = 34;
	const OVERSCAN = 6;

	type Item = { kind: 'day'; date: string; top: number } | { kind: 'tx'; tx: Tx; top: number };

	const items = $derived.by((): Item[] => {
		if (!isPhone) return [];
		const out: Item[] = [];
		let top = 0;
		let day = '';
		for (const tx of shown) {
			if (tx.date !== day) {
				day = tx.date;
				out.push({ kind: 'day', date: day, top });
				top += HEAD_H;
			}
			out.push({ kind: 'tx', tx, top });
			top += ROW_H;
		}
		return out;
	});
	const totalHeight = $derived.by(() => {
		const last = items[items.length - 1];
		return last ? last.top + (last.kind === 'day' ? HEAD_H : ROW_H) : 0;
	});

	let scrollTop = $state(0);
	let viewHeight = $state(0);

	/** Index of the last item starting at or above `y`. */
	function itemAt(y: number): number {
		let lo = 0;
		let hi = items.length - 1;
		let found = 0;
		while (lo <= hi) {
			const mid = (lo + hi) >> 1;
			if (items[mid].top <= y) {
				found = mid;
				lo = mid + 1;
			} else {
				hi = mid - 1;
			}
		}
		return found;
	}

	const windowed = $derived.by((): Item[] => {
		if (items.length === 0) return [];
		const first = Math.max(0, itemAt(scrollTop) - OVERSCAN);
		const last = Math.min(
			items.length - 1,
			itemAt(scrollTop + Math.max(viewHeight, 600)) + OVERSCAN
		);
		return items.slice(first, last + 1);
	});

	const stickyDay = $derived.by((): string | null => {
		if (items.length === 0) return null;
		for (let i = itemAt(scrollTop); i >= 0; i--) {
			const it = items[i];
			if (it.kind === 'day') return it.date;
		}
		return null;
	});

	const currentYear = $derived(today.slice(0, 4));
	const yesterday = $derived(shiftDate(today, -1));

	function dayLabel(date: string): string {
		if (date === today) return 'Today';
		if (date === yesterday) return 'Yesterday';
		const [y, m, d] = date.split('-').map(Number);
		return new Intl.DateTimeFormat(undefined, {
			weekday: 'short',
			month: 'short',
			day: 'numeric',
			...(String(y) !== currentYear ? { year: 'numeric' } : {}),
			timeZone: 'UTC'
		}).format(new Date(Date.UTC(y, m - 1, d)));
	}

	function onListScroll(event: Event): void {
		scrollTop = (event.currentTarget as HTMLElement).scrollTop;
	}
</script>

<div class={['transactions', { phone: isPhone }]}>
	<section class="filters" aria-label="Filters">
		<label class="search">
			<Search size={16} strokeWidth={1.9} aria-hidden="true" />
			<input
				type="search"
				aria-label="Search transactions"
				placeholder="Search notes, accounts, categories"
				value={filter.text}
				oninput={(e) => setFilter({ text: (e.currentTarget as HTMLInputElement).value })}
			/>
		</label>

		<div class="filter-row">
			<select
				aria-label="Period"
				value={filter.period}
				onchange={(e) =>
					setFilter({ period: (e.currentTarget as HTMLSelectElement).value as Period })}
			>
				{#each PERIODS as p (p.id)}
					<option value={p.id}>{p.label}</option>
				{/each}
			</select>
			{#if filter.period === 'custom'}
				<input
					type="date"
					aria-label="From date"
					value={filter.from}
					onchange={(e) => setFilter({ from: (e.currentTarget as HTMLInputElement).value })}
				/>
				<input
					type="date"
					aria-label="To date"
					value={filter.to}
					onchange={(e) => setFilter({ to: (e.currentTarget as HTMLInputElement).value })}
				/>
			{/if}

			<div class="kinds" role="group" aria-label="Kind">
				{#each KINDS as k (k.id)}
					<button
						type="button"
						class={['chip', { on: filter.kinds.includes(k.id) }]}
						aria-pressed={filter.kinds.includes(k.id)}
						onclick={() => toggleKind(k.id)}
					>
						{k.label}
					</button>
				{/each}
			</div>

			<select aria-label="Filter by account or category" value="" onchange={addRef}>
				<option value="">Account or category…</option>
				{#if pickableAccounts.length}
					<optgroup label="Accounts">
						{#each pickableAccounts as a (a.id)}
							<option value={a.id}>{a.name}</option>
						{/each}
					</optgroup>
				{/if}
				{#if pickableCategories.length}
					<optgroup label="Categories">
						{#each pickableCategories as c (c.id)}
							<option value={c.id}>{c.name}</option>
						{/each}
					</optgroup>
				{/if}
			</select>

			<div class="csv-btns">
				<button type="button" class="btn" onclick={onExport}> Export CSV </button>
				<button type="button" class="btn" onclick={onImport}> Import CSV </button>
			</div>
		</div>

		{#if chosenRefs.length || isNarrowed(filter)}
			<div class="filter-row chosen">
				{#each chosenRefs as id (id)}
					<button
						type="button"
						class="chip on removable"
						aria-label={`Remove filter ${nameOf(id)}`}
						onclick={() => removeRef(id)}
					>
						<span>{nameOf(id)}</span>
						<X size={13} strokeWidth={2} aria-hidden="true" />
					</button>
				{/each}
				<button type="button" class="link" onclick={clearFilters}>Clear filters</button>
			</div>
		{/if}
	</section>

	{#if matching.length > ROW_LIMIT}
		<p class="limit" role="status">
			Showing newest {ROW_LIMIT.toLocaleString()} — narrow the filters
		</p>
	{/if}

	{#if isPhone}
		<div class="list-wrap">
			{#if shown.length === 0}
				<p class="empty">No transactions match.</p>
			{:else}
				{#if stickyDay}
					<div class="sticky-day" aria-hidden="true">{dayLabel(stickyDay)}</div>
				{/if}
				<div
					class="list"
					role="list"
					aria-label="Transactions"
					bind:clientHeight={viewHeight}
					onscroll={onListScroll}
				>
					<div class="spacer" style:height={`${totalHeight}px`}>
						{#each windowed as it (it.kind === 'day' ? `d:${it.date}` : it.tx.id)}
							{#if it.kind === 'day'}
								<h3 class="day" style:transform={`translateY(${it.top}px)`}>
									{dayLabel(it.date)}
								</h3>
							{:else}
								{@const amt = amountLabel(it.tx)}
								<div class="item" role="listitem" style:transform={`translateY(${it.top}px)`}>
									<button type="button" class="row" onclick={() => onEditTx(it.tx)}>
										<span class="row-main">
											<span class="row-title">
												{#if it.tx.recon !== undefined}
													<span class="adj-label">{ADJUSTMENT_LABEL}</span>
												{/if}
												{it.tx.note || nameOf(it.tx.to)}
											</span>
											<span class="row-route">
												<span>{nameOf(it.tx.from)}</span>
												<ArrowRight size={12} strokeWidth={2} aria-hidden="true" />
												<span>{nameOf(it.tx.to)}</span>
											</span>
										</span>
										<span class={['amount', amt.tone]}>{amt.text}</span>
									</button>
								</div>
							{/if}
						{/each}
					</div>
				</div>
			{/if}
		</div>
	{:else}
		<div class="grid-bar">
			{#if compact && selectedTx}
				<p class="detail" aria-label="Selected transaction">
					<span class="detail-route">
						<span>{nameOf(selectedTx.from)}</span>
						<ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
						<span>{nameOf(selectedTx.to)}</span>
					</span>
					<button type="button" class="btn" onclick={() => onEditTx(selectedTx)}>
						<SquarePen size={15} strokeWidth={1.9} aria-hidden="true" />
						<span>Edit</span>
					</button>
				</p>
			{:else}
				<p class="hint">Double-click a cell to edit it.</p>
			{/if}
			<button
				type="button"
				class="btn danger"
				disabled={deletable.length === 0}
				onclick={() => void deleteSelected()}
			>
				<Trash2 size={15} strokeWidth={1.9} aria-hidden="true" />
				<span>Delete{deletable.length > 1 ? ` ${deletable.length}` : ''}</span>
			</button>
		</div>
		<div class="grid-wrap">
			{#if gridState === 'loading'}
				<div class="skeleton" aria-busy="true" aria-label="Loading grid">
					{#each { length: 8 }, i (i)}
						<span class="skeleton-row"></span>
					{/each}
				</div>
			{:else if gridState === 'error'}
				<p class="empty" role="alert">The grid could not open: {gridError}</p>
			{/if}
			{#key columns.join()}
				<div class={['grid', { empty: shown.length === 0 }]} {@attach grid}></div>
			{/key}
			{#if gridState === 'ready' && shown.length === 0}
				<p class="empty">No transactions match.</p>
			{/if}
		</div>
	{/if}

	<footer class="footer" aria-label="Summary">
		<span class="count">
			{matching.length.toLocaleString()}
			{matching.length === 1 ? 'transaction' : 'transactions'}
		</span>
		{#each [...sums.entries()] as [cur, s] (cur)}
			<span class="sum" data-currency={cur}>
				<span class="sum-part out">Out {formatAmount(s.out, cur)}</span>
				<span class="sum-part in">In {formatAmount(s.in, cur)}</span>
				<span class={['sum-part', 'net', { neg: s.net < 0 }]}>
					Net {formatAmount(s.net, cur, { sign: true })}
				</span>
			</span>
		{/each}
	</footer>
</div>

<style>
	.transactions {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.filters {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.search {
		display: flex;
		align-items: center;
		gap: 8px;
		height: var(--btn-h, 36px);
		padding: 0 10px;
		border-radius: var(--btn-radius, 9px);
		background: var(--bg-secondary);
		color: var(--text-muted, var(--text-main));
	}

	.search input {
		flex: 1;
		min-width: 0;
		height: 100%;
		border: 0;
		outline: 0;
		background: transparent;
		font: inherit;
		color: var(--text-main);
	}

	.search:focus-within {
		box-shadow: 0 0 0 2px var(--focus-ring);
	}

	.filter-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}

	select,
	input[type='date'] {
		height: var(--btn-h, 36px);
		padding: 0 8px;
		border: 1px solid var(--rule, rgba(128, 128, 128, 0.3));
		border-radius: var(--btn-radius, 9px);
		background: var(--bg-secondary);
		color: var(--text-main);
		font: inherit;
		font-size: 13.5px;
	}

	select:focus-visible,
	input[type='date']:focus-visible,
	button:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 1px;
	}

	.kinds,
	.csv-btns {
		display: flex;
		gap: 4px;
	}

	.csv-btns {
		margin-left: auto;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 30px;
		padding: 0 10px;
		border: 1px solid var(--rule, rgba(128, 128, 128, 0.3));
		border-radius: 999px;
		background: transparent;
		color: var(--text-main);
		font: inherit;
		font-size: 13px;
		cursor: pointer;
		transition: transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.chip.on {
		border-color: var(--accent);
		background: var(--accent-soft, var(--bg-hover, rgba(0, 0, 0, 0.06)));
		color: var(--accent-ink, var(--text-main));
	}

	.chip:active,
	.btn:active:not(:disabled),
	.row:active {
		transform: scale(var(--press, 0.97));
	}

	.link {
		border: 0;
		background: transparent;
		color: var(--accent-ink, var(--accent));
		font: inherit;
		font-size: 13px;
		cursor: pointer;
		padding: 4px 6px;
	}

	.limit,
	.hint {
		margin: 0;
		font-size: 13px;
		color: var(--text-muted, var(--text-main));
	}

	.grid-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		min-height: var(--btn-h, 36px);
	}

	.detail {
		margin: 0;
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}

	.detail-route,
	.row-route {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: var(--btn-h, 36px);
		padding: 0 12px;
		border: 1px solid var(--rule, rgba(128, 128, 128, 0.3));
		border-radius: var(--btn-radius, 9px);
		background: transparent;
		color: var(--text-main);
		font: inherit;
		font-size: 13.5px;
		cursor: pointer;
		flex-shrink: 0;
		transition: transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.btn.danger:not(:disabled) {
		color: var(--del-fg, var(--danger, #a83a31));
	}

	.btn:disabled {
		opacity: 0.45;
		cursor: default;
	}

	:global(html[data-touch]) .btn,
	:global(html[data-touch]) .chip {
		min-height: var(--tap, 44px);
	}

	.grid-wrap {
		position: relative;
		flex: 1;
		min-height: 240px;
		display: flex;
		flex-direction: column;
	}

	.grid {
		flex: 1;
		min-height: 0;
		min-width: 0;
		/* Jspreadsheet's theme variables, fed from the app's palette. */
		--border_color: var(--rule);
		--header_background: var(--bg-primary);
		--header_color: var(--text-muted);
		--header_background_highlighted: var(--accent-soft);
		--header_color_highlighted: var(--text-strong);
		--content_background: var(--bg-secondary);
		--content_color: var(--text-main);
		--content_background_highlighted: var(--bg-hover);
		--selection: var(--accent-soft);
		--border_color_highlighted: var(--accent);
		--cursor: var(--accent-soft);
		font: inherit;
	}

	/* Jspreadsheet sizes its container to the table; keep it to the tab's width so wide
	   columns scroll inside the grid instead of the whole view. */
	.grid :global(.jss_container) {
		display: block;
		width: 100%;
	}

	.grid.empty {
		visibility: hidden;
	}

	.grid :global(.jss_worksheet) {
		font: inherit;
		font-size: 13.5px;
		font-variant-numeric: tabular-nums;
	}

	.grid :global(.jss_worksheet > tbody > tr > td) {
		color: var(--text-main);
	}

	.grid :global(.jss_worksheet .editor input),
	.grid :global(.jss_worksheet .editor textarea) {
		font: inherit;
		color: var(--text-main);
		background: var(--bg-secondary);
	}

	:global(html[data-touch]) .grid :global(.jss_worksheet > tbody > tr > td) {
		height: var(--tap, 44px);
	}

	.skeleton {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.skeleton-row {
		height: 28px;
		border-radius: 6px;
		background: var(--bg-secondary);
		animation: pulse 1.2s var(--ease-in-out, ease-in-out) infinite alternate;
	}

	@keyframes pulse {
		from {
			opacity: 0.55;
		}
		to {
			opacity: 1;
		}
	}

	:global(html[data-motion='off']) .skeleton-row {
		animation: none;
	}

	@media (prefers-reduced-motion: reduce) {
		.skeleton-row {
			animation: none;
		}
	}

	.empty {
		margin: 24px 0;
		text-align: center;
		color: var(--text-muted, var(--text-main));
	}

	.grid-wrap .empty {
		position: absolute;
		inset: 0 0 auto;
	}

	/* Phone list: windowed rows inside their own scroller. */
	.list-wrap {
		position: relative;
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}

	.list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		border-radius: var(--dialog-radius, 14px);
		background: var(--bg-secondary);
	}

	.spacer {
		position: relative;
	}

	.day,
	.item,
	.sticky-day {
		position: absolute;
		left: 0;
		right: 0;
		top: 0;
	}

	.day,
	.sticky-day {
		height: 34px;
		margin: 0;
		padding: 0 14px;
		display: flex;
		align-items: center;
		font-size: 12px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--text-muted, var(--text-main));
		background: var(--bg-secondary);
	}

	.sticky-day {
		z-index: 1;
		border-radius: var(--dialog-radius, 14px) var(--dialog-radius, 14px) 0 0;
		border-bottom: 1px solid var(--rule, rgba(128, 128, 128, 0.2));
	}

	.item {
		height: 60px;
	}

	.row {
		width: 100%;
		height: 100%;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 0 14px;
		border: 0;
		background: transparent;
		color: var(--text-main);
		font: inherit;
		text-align: left;
		cursor: pointer;
		transition: transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.row-main {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.adj-label {
		display: inline-block;
		margin-right: 4px;
		padding: 0 6px;
		border-radius: 999px;
		font-size: 11px;
		font-weight: 700;
		background: var(--bg-secondary);
		color: var(--text-muted, var(--text-main));
	}

	.row-title {
		font-weight: 600;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.row-route {
		font-size: 12.5px;
		color: var(--text-muted, var(--text-main));
	}

	.amount {
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.amount.expense,
	.neg {
		color: var(--del-fg, var(--danger, #a83a31));
	}

	.amount.income {
		color: var(--add-fg, var(--ok, #23703c));
	}

	.footer {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 6px 16px;
		padding: 8px 2px 0;
		border-top: 1px solid var(--rule, rgba(128, 128, 128, 0.2));
		font-size: 13px;
		font-variant-numeric: tabular-nums;
	}

	.count {
		font-weight: 600;
	}

	.sum {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 4px 12px;
		color: var(--text-muted, var(--text-main));
	}

	.sum-part.net {
		color: var(--text-main);
		font-weight: 600;
	}

	@media (hover: hover) {
		.chip:hover:not(.on),
		.btn:hover:not(:disabled),
		.row:hover {
			background: var(--bg-hover, rgba(0, 0, 0, 0.05));
		}
		.link:hover {
			text-decoration: underline;
		}
	}
</style>
