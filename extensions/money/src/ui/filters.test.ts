import { describe, expect, it } from 'vitest';
import {
	defaultFilter,
	filterTxs,
	isNarrowed,
	periodRange,
	shiftDate,
	sumTxs,
	type TxFilter
} from './filters';
import { sampleLedger } from './testLedger';

const TODAY = '2026-03-15';
const filter = (over: Partial<TxFilter> = {}): TxFilter => ({ ...defaultFilter(), ...over });
const ids = (over: Partial<TxFilter>) =>
	filterTxs(sampleLedger(), filter(over), TODAY).map((t) => t.id);

describe('periodRange', () => {
	it('covers this month, last month (across a year) and this year', () => {
		expect(periodRange(filter({ period: 'month' }), '2026-02-10')).toEqual({
			from: '2026-02-01',
			to: '2026-02-28'
		});
		expect(periodRange(filter({ period: 'last-month' }), '2026-01-10')).toEqual({
			from: '2025-12-01',
			to: '2025-12-31'
		});
		expect(periodRange(filter({ period: 'year' }), TODAY)).toEqual({
			from: '2026-01-01',
			to: '2026-12-31'
		});
		expect(periodRange(filter({ period: 'all' }), TODAY)).toEqual({});
	});

	it('uses open custom bounds', () => {
		expect(periodRange(filter({ period: 'custom', from: '2026-02-01' }), TODAY)).toEqual({
			from: '2026-02-01'
		});
	});

	it('shifts calendar dates without DST drift', () => {
		expect(shiftDate('2026-03-01', -1)).toBe('2026-02-28');
		expect(shiftDate('2026-01-01', -1)).toBe('2025-12-31');
		expect(shiftDate('2024-03-01', -1)).toBe('2024-02-29');
	});
});

describe('filterTxs', () => {
	it('defaults to this month, newest first', () => {
		expect(ids({})).toEqual(['t-6', 't-4', 't-2', 't-1', 't-3']);
	});

	it('filters by period', () => {
		expect(ids({ period: 'last-month' })).toEqual(['t-5']);
		expect(ids({ period: 'all' })).toHaveLength(7);
		expect(ids({ period: 'custom', from: '2026-02-01', to: '2026-03-02' })).toEqual([
			't-1',
			't-3',
			't-5'
		]);
	});

	it('matches text in the note and the from / to names, accent- and case-insensitive', () => {
		expect(ids({ text: 'pizza' })).toEqual(['t-2']);
		expect(ids({ text: 'GROC' })).toEqual(['t-1']);
		expect(ids({ text: 'bank eur', period: 'all' })).toEqual(['t-6']);
	});

	it('filters by accounts and categories (either side) and by kind', () => {
		expect(ids({ accounts: ['a-cash'] })).toEqual(['t-4', 't-1']);
		expect(ids({ categories: ['c-groc'], period: 'all' })).toEqual(['t-1', 't-5']);
		expect(ids({ accounts: ['a-bank'], categories: ['c-eat'] })).toEqual(['t-2']);
		expect(ids({ kinds: ['income'] })).toEqual(['t-3']);
		expect(ids({ kinds: ['transfer'] })).toEqual(['t-6', 't-4']);
	});

	it('knows when it narrows beyond the period', () => {
		expect(isNarrowed(defaultFilter())).toBe(false);
		expect(isNarrowed(filter({ kinds: ['expense'] }))).toBe(true);
	});
});

describe('sumTxs', () => {
	it('counts expenses out and income in, without transfers', () => {
		const ledger = sampleLedger();
		const sums = sumTxs(ledger, filterTxs(ledger, defaultFilter(), TODAY));
		expect([...sums.entries()]).toEqual([['USD', { out: 2050, in: 200000, net: 197950 }]]);
	});

	it('counts what entered or left the selected accounts, per currency', () => {
		const ledger = sampleLedger();
		const f = filter({ accounts: ['a-bank', 'a-eur'] });
		const sums = sumTxs(ledger, filterTxs(ledger, f, TODAY), f.accounts);
		expect(sums.get('USD')).toEqual({ out: 800 + 5000 + 10000, in: 200000, net: 184200 });
		expect(sums.get('EUR')).toEqual({ out: 0, in: 9200, net: 9200 });
		expect([...sums.keys()]).toEqual(['USD', 'EUR']);
	});

	it('nets a transfer between two selected accounts to nothing', () => {
		const ledger = sampleLedger();
		const f = filter({ accounts: ['a-bank', 'a-cash'], kinds: ['transfer'] });
		const sums = sumTxs(ledger, filterTxs(ledger, f, TODAY), f.accounts);
		// t-4 nets out; t-6 leaves Bank.
		expect(sums.get('USD')).toEqual({ out: 10000, in: 0, net: -10000 });
	});
});
