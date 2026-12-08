import { normalizeSearch } from '../ledger/rank';
import { txKind, type Ledger, type Tx, type TxKind } from '../ledger/state';

/** Preset date ranges of the transactions viewer; `custom` uses `TxFilter.from` / `to`. */
export type Period = 'month' | 'last-month' | 'year' | 'all' | 'custom';

export const PERIODS: readonly { id: Period; label: string }[] = [
	{ id: 'month', label: 'This month' },
	{ id: 'last-month', label: 'Last month' },
	{ id: 'year', label: 'This year' },
	{ id: 'all', label: 'All' },
	{ id: 'custom', label: 'Custom' }
];

export interface TxFilter {
	/** Free text matched against the note and the from / to names. */
	text: string;
	/** Account ids; a transaction matches when either side is one of them (empty = any). */
	accounts: string[];
	/** Category ids; a transaction matches when either side is one of them (empty = any). */
	categories: string[];
	/** Kinds to show (empty = all). */
	kinds: TxKind[];
	period: Period;
	/** Inclusive `YYYY-MM-DD` bounds for `period: 'custom'` (empty = open). */
	from: string;
	to: string;
}

export function defaultFilter(): TxFilter {
	return {
		text: '',
		accounts: [],
		categories: [],
		kinds: [],
		period: 'month',
		from: '',
		to: ''
	};
}

/** True when the filter narrows anything beyond its period. */
export function isNarrowed(filter: TxFilter): boolean {
	return (
		filter.text.trim() !== '' ||
		filter.accounts.length > 0 ||
		filter.categories.length > 0 ||
		filter.kinds.length > 0
	);
}

function pad(n: number, width = 2): string {
	return String(n).padStart(width, '0');
}

/** Local calendar date as `YYYY-MM-DD`. */
export function localDate(d: Date = new Date()): string {
	return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Shift a `YYYY-MM-DD` calendar date by whole days without DST glitches. */
export function shiftDate(iso: string, days: number): string {
	const [y, m, d] = iso.split('-').map(Number);
	const dt = new Date(Date.UTC(y, m - 1, d + days));
	return `${pad(dt.getUTCFullYear(), 4)}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function lastDayOfMonth(year: number, month: number): number {
	// Day 0 of the next month is the last day of `month` (1-based).
	return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Inclusive date bounds of a filter's period relative to `today` (`YYYY-MM-DD`). */
export function periodRange(
	filter: Pick<TxFilter, 'period' | 'from' | 'to'>,
	today: string
): { from?: string; to?: string } {
	const year = Number(today.slice(0, 4));
	const month = Number(today.slice(5, 7));
	switch (filter.period) {
		case 'month':
			return {
				from: `${pad(year, 4)}-${pad(month)}-01`,
				to: `${pad(year, 4)}-${pad(month)}-${pad(lastDayOfMonth(year, month))}`
			};
		case 'last-month': {
			const y = month === 1 ? year - 1 : year;
			const m = month === 1 ? 12 : month - 1;
			return {
				from: `${pad(y, 4)}-${pad(m)}-01`,
				to: `${pad(y, 4)}-${pad(m)}-${pad(lastDayOfMonth(y, m))}`
			};
		}
		case 'year':
			return { from: `${pad(year, 4)}-01-01`, to: `${pad(year, 4)}-12-31` };
		case 'custom': {
			const out: { from?: string; to?: string } = {};
			if (filter.from) out.from = filter.from;
			if (filter.to) out.to = filter.to;
			return out;
		}
		default:
			return {};
	}
}

/** Newest first: date, then entry time, then id (all descending). */
export function compareTxDesc(a: Tx, b: Tx): number {
	if (a.date !== b.date) return a.date < b.date ? 1 : -1;
	if (a.ts !== b.ts) return a.ts < b.ts ? 1 : -1;
	return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

function refName(ledger: Ledger, id: string): string {
	return ledger.accounts.get(id)?.name ?? ledger.categories.get(id)?.name ?? '';
}

/** Transactions matching `filter`, newest first. */
export function filterTxs(ledger: Ledger, filter: TxFilter, today: string): Tx[] {
	const { from, to } = periodRange(filter, today);
	const tokens = normalizeSearch(filter.text).split(' ').filter(Boolean);
	const accounts = new Set(filter.accounts);
	const categories = new Set(filter.categories);
	const kinds = new Set(filter.kinds);

	const out: Tx[] = [];
	for (const tx of ledger.txs.values()) {
		if (from !== undefined && tx.date < from) continue;
		if (to !== undefined && tx.date > to) continue;
		if (accounts.size > 0 && !accounts.has(tx.from) && !accounts.has(tx.to)) continue;
		if (categories.size > 0 && !categories.has(tx.from) && !categories.has(tx.to)) continue;
		if (kinds.size > 0 && !kinds.has(txKind(ledger, tx))) continue;
		if (tokens.length > 0) {
			const hay = normalizeSearch(
				`${tx.note ?? ''} ${refName(ledger, tx.from)} ${refName(ledger, tx.to)}`
			);
			if (!tokens.every((t) => hay.includes(t))) continue;
		}
		out.push(tx);
	}
	return out.sort(compareTxDesc);
}

export interface CurrencySums {
	/** Money out, positive minor units. */
	out: number;
	/** Money in, positive minor units. */
	in: number;
	/** `in - out`. */
	net: number;
}

function bump(sums: Map<string, CurrencySums>, currency: string, delta: number): void {
	if (delta === 0) return;
	let s = sums.get(currency);
	if (!s) {
		s = { out: 0, in: 0, net: 0 };
		sums.set(currency, s);
	}
	if (delta > 0) s.in += delta;
	else s.out -= delta;
	s.net = s.in - s.out;
}

/**
 * Out / in / net per currency over `txs`. With accounts selected, it's the money that
 * entered or left those accounts (a transfer between two of them nets out); otherwise
 * expenses count as out and income as in, and transfers don't count. The book's
 * currency comes first, then alphabetical.
 */
export function sumTxs(
	ledger: Ledger,
	txs: readonly Tx[],
	accounts: readonly string[] = []
): Map<string, CurrencySums> {
	const sums = new Map<string, CurrencySums>();
	const selected = accounts.filter((id) => ledger.accounts.has(id));

	for (const tx of txs) {
		if (selected.length > 0) {
			// Per currency, since a cross-currency transfer moves two different amounts.
			const deltas = new Map<string, number>();
			for (const id of selected) {
				const acc = ledger.accounts.get(id)!;
				let d = 0;
				if (tx.to === id) d += tx.toAmount ?? tx.amount;
				if (tx.from === id) d -= tx.amount;
				if (d !== 0) deltas.set(acc.currency, (deltas.get(acc.currency) ?? 0) + d);
			}
			for (const [cur, d] of deltas) bump(sums, cur, d);
			continue;
		}
		const kind = txKind(ledger, tx);
		if (kind === 'expense') {
			const cur = ledger.accounts.get(tx.from)?.currency ?? ledger.book.currency;
			bump(sums, cur, -tx.amount);
		} else if (kind === 'income') {
			const cur = ledger.accounts.get(tx.to)?.currency ?? ledger.book.currency;
			bump(sums, cur, tx.toAmount ?? tx.amount);
		}
	}

	const book = ledger.book.currency;
	const ordered = new Map<string, CurrencySums>();
	const keys = [...sums.keys()].sort((a, b) =>
		a === book ? -1 : b === book ? 1 : a < b ? -1 : a > b ? 1 : 0
	);
	for (const k of keys) ordered.set(k, sums.get(k)!);
	return ordered;
}
