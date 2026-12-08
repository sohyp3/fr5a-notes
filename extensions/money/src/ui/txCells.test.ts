import { describe, expect, it } from 'vitest';
import { cellText, editCell, resolveRef, txData } from './txCells';
import { sampleLedger } from './testLedger';

const ledger = sampleLedger();
const tx = (id: string) => ledger.txs.get(id)!;

describe('cellText', () => {
	it('signs amounts by kind and names both sides', () => {
		expect(cellText(ledger, tx('t-1'), 'amount')).toBe('-12.50');
		expect(cellText(ledger, tx('t-3'), 'amount')).toBe('+2000.00');
		expect(cellText(ledger, tx('t-4'), 'amount')).toBe('50.00');
		expect(cellText(ledger, tx('t-1'), 'from')).toBe('Cash');
		expect(cellText(ledger, tx('t-1'), 'to')).toBe('Groceries');
		expect(cellText(ledger, tx('t-6'), 'currency')).toBe('USD → EUR');
		expect(cellText(ledger, tx('t-3'), 'note')).toBe('');
	});
});

describe('txData', () => {
	it('round-trips a transaction, cross-currency amount included', () => {
		expect(txData(ledger, tx('t-6'))).toEqual({
			date: '2026-03-05',
			amount: '100.00',
			from: 'a-bank',
			to: 'a-eur',
			toAmount: '92.00'
		});
	});
});

describe('resolveRef', () => {
	it('takes one fuzzy match or an exact name, nothing ambiguous', () => {
		expect(resolveRef(ledger, 'groc', 'c-eat')).toBe('c-groc');
		expect(resolveRef(ledger, 'cash', 'c-eat')).toBe('a-cash');
		expect(resolveRef(ledger, 'a', 'c-eat')).toBeNull();
		expect(resolveRef(ledger, 'nothing here', 'c-eat')).toBeNull();
		expect(resolveRef(ledger, '', 'c-eat')).toBeNull();
	});
});

describe('editCell', () => {
	it('checks the date format', () => {
		expect(editCell(ledger, tx('t-1'), 'date', '2026-03-09')).toMatchObject({
			ok: true,
			data: { date: '2026-03-09', amount: '12.50' }
		});
		expect(editCell(ledger, tx('t-1'), 'date', '03/09/2026').ok).toBe(false);
		expect(editCell(ledger, tx('t-1'), 'date', '2026-02-30').ok).toBe(false);
	});

	it('parses amounts and keeps the direction when the sign agrees or is left out', () => {
		expect(editCell(ledger, tx('t-1'), 'amount', '-20')).toMatchObject({
			ok: true,
			data: { amount: '20.00', from: 'a-cash', to: 'c-groc' }
		});
		expect(editCell(ledger, tx('t-1'), 'amount', '1,234.5')).toMatchObject({
			ok: true,
			data: { amount: '1234.50', from: 'a-cash' }
		});
		expect(editCell(ledger, tx('t-1'), 'amount', '0').ok).toBe(false);
		expect(editCell(ledger, tx('t-1'), 'amount', 'abc').ok).toBe(false);
	});

	it('turns an expense around on a + sign, and income on a - sign', () => {
		expect(editCell(ledger, tx('t-1'), 'amount', '+12.50')).toMatchObject({
			ok: true,
			data: { from: 'c-groc', to: 'a-cash', amount: '12.50' }
		});
		expect(editCell(ledger, tx('t-3'), 'amount', '-2000')).toMatchObject({
			ok: true,
			data: { from: 'a-bank', to: 'c-sal' }
		});
		// Transfers have no sign to flip.
		expect(editCell(ledger, tx('t-4'), 'amount', '-60')).toMatchObject({
			ok: true,
			data: { from: 'a-bank', to: 'a-cash', amount: '60.00' }
		});
		// Editing the amount of a cross-currency transfer preserves its destination amount.
		expect(editCell(ledger, tx('t-6'), 'amount', '110')).toMatchObject({
			ok: true,
			data: { from: 'a-bank', to: 'a-eur', amount: '110.00', toAmount: '92.00' }
		});
		// Signed math expressions evaluate left to right instead of negating the whole expression.
		expect(editCell(ledger, tx('t-1'), 'amount', '-10 + 2')).toMatchObject({
			ok: true,
			data: { from: 'a-cash', to: 'c-groc', amount: '8.00' }
		});
		expect(editCell(ledger, tx('t-1'), 'amount', '-10 - 5')).toMatchObject({
			ok: true,
			data: { from: 'a-cash', to: 'c-groc', amount: '15.00' }
		});
	});

	it('resolves from / to by name and refuses what makes the transaction invalid', () => {
		expect(editCell(ledger, tx('t-1'), 'to', 'eating')).toMatchObject({
			ok: true,
			data: { to: 'c-eat' }
		});
		expect(editCell(ledger, tx('t-1'), 'from', 'bank')).toMatchObject({
			ok: true,
			data: { from: 'a-bank' }
		});
		// Two categories: no account left.
		expect(editCell(ledger, tx('t-1'), 'from', 'salary').ok).toBe(false);
		// Ambiguous text reverts.
		expect(editCell(ledger, tx('t-1'), 'to', 'a').ok).toBe(false);
		// A cross-currency pair needs the destination amount from the form.
		expect(editCell(ledger, tx('t-4'), 'to', 'euro')).toMatchObject({ ok: false });
	});

	it('re-reads the amount in the new account currency', () => {
		expect(editCell(ledger, tx('t-1'), 'from', 'yen')).toMatchObject({ ok: false });
		expect(editCell(ledger, tx('t-6'), 'from', 'cash')).toMatchObject({
			ok: true,
			data: { from: 'a-cash', to: 'a-eur', amount: '100.00', toAmount: '92.00' }
		});
		// Same currency on both sides drops the destination amount.
		const r = editCell(ledger, tx('t-6'), 'to', 'cash');
		expect(r).toMatchObject({ ok: true, data: { from: 'a-bank', to: 'a-cash', amount: '100.00' } });
		expect(r.ok && 'toAmount' in r.data).toBe(false);
	});

	it('sets or clears the note and keeps currency read-only', () => {
		expect(editCell(ledger, tx('t-1'), 'note', '  ')).toMatchObject({ ok: true });
		const cleared = editCell(ledger, tx('t-1'), 'note', '');
		expect(cleared.ok && 'note' in cleared.data).toBe(false);
		expect(editCell(ledger, tx('t-1'), 'currency', 'EUR').ok).toBe(false);
	});
});

describe('adjustments', () => {
	const adj = { ...tx('t-1'), recon: 'r-1', note: 'Reconciliation adjustment' };
	it('labels the note cell and strips the label again on edit', () => {
		expect(cellText(ledger, adj, 'note')).toBe('Adjustment · Reconciliation adjustment');
		expect(cellText(ledger, { ...adj, note: undefined }, 'note')).toBe('Adjustment');
		const edited = editCell(ledger, adj, 'note', 'Adjustment · Bank fee');
		expect(edited.ok && edited.data.note).toBe('Bank fee');
		const cleared = editCell(ledger, adj, 'note', 'Adjustment');
		expect(cleared.ok && cleared.data.note).toBeUndefined();
		expect(cleared.ok && cleared.data.recon).toBe('r-1');
	});
});
