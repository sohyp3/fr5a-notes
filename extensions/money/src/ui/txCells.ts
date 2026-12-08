import { fromDecimal, parseAmount, parseSignedAmountExpr, toDecimal } from '../ledger/amount';
import { isValidDate, type TxData } from '../ledger/ops';
import { normalizeSearch, rank } from '../ledger/rank';
import { currencyOf, txKind, validateTx, type Ledger, type Tx } from '../ledger/state';

/** Columns of the transactions grid. */
export type CellKey = 'date' | 'amount' | 'currency' | 'from' | 'to' | 'note';

export const CELL_TITLES: Readonly<Record<CellKey, string>> = {
	date: 'Date',
	amount: 'Amount',
	currency: 'Currency',
	from: 'From',
	to: 'To',
	note: 'Note'
};

/** Label of reconciliation adjustments (txs carrying a `recon`) in lists and the grid. */
export const ADJUSTMENT_LABEL = 'Adjustment';
const ADJUSTMENT_PREFIX = /^Adjustment(?:\s*·\s*|$)/;

/** Currency the `amount` of `tx` is written in (its source account, else its destination). */
export function amountCurrency(ledger: Ledger, tx: Pick<Tx, 'from' | 'to'>): string {
	return currencyOf(ledger, tx.from) ?? currencyOf(ledger, tx.to) ?? ledger.book.currency;
}

function refName(ledger: Ledger, id: string): string {
	return ledger.accounts.get(id)?.name ?? ledger.categories.get(id)?.name ?? id;
}

/** The text of one cell: amounts are signed by kind (expense `-`, income `+`, transfer bare). */
export function cellText(ledger: Ledger, tx: Tx, key: CellKey): string {
	switch (key) {
		case 'date':
			return tx.date;
		case 'amount': {
			const text = toDecimal(tx.amount, amountCurrency(ledger, tx));
			const kind = txKind(ledger, tx);
			return kind === 'expense' ? `-${text}` : kind === 'income' ? `+${text}` : text;
		}
		case 'currency': {
			const cur = amountCurrency(ledger, tx);
			const to = currencyOf(ledger, tx.to);
			return tx.toAmount !== undefined && to && to !== cur ? `${cur} → ${to}` : cur;
		}
		case 'from':
			return refName(ledger, tx.from);
		case 'to':
			return refName(ledger, tx.to);
		case 'note':
			// Adjustments carry their label in the note cell; `editCell` strips it again.
			if (tx.recon !== undefined) {
				return tx.note ? `${ADJUSTMENT_LABEL} · ${tx.note}` : ADJUSTMENT_LABEL;
			}
			return tx.note ?? '';
	}
}

/** The op data that rewrites `tx` as it is. */
export function txData(ledger: Ledger, tx: Tx): TxData {
	const data: TxData = {
		date: tx.date,
		amount: toDecimal(tx.amount, amountCurrency(ledger, tx)),
		from: tx.from,
		to: tx.to
	};
	if (tx.toAmount !== undefined) {
		data.toAmount = toDecimal(tx.toAmount, currencyOf(ledger, tx.to) ?? ledger.book.currency);
	}
	if (tx.note !== undefined) data.note = tx.note;
	if (tx.recon !== undefined) data.recon = tx.recon;
	return data;
}

export type CellEdit = { ok: true; data: TxData } | { ok: false; error: string };

/**
 * Resolve typed account / category text: a single fuzzy match, or an exact name.
 * Archived entries only match the one already on the transaction.
 */
export function resolveRef(ledger: Ledger, text: string, current: string): string | null {
	const q = normalizeSearch(text);
	if (!q) return null;
	const items: { id: string; label: string }[] = [];
	for (const a of ledger.accounts.values()) {
		if (!a.archived || a.id === current) items.push({ id: a.id, label: a.name });
	}
	for (const c of ledger.categories.values()) {
		if (!c.archived || c.id === current) items.push({ id: c.id, label: c.name });
	}
	const exact = items.filter((i) => normalizeSearch(i.label) === q);
	if (exact.length === 1) return exact[0].id;
	if (exact.length > 1) return null;
	const matches = rank(text, items, (i) => i.label);
	return matches.length === 1 ? matches[0].id : null;
}

