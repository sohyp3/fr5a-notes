import { DEFAULT_CURRENCY, fromDecimal, toDecimal } from './amount';
import {
	isKnownOp,
	type AccountData,
	isValidDate,
	type AccountKind,
	type CategoryKind,
	type Op,
	type PresetSign,
	type ReconOp,
	type TxOp
} from './ops';

export const ADJUSTMENTS_CATEGORY_ID = 'c-adjust';

export interface Book {
	currency: string;
	ts?: string;
}

export interface Account {
	id: string;
	name: string;
	kind: AccountKind;
	currency: string;
	/** Signed integer minor units. */
	opening: number;
	archived: boolean;
	/** Display position (lower first); unset sorts after every ordered account. */
	order?: number;
	ts: string;
}

export interface Category {
	id: string;
	name: string;
	kind: CategoryKind;
	archived: boolean;
	ts: string;
}

export interface Preset {
	id: string;
	name: string;
	sign: PresetSign;
	amount?: string;
	from?: string;
	to?: string;
	note?: string;
	ts: string;
}

export interface Tx {
	id: string;
	date: string;
	/** Positive integer minor units (in `from` currency, or `to` currency for inflows). */
	amount: number;
	from: string;
	to: string;
	/** Positive integer minor units in `to` account's currency (cross-currency transfer). */
	toAmount?: number;
	note?: string;
	recon?: string;
	ts: string;
}

export interface Recon {
	id: string;
	account: string;
	date: string;
	/** Signed integer minor units. */
	balance: number;
	adjustment?: string;
	ts: string;
}

export interface Budget {
	id: string;
	name: string;
	/** Expense category ids (unknown / deleted ones are kept, and count nothing). */
	categories: string[];
	/** Positive integer minor units per month in `currency`. */
	amount: number;
	currency: string;
	/** False for a lump sum paid once a month (no daily pace). */
	paced: boolean;
	archived: boolean;
	ts: string;
}

export interface Ledger {
	book: Book;
	accounts: Map<string, Account>;
	categories: Map<string, Category>;
	presets: Map<string, Preset>;
	txs: Map<string, Tx>;
	recons: Map<string, Recon>;
	budgets: Map<string, Budget>;
}

export type TxKind = 'expense' | 'income' | 'transfer';

export interface TxDraft {
	date?: string;
	/** Integer minor units (or null when unparsed). */
	amount: number | null;
	from: string;
	to: string;
	/** Integer minor units for destination side of a cross-currency transfer. */
	toAmount?: number | null;
}

export interface CategoryTotals {
	/** Net spending per expense category id → currency → minor units (refunds subtract). */
	expense: Map<string, Map<string, number>>;
	/** Net income per income category id → currency → minor units (reversals subtract). */
	income: Map<string, Map<string, number>>;
	/** Total spending per currency across all expense categories. */
	totalExpense: Map<string, number>;
	/** Total income per currency across all income categories. */
	totalIncome: Map<string, number>;
}

export interface ReconcileIds {
	/** Id for the `recon` op (e.g. `newId('r', device)`). */
	recon: string;
	/** Id for the adjustment `tx` op when diff !== 0 (e.g. `newId('t', device)`). */
	tx: string;
	/** ISO UTC timestamp for emitted ops (defaults to `new Date().toISOString()`). */
	ts?: string;
}

export interface ReconcileResult {
	/** Signed minor-unit difference `actualMinor - bookBalance`. */
	diff: number;
	/** Ops to append (empty adjustment when `diff === 0`). */
	ops: Op[];
}

function compareStrings(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Compare two ops for per-id last-write-wins precedence: greatest `(ts, file)`
 * wins. Uses parsed epoch ms first so variable-precision ISO strings order
 * chronologically, then raw `ts`, then `file` lexicographically.
 */
function compareOpOrder(a: Op, b: Op): number {
	const msA = Date.parse(a.ts);
	const msB = Date.parse(b.ts);
	if (!Number.isNaN(msA) && !Number.isNaN(msB) && msA !== msB) {
		return msA - msB;
	}
	const tsCmp = compareStrings(a.ts, b.ts);
	if (tsCmp !== 0) return tsCmp;
	return compareStrings(a.file ?? '', b.file ?? '');
}

/**
 * Fold ops from one or more device logs into a consistent `Ledger`.
 *
 * Per id, the op with the greatest `(ts, file)` wins (ties broken by input
 * order). A `del` tombstone deletes an id only when it is the newest op for
 * that id. Unknown/opaque ops are ignored safely.
 */
export function fold(ops: readonly Op[]): Ledger {
	const winners = new Map<string, Op>();
	for (let i = 0; i < ops.length; i++) {
		const op = ops[i];
		const prev = winners.get(op.id);
		if (!prev || compareOpOrder(op, prev) >= 0) {
			winners.set(op.id, op);
		}
	}

	let book: Book = { currency: DEFAULT_CURRENCY };
	const accounts = new Map<string, Account>();
	const categories = new Map<string, Category>();
	const presets = new Map<string, Preset>();
	const txs = new Map<string, Tx>();
	const recons = new Map<string, Recon>();
	const budgets = new Map<string, Budget>();
	const txOps: TxOp[] = [];
	const reconOps: ReconOp[] = [];

	// Pass 1: book, accounts, categories, presets (txs and recons depend on account currencies).
	for (const op of winners.values()) {
		if (!isKnownOp(op) || op.kind === 'del') continue;

		switch (op.kind) {
			case 'tx': {
				txOps.push(op);
				break;
			}
			case 'recon': {
				reconOps.push(op);
				break;
			}
			case 'book': {
				if (op.id === 'book') {
					const currency = op.data.currency.trim().toUpperCase() || DEFAULT_CURRENCY;
					book = { currency, ts: op.ts };
				}
				break;
			}
			case 'account': {
				const currency = op.data.currency.trim().toUpperCase() || DEFAULT_CURRENCY;
				const opening = fromDecimal(op.data.opening, currency);
				if (opening === null) break;
				const account: Account = {
					id: op.id,
					name: op.data.name,
					kind: op.data.kind,
					currency,
					opening,
					archived: Boolean(op.data.archived),
					ts: op.ts
				};
				if (op.data.order !== undefined) account.order = op.data.order;
				accounts.set(op.id, account);
				break;
			}
			case 'category': {
				categories.set(op.id, {
					id: op.id,
					name: op.data.name,
					kind: op.data.kind,
					archived: Boolean(op.data.archived),
					ts: op.ts
				});
				break;
			}
			case 'budget': {
				const currency = op.data.currency.toUpperCase();
				const amount = fromDecimal(op.data.amount, currency);
				if (amount === null || amount <= 0) break;
				budgets.set(op.id, {
					id: op.id,
					name: op.data.name,
					categories: [...op.data.categories],
					amount,
					currency,
					paced: op.data.paced !== false,
					archived: Boolean(op.data.archived),
					ts: op.ts
				});
				break;
			}
			case 'preset': {
				const preset: Preset = {
					id: op.id,
					name: op.data.name,
					sign: op.data.sign,
					ts: op.ts
				};
				if (op.data.amount !== undefined) preset.amount = op.data.amount;
				if (op.data.from !== undefined) preset.from = op.data.from;
				if (op.data.to !== undefined) preset.to = op.data.to;
				if (op.data.note !== undefined) preset.note = op.data.note;
				presets.set(op.id, preset);
				break;
			}
		}
	}

	// Pass 2: txs and recons, converting decimal amounts with the resolved account currency.
	for (let i = 0; i < txOps.length; i++) {
		const op = txOps[i];
		const d = op.data;
		const fromCurrency = accounts.get(d.from)?.currency ?? null;
		const toCurrency =
			fromCurrency === null || d.toAmount !== undefined
				? (accounts.get(d.to)?.currency ?? null)
				: null;
		const amountCurrency = fromCurrency ?? toCurrency ?? book.currency;
		const amount = fromDecimal(d.amount, amountCurrency);
		if (amount === null || amount <= 0) continue;

		let toAmount: number | undefined;
		if (d.toAmount !== undefined) {
			const toAmountCurrency = toCurrency ?? amountCurrency;
			const parsedTo = fromDecimal(d.toAmount, toAmountCurrency);
			if (parsedTo === null || parsedTo <= 0) continue;
			toAmount = parsedTo;
		}

		const tx: Tx = {
			id: op.id,
			date: d.date,
			amount,
			from: d.from,
			to: d.to,
			ts: op.ts
		};
		if (toAmount !== undefined) tx.toAmount = toAmount;
		if (d.note !== undefined) tx.note = d.note;
		if (d.recon !== undefined) tx.recon = d.recon;
		txs.set(op.id, tx);
	}

	for (let i = 0; i < reconOps.length; i++) {
		const op = reconOps[i];
		const d = op.data;
		const currency = accounts.get(d.account)?.currency ?? book.currency;
		const bal = fromDecimal(d.balance, currency);
		if (bal === null) continue;

		const recon: Recon = {
			id: op.id,
			account: d.account,
			date: d.date,
			balance: bal,
			ts: op.ts
		};
		if (d.adjustment !== undefined) recon.adjustment = d.adjustment;
		recons.set(op.id, recon);
	}

	return { book, accounts, categories, presets, txs, recons, budgets };
}

/**
 * Signed minor-unit impact of `tx` from `accountId`'s perspective:
 * positive when entering `accountId`, negative when leaving, 0 otherwise.
 */
export function signedFor(
	_ledger: Ledger,
	tx: Pick<Tx, 'from' | 'to' | 'amount' | 'toAmount'>,
	accountId: string
): number {
	let delta = 0;
	if (tx.to === accountId) delta += tx.toAmount ?? tx.amount;
	if (tx.from === accountId) delta -= tx.amount;
	return delta === 0 ? 0 : delta;
}

/**
 * Current balance of `accountId` in integer minor units, optionally restricted
 * to transactions on or before `upTo` (`YYYY-MM-DD`).
 *
 * `opening + Σ incoming − Σ outgoing`, where incoming uses `toAmount ?? amount`.
 * A liability account goes negative when you owe.
 */
export function balance(ledger: Ledger, accountId: string, upTo?: string): number {
	const account = ledger.accounts.get(accountId);
	if (!account) return 0;

	let total = account.opening;
	for (const tx of ledger.txs.values()) {
		if (upTo !== undefined && tx.date > upTo) continue;
		if (tx.to === accountId) total += tx.toAmount ?? tx.amount;
		if (tx.from === accountId) total -= tx.amount;
	}
	return total === 0 ? 0 : total;
}

/**
 * Net balance per currency across all non-archived accounts.
 * The book's default currency is ordered first, followed alphabetically.
 */
export function totals(ledger: Ledger): Map<string, number> {
	const balances = new Map<string, number>();
	for (const acc of ledger.accounts.values()) {
		if (!acc.archived) balances.set(acc.id, acc.opening);
	}

	for (const tx of ledger.txs.values()) {
		const toBal = balances.get(tx.to);
		if (toBal !== undefined) balances.set(tx.to, toBal + (tx.toAmount ?? tx.amount));
		const fromBal = balances.get(tx.from);
		if (fromBal !== undefined) balances.set(tx.from, fromBal - tx.amount);
	}

	const raw = new Map<string, number>();
	for (const [id, bal] of balances) {
		const acc = ledger.accounts.get(id)!;
		const next = (raw.get(acc.currency) ?? 0) + bal;
		raw.set(acc.currency, next === 0 ? 0 : next);
	}

	const currencies = [...raw.keys()].sort((a, b) => {
		if (a === ledger.book.currency) return -1;
		if (b === ledger.book.currency) return 1;
		return compareStrings(a, b);
	});
	const ordered = new Map<string, number>();
	for (const cur of currencies) ordered.set(cur, raw.get(cur)!);
	return ordered;
}

function addNestedTotal(
	outer: Map<string, Map<string, number>>,
	catId: string,
	currency: string,
	delta: number
): void {
	let byCur = outer.get(catId);
	if (!byCur) {
		byCur = new Map<string, number>();
		outer.set(catId, byCur);
	}
	const next = (byCur.get(currency) ?? 0) + delta;
	byCur.set(currency, next === 0 ? 0 : next);
}

function addCurrencyTotal(map: Map<string, number>, currency: string, delta: number): void {
	const next = (map.get(currency) ?? 0) + delta;
	map.set(currency, next === 0 ? 0 : next);
}

/**
 * Spending (expense) and income totals per category per currency over `[from, to]`
 * (inclusive `YYYY-MM-DD` bounds; omitted bounds are unbounded).
 *
 * A refund from an expense category back into an account subtracts from that
 * category's spending; a reversal from an account to an income category
 * subtracts from that category's income.
 */
export function categoryTotals(ledger: Ledger, from?: string, to?: string): CategoryTotals {
	const expense = new Map<string, Map<string, number>>();
	const income = new Map<string, Map<string, number>>();
	const totalExpense = new Map<string, number>();
	const totalIncome = new Map<string, number>();

	for (const tx of ledger.txs.values()) {
		if (from !== undefined && tx.date < from) continue;
		if (to !== undefined && tx.date > to) continue;

		const fromCat = ledger.categories.get(tx.from);
		const toCat = ledger.categories.get(tx.to);
		if (fromCat && toCat) continue;
		if (!fromCat && !toCat) continue;

		if (toCat) {
			const currency = ledger.accounts.get(tx.from)?.currency ?? ledger.book.currency;
			if (toCat.kind === 'expense') {
				addNestedTotal(expense, toCat.id, currency, tx.amount);
				addCurrencyTotal(totalExpense, currency, tx.amount);
			} else {
				addNestedTotal(income, toCat.id, currency, -tx.amount);
				addCurrencyTotal(totalIncome, currency, -tx.amount);
			}
		} else if (fromCat) {
			const currency = ledger.accounts.get(tx.to)?.currency ?? ledger.book.currency;
			if (fromCat.kind === 'income') {
				addNestedTotal(income, fromCat.id, currency, tx.amount);
				addCurrencyTotal(totalIncome, currency, tx.amount);
			} else {
				addNestedTotal(expense, fromCat.id, currency, -tx.amount);
				addCurrencyTotal(totalExpense, currency, -tx.amount);
			}
		}
	}

	return { expense, income, totalExpense, totalIncome };
}

/** Classify a transaction as `'expense'`, `'income'`, or `'transfer'`. */
export function txKind(ledger: Ledger, tx: Pick<Tx, 'from' | 'to'>): TxKind {
	const fromIsAccount = ledger.accounts.has(tx.from);
	const toIsAccount = ledger.accounts.has(tx.to);
	if (fromIsAccount && toIsAccount) return 'transfer';
	if (fromIsAccount) return 'expense';
	if (toIsAccount) return 'income';
	if (ledger.categories.has(tx.to)) return 'expense';
	if (ledger.categories.has(tx.from)) return 'income';
	return 'transfer';
}

/** Return an account's currency code, or `null` for a category / unknown ref. */
export function currencyOf(ledger: Ledger, ref: string): string | null {
	return ledger.accounts.get(ref)?.currency ?? null;
}

/**
 * Validate a transaction draft before writing it. Returns a human-readable
 * error string, or `null` when valid.
 */
export function validateTx(ledger: Ledger, draft: TxDraft): string | null {
	if (draft.date !== undefined && !isValidDate(draft.date)) {
		return 'Invalid date';
	}
	if (
		typeof draft.amount !== 'number' ||
		!Number.isSafeInteger(draft.amount) ||
		draft.amount <= 0
	) {
		return 'Amount must be greater than zero';
	}
	if (!draft.from) return 'Select a source';
	if (!draft.to) return 'Select a destination';
	if (draft.from === draft.to) return 'Source and destination must be different';

	const fromAcc = ledger.accounts.get(draft.from);
	const fromCat = ledger.categories.get(draft.from);
	if (!fromAcc && !fromCat) return 'Unknown source';

	const toAcc = ledger.accounts.get(draft.to);
	const toCat = ledger.categories.get(draft.to);
	if (!toAcc && !toCat) return 'Unknown destination';

	if (!fromAcc && !toAcc) return 'At least one side must be an account';

	const crossCurrency = Boolean(fromAcc && toAcc && fromAcc.currency !== toAcc.currency);
	if (crossCurrency) {
		if (
			typeof draft.toAmount !== 'number' ||
			!Number.isSafeInteger(draft.toAmount) ||
			draft.toAmount <= 0
		) {
			return 'Destination amount is required for cross-currency transfers';
		}
	} else if (draft.toAmount !== undefined && draft.toAmount !== null) {
		return 'Destination amount is only allowed for cross-currency transfers';
	}

	return null;
}

function localDateString(d: Date): string {
	const y = String(d.getFullYear()).padStart(4, '0');
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	return `${y}-${m}-${day}`;
}

function subtractDays(dateStr: string, days: number): string {
	const parts = dateStr.split('-');
	const dt = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]) - days));
	const y = String(dt.getUTCFullYear()).padStart(4, '0');
	const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
	const day = String(dt.getUTCDate()).padStart(2, '0');
	return `${y}-${m}-${day}`;
}