/**
 * Apply the text typed into one grid cell to `tx`. Returns the full op data to write,
 * or why the edit can't stand (the cell then reverts).
 */
export function editCell(ledger: Ledger, tx: Tx, key: CellKey, text: string): CellEdit {
	const data = txData(ledger, tx);
	let value = text.trim();
	if (key === 'note' && tx.recon !== undefined) value = value.replace(ADJUSTMENT_PREFIX, '').trim();

	switch (key) {
		case 'date':
			if (!isValidDate(value)) return { ok: false, error: 'Use a date like 2026-01-31' };
			data.date = value;
			return { ok: true, data };

		case 'note':
			if (value) data.note = value;
			else delete data.note;
			return { ok: true, data };

		case 'currency':
			return { ok: false, error: 'Currency follows the account' };

		case 'amount': {
			const cur = amountCurrency(ledger, tx);
			const first = value[0];
			const signed = first === '-' || first === '−' || first === '+';
			let minor: number | null;
			let signPositive = first === '+';
			if (signed) {
				const parsed = parseSignedAmountExpr(value, cur);
				if (parsed === null || parsed === 0) {
					return { ok: false, error: 'Amount must be greater than zero' };
				}
				signPositive = parsed > 0;
				minor = Math.abs(parsed);
			} else {
				minor = parseAmount(value, cur);
				if (minor === null || minor <= 0) {
					return { ok: false, error: 'Amount must be greater than zero' };
				}
			}
			const kind = txKind(ledger, tx);
			let from = tx.from;
			let to = tx.to;
			// A sign that contradicts the kind turns the transaction around (an expense
			// becomes a refund into the account, income a reversal out of it).
			if (signed && kind !== 'transfer' && signPositive !== (kind === 'income')) {
				from = tx.to;
				to = tx.from;
			}
			const error = validateTx(ledger, {
				date: tx.date,
				amount: minor,
				from,
				to,
				toAmount: tx.toAmount
			});
			if (error) return { ok: false, error };
			data.from = from;
			data.to = to;
			data.amount = toDecimal(minor, amountCurrency(ledger, { from, to }));
			return { ok: true, data };
		}

		case 'from':
		case 'to': {
			const id = resolveRef(ledger, value, tx[key]);
			if (!id) return { ok: false, error: `No single match for “${value}”` };
			if (id === tx[key]) return { ok: true, data };
			const next = { from: tx.from, to: tx.to, [key]: id };
			// Keep the amount as written; it must still fit the new account's currency.
			const oldCur = amountCurrency(ledger, tx);
			const newCur = amountCurrency(ledger, next);
			const amount = fromDecimal(toDecimal(tx.amount, oldCur), newCur);
			if (amount === null) return { ok: false, error: `Amount doesn't fit ${newCur}` };

			const fromAcc = ledger.accounts.get(next.from);
			const toAcc = ledger.accounts.get(next.to);
			const cross = Boolean(fromAcc && toAcc && fromAcc.currency !== toAcc.currency);
			let toAmount: number | undefined;
			if (cross) {
				if (tx.toAmount === undefined || key === 'to') {
					return { ok: false, error: 'Different currencies: edit it in the form' };
				}
				toAmount = tx.toAmount;
			}
			const error = validateTx(ledger, {
				date: tx.date,
				amount,
				from: next.from,
				to: next.to,
				toAmount
			});
			if (error) return { ok: false, error };
			data.from = next.from;
			data.to = next.to;
			data.amount = toDecimal(amount, newCur);
			if (toAmount !== undefined) {
				data.toAmount = toDecimal(toAmount, toAcc!.currency);
			} else {
				delete data.toAmount;
			}
			return { ok: true, data };
		}
	}
}