function presetMatchesTx(ledger: Ledger, preset: Preset, tx: Tx): boolean {
	if (
		preset.from === undefined &&
		preset.to === undefined &&
		preset.amount === undefined &&
		preset.note === undefined
	) {
		return false;
	}

	const kind = txKind(ledger, tx);
	if (preset.sign === '+' && kind !== 'income') return false;
	if (preset.sign === '-' && kind === 'income') return false;

	if (preset.from !== undefined && tx.from !== preset.from) return false;
	if (preset.to !== undefined && tx.to !== preset.to) return false;
	if (preset.note !== undefined && (tx.note ?? '').trim() !== preset.note.trim()) return false;

	if (preset.amount !== undefined) {
		const cur = currencyOf(ledger, tx.from) ?? currencyOf(ledger, tx.to) ?? ledger.book.currency;
		const presetMinor = fromDecimal(preset.amount, cur);
		if (presetMinor === null || tx.amount !== presetMinor) return false;
	}

	return true;
}

/**
 * Count how often each account, category, and preset was used over the last
 * 90 days (for picker boost ordering).
 */
export function usage(ledger: Ledger, today?: string | Date): Map<string, number> {
	const todayStr =
		typeof today === 'string'
			? today
			: today instanceof Date
				? localDateString(today)
				: localDateString(new Date());
	const cutoff = subtractDays(todayStr, 90);

	const counts = new Map<string, number>();
	const presets = [...ledger.presets.values()];

	const bump = (id: string) => {
		counts.set(id, (counts.get(id) ?? 0) + 1);
	};

	for (const tx of ledger.txs.values()) {
		if (tx.date < cutoff) continue;
		bump(tx.from);
		bump(tx.to);
		for (const preset of presets) {
			if (presetMatchesTx(ledger, preset, tx)) bump(preset.id);
		}
	}

	return counts;
}

/**
 * Reconcile `accountId` against its real balance (`actualMinor`) as of `date`.
 *
 * Emits:
 * - an `Adjustments` expense category (`c-adjust`) if `diff !== 0` and missing;
 * - an adjustment `tx` into or out of `accountId` if `diff !== 0`;
 * - a `recon` op recording the verified balance (and adjustment tx id if any).
 */
export function reconcile(
	ledger: Ledger,
	accountId: string,
	actualMinor: number,
	date: string,
	ids: ReconcileIds
): ReconcileResult {
	const account = ledger.accounts.get(accountId);
	if (!account) {
		throw new Error(`Unknown account: ${accountId}`);
	}
	if (!Number.isSafeInteger(actualMinor)) {
		throw new RangeError(`Expected safe integer actualMinor, got ${actualMinor}`);
	}
	if (!isValidDate(date)) {
		throw new RangeError(`Invalid reconciliation date: ${date}`);
	}

	const current = balance(ledger, accountId, date);
	const rawDiff = actualMinor - current;
	const diff = rawDiff === 0 ? 0 : rawDiff;
	const ts = ids.ts ?? new Date().toISOString();
	const ops: Op[] = [];

	if (diff === 0) {
		ops.push({
			ts,
			kind: 'recon',
			id: ids.recon,
			data: {
				account: accountId,
				date,
				balance: toDecimal(actualMinor, account.currency)
			}
		});
		return { diff: 0, ops };
	}

	if (!ledger.categories.has(ADJUSTMENTS_CATEGORY_ID)) {
		ops.push({
			ts,
			kind: 'category',
			id: ADJUSTMENTS_CATEGORY_ID,
			data: {
				name: 'Adjustments',
				kind: 'expense'
			}
		});
	}

	const from = diff > 0 ? ADJUSTMENTS_CATEGORY_ID : accountId;
	const to = diff > 0 ? accountId : ADJUSTMENTS_CATEGORY_ID;

	ops.push({
		ts,
		kind: 'tx',
		id: ids.tx,
		data: {
			date,
			amount: toDecimal(Math.abs(diff), account.currency),
			from,
			to,
			note: 'Reconciliation adjustment',
			recon: ids.recon
		}
	});

	ops.push({
		ts,
		kind: 'recon',
		id: ids.recon,
		data: {
			account: accountId,
			date,
			balance: toDecimal(actualMinor, account.currency),
			adjustment: ids.tx
		}
	});

	return { diff, ops };
}

/** The op data that writes `acc` back as it is (for edits that change one field). */
export function accountData(acc: Account): AccountData {
	const data: AccountData = {
		name: acc.name,
		kind: acc.kind,
		currency: acc.currency,
		opening: toDecimal(acc.opening, acc.currency)
	};
	if (acc.archived) data.archived = true;
	if (acc.order !== undefined) data.order = acc.order;
	return data;
}

/** Accounts in display order: by `order`, unordered ones after, otherwise as folded. */
export function sortAccounts(accounts: Iterable<Account>): Account[] {
	const list = [...accounts];
	const key = (a: Account) => (a.order === undefined ? Number.POSITIVE_INFINITY : a.order);
	return list
		.map((acc, i) => ({ acc, i }))
		.sort((x, y) => key(x.acc) - key(y.acc) || x.i - y.i)
		.map((x) => x.acc);
}

/**
 * How many transactions and reconciliations reference `id` (an account or a
 * category). Presets don't count: a preset pointing at a deleted entity just
 * leaves that field empty.
 */
export function refCount(ledger: Ledger, id: string): number {
	let n = 0;
	for (const tx of ledger.txs.values()) {
		if (tx.from === id || tx.to === id) n++;
	}
	for (const r of ledger.recons.values()) {
		if (r.account === id) n++;
	}
	return n;
}

/** The latest reconciliation of `accountId` (by date, then by when it was recorded). */
export function lastRecon(ledger: Ledger, accountId: string): Recon | undefined {
	let best: Recon | undefined;
	for (const r of ledger.recons.values()) {
		if (r.account !== accountId) continue;
		if (!best || r.date > best.date || (r.date === best.date && r.ts > best.ts)) best = r;
	}
	return best;
}
