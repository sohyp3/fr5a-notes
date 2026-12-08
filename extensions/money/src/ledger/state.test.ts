import { describe, expect, it } from 'vitest';
import { opLine, parseLog, type Op } from './ops';
import {
	accountData,
	ADJUSTMENTS_CATEGORY_ID,
	balance,
	categoryTotals,
	currencyOf,
	fold,
	reconcile,
	refCount,
	signedFor,
	sortAccounts,
	totals,
	txKind,
	usage,
	validateTx
} from './state';

function baseOps(): Op[] {
	return [
		{
			ts: '2026-11-01T08:00:00.000Z',
			kind: 'book',
			id: 'book',
			data: { currency: 'USD' },
			file: 'log-a.md'
		},
		{
			ts: '2026-11-01T08:01:00.000Z',
			kind: 'account',
			id: 'a-cash',
			data: { name: 'Cash', kind: 'asset', currency: 'USD', opening: '100.00' },
			file: 'log-a.md'
		},
		{
			ts: '2026-11-01T08:02:00.000Z',
			kind: 'account',
			id: 'a-card',
			data: { name: 'Credit Card', kind: 'liability', currency: 'USD', opening: '-50.00' },
			file: 'log-a.md'
		},
		{
			ts: '2026-11-01T08:03:00.000Z',
			kind: 'account',
			id: 'a-jpy',
			data: { name: 'Japan Wallet', kind: 'asset', currency: 'JPY', opening: '5000' },
			file: 'log-a.md'
		},
		{
			ts: '2026-11-01T08:04:00.000Z',
			kind: 'account',
			id: 'a-old',
			data: {
				name: 'Old Bank',
				kind: 'asset',
				currency: 'USD',
				opening: '999.00',
				archived: true
			},
			file: 'log-a.md'
		},
		{
			ts: '2026-11-01T08:05:00.000Z',
			kind: 'category',
			id: 'c-food',
			data: { name: 'Groceries', kind: 'expense' },
			file: 'log-a.md'
		},
		{
			ts: '2026-11-01T08:06:00.000Z',
			kind: 'category',
			id: 'c-salary',
			data: { name: 'Salary', kind: 'income' },
			file: 'log-a.md'
		}
	];
}

describe('fold — multi-device merges, edits, and deletes out of order', () => {
	it('merges two device logs deterministically regardless of op arrival order', () => {
		const deviceA = [
			...baseOps(),
			{
				ts: '2026-12-01T10:00:00.000Z',
				kind: 'tx' as const,
				id: 't-1',
				data: { date: '2026-12-01', amount: '10.00', from: 'a-cash', to: 'c-food', note: 'v1' },
				file: 'log-a.md'
			},
			// Delete earlier than device B's edit — edit must win.
			{
				ts: '2026-12-01T10:05:00.000Z',
				kind: 'del' as const,
				id: 't-1',
				data: {},
				file: 'log-a.md'
			},
			// Tx deleted later by device B.
			{
				ts: '2026-12-01T11:00:00.000Z',
				kind: 'tx' as const,
				id: 't-2',
				data: { date: '2026-12-01', amount: '20.00', from: 'a-cash', to: 'c-food' },
				file: 'log-a.md'
			}
		];

		const deviceB: Op[] = [
			{
				ts: '2026-12-01T10:10:00.000Z',
				kind: 'tx',
				id: 't-1',
				data: { date: '2026-12-01', amount: '12.50', from: 'a-cash', to: 'c-food', note: 'v2' },
				file: 'log-b.md'
			},
			{
				ts: '2026-12-01T11:05:00.000Z',
				kind: 'del',
				id: 't-2',
				data: {},
				file: 'log-b.md'
			}
		];

		const logAText = deviceA.map(opLine).join('\n');
		const logBText = deviceB.map(opLine).join('\n');
		const opsA = parseLog(logAText, 'log-a.md');
		const opsB = parseLog(logBText, 'log-b.md');

		// Fold in both orders (A then B, and B then A) plus reversed.
		const merged1 = fold([...opsA, ...opsB]);
		const merged2 = fold([...opsB, ...opsA]);
		const merged3 = fold([...opsA, ...opsB].reverse());

		for (const ledger of [merged1, merged2, merged3]) {
			expect(ledger.txs.size).toBe(1);
			expect(ledger.txs.get('t-1')).toMatchObject({
				amount: 1250,
				note: 'v2'
			});
			expect(ledger.txs.has('t-2')).toBe(false);
		}
	});

	it('breaks identical-timestamp ties deterministically by filename', () => {
		const ts = '2026-12-02T12:00:00.000Z';
		const opA: Op = {
			ts,
			kind: 'tx',
			id: 't-tie',
			data: { date: '2026-12-02', amount: '10.00', from: 'a-cash', to: 'c-food', note: 'from A' },
			file: 'log-a.md'
		};
		const opB: Op = {
			ts,
			kind: 'tx',
			id: 't-tie',
			data: { date: '2026-12-02', amount: '25.00', from: 'a-cash', to: 'c-food', note: 'from B' },
			file: 'log-b.md'
		};

		const l1 = fold([...baseOps(), opA, opB]);
		const l2 = fold([...baseOps(), opB, opA]);
		expect(l1.txs.get('t-tie')?.amount).toBe(2500);
		expect(l2.txs.get('t-tie')?.amount).toBe(2500);
	});

	it('defaults book currency to USD and ignores unknown/opaque ops cleanly', () => {
		const ops = parseLog(
			'- 2026-12-01T00:00:00.000Z future f-1 {"hello":"world"}',
			'log-future.md'
		);
		const ledger = fold(ops);
		expect(ledger.book).toEqual({ currency: 'USD' });
		expect(ledger.accounts.size).toBe(0);
		expect(ledger.txs.size).toBe(0);
	});
});

describe('balances, liabilities, cross-currency transfers, and totals', () => {
	it('computes asset, liability, cross-currency transfer, upTo date, and totals', () => {
		const ops: Op[] = [
			...baseOps(),
			// Expense on credit card (liability goes more negative: -50 - 42.10 = -92.10).
			{
				ts: '2026-12-01T10:00:00.000Z',
				kind: 'tx',
				id: 't-cc',
				data: { date: '2026-12-01', amount: '42.10', from: 'a-card', to: 'c-food' }
			},
			// Pay part of credit card from Cash (Cash: 100 - 30 = 70; Card: -92.10 + 30 = -62.10).
			{
				ts: '2026-12-02T10:00:00.000Z',
				kind: 'tx',
				id: 't-pay',
				data: { date: '2026-12-02', amount: '30.00', from: 'a-cash', to: 'a-card' }
			},
			// Cross-currency transfer USD -> JPY (Cash: 70 - 10 = 60; JPY: 5000 + 1500 = 6500).
			{
				ts: '2026-12-03T10:00:00.000Z',
				kind: 'tx',
				id: 't-fx',
				data: {
					date: '2026-12-03',
					amount: '10.00',
					toAmount: '1500',
					from: 'a-cash',
					to: 'a-jpy'
				}
			},
			// JPY income (JPY: 6500 + 2000 = 8500).
			{
				ts: '2026-12-04T10:00:00.000Z',
				kind: 'tx',
				id: 't-jpy-in',
				data: { date: '2026-12-04', amount: '2000', from: 'c-salary', to: 'a-jpy' }
			}
		];

		const ledger = fold(ops);

		expect(balance(ledger, 'a-card')).toBe(-6210);
		expect(balance(ledger, 'a-card', '2026-12-01')).toBe(-9210);
		expect(balance(ledger, 'a-cash')).toBe(6000);
		expect(balance(ledger, 'a-cash', '2026-12-02')).toBe(7000);
		expect(balance(ledger, 'a-jpy')).toBe(8500);
		expect(balance(ledger, 'a-jpy', '2026-12-03')).toBe(6500);
		expect(balance(ledger, 'a-missing')).toBe(0);

		// signedFor checks each side's view of the cross-currency transfer.
		const fx = ledger.txs.get('t-fx')!;
		expect(signedFor(ledger, fx, 'a-cash')).toBe(-1000);
		expect(signedFor(ledger, fx, 'a-jpy')).toBe(1500);
		expect(signedFor(ledger, fx, 'a-card')).toBe(0);

		// txKind & currencyOf checks.
		expect(txKind(ledger, ledger.txs.get('t-cc')!)).toBe('expense');
		expect(txKind(ledger, ledger.txs.get('t-pay')!)).toBe('transfer');
		expect(txKind(ledger, fx)).toBe('transfer');
		expect(txKind(ledger, ledger.txs.get('t-jpy-in')!)).toBe('income');
		expect(currencyOf(ledger, 'a-cash')).toBe('USD');
		expect(currencyOf(ledger, 'a-jpy')).toBe('JPY');
		expect(currencyOf(ledger, 'c-food')).toBeNull();

		// totals excludes archived account a-old (999.00 USD).
		const byCur = totals(ledger);
		expect([...byCur.entries()]).toEqual([
			['USD', 6000 + -6210],
			['JPY', 8500]
		]);
	});
});

describe('categoryTotals', () => {
	it('computes spending and income per category per currency and subtracts refunds', () => {
		const ledger = fold([
			...baseOps(),
			{
				ts: '2026-11-28T10:00:00.000Z',
				kind: 'tx',
				id: 't-old',
				data: { date: '2026-11-28', amount: '99.00', from: 'a-cash', to: 'c-food' }
			},
			{
				ts: '2026-12-01T10:00:00.000Z',
				kind: 'tx',
				id: 't-buy',
				data: { date: '2026-12-01', amount: '50.00', from: 'a-card', to: 'c-food' }
			},
			// Refund from Groceries back to card: subtracts 15.00 from Groceries expense.
			{
				ts: '2026-12-02T10:00:00.000Z',
				kind: 'tx',
				id: 't-refund',
				data: { date: '2026-12-02', amount: '15.00', from: 'c-food', to: 'a-card' }
			},
			// Groceries in JPY.
			{
				ts: '2026-12-03T10:00:00.000Z',
				kind: 'tx',
				id: 't-jpy-food',
				data: { date: '2026-12-03', amount: '1200', from: 'a-jpy', to: 'c-food' }
			},
			// Salary income.
			{
				ts: '2026-12-04T10:00:00.000Z',
				kind: 'tx',
				id: 't-sal',
				data: { date: '2026-12-04', amount: '3000.00', from: 'c-salary', to: 'a-cash' }
			},
			// Transfer (must not appear in category totals).
			{
				ts: '2026-12-05T10:00:00.000Z',
				kind: 'tx',
				id: 't-xfer',
				data: { date: '2026-12-05', amount: '100.00', from: 'a-cash', to: 'a-card' }
			}
		]);

		const ct = categoryTotals(ledger, '2026-12-01', '2026-12-31');
		expect(ct.expense.get('c-food')?.get('USD')).toBe(3500);
		expect(ct.expense.get('c-food')?.get('JPY')).toBe(1200);
		expect(ct.income.get('c-salary')?.get('USD')).toBe(300000);
		expect(ct.totalExpense.get('USD')).toBe(3500);
		expect(ct.totalExpense.get('JPY')).toBe(1200);
		expect(ct.totalIncome.get('USD')).toBe(300000);
	});
});

describe('validateTx', () => {
	const ledger = fold(baseOps());

	it('accepts valid expenses, income, same-currency transfers, and cross-currency transfers', () => {
		expect(validateTx(ledger, { amount: 500, from: 'a-cash', to: 'c-food' })).toBeNull();
		expect(validateTx(ledger, { amount: 500, from: 'c-salary', to: 'a-cash' })).toBeNull();
		expect(validateTx(ledger, { amount: 500, from: 'a-cash', to: 'a-card' })).toBeNull();
		expect(
			validateTx(ledger, {
				date: '2026-12-06',
				amount: 1000,
				from: 'a-cash',
				to: 'a-jpy',
				toAmount: 1500
			})
		).toBeNull();
	});

	it('refuses invalid amounts, same-side, category->category, and mismatched toAmount', () => {
		expect(validateTx(ledger, { amount: 0, from: 'a-cash', to: 'c-food' })).not.toBeNull();
		expect(validateTx(ledger, { amount: -100, from: 'a-cash', to: 'c-food' })).not.toBeNull();
		expect(validateTx(ledger, { amount: null, from: 'a-cash', to: 'c-food' })).not.toBeNull();
		expect(validateTx(ledger, { amount: 1.5, from: 'a-cash', to: 'c-food' })).not.toBeNull();
		expect(validateTx(ledger, { amount: 500, from: 'a-cash', to: 'a-cash' })).not.toBeNull();
		expect(validateTx(ledger, { amount: 500, from: 'c-salary', to: 'c-food' })).not.toBeNull();
		expect(validateTx(ledger, { amount: 500, from: 'a-missing', to: 'c-food' })).not.toBeNull();
		expect(
			validateTx(ledger, { date: '2026-02-30', amount: 500, from: 'a-cash', to: 'c-food' })
		).not.toBeNull();

		// Cross-currency requires positive toAmount.
		expect(validateTx(ledger, { amount: 1000, from: 'a-cash', to: 'a-jpy' })).not.toBeNull();
		expect(
			validateTx(ledger, { amount: 1000, from: 'a-cash', to: 'a-jpy', toAmount: 0 })
		).not.toBeNull();

		// Same-currency and category txs refuse toAmount.
		expect(
			validateTx(ledger, { amount: 1000, from: 'a-cash', to: 'a-card', toAmount: 1000 })
		).not.toBeNull();
		expect(
			validateTx(ledger, { amount: 1000, from: 'a-cash', to: 'c-food', toAmount: 1000 })
		).not.toBeNull();
	});
});

describe('usage', () => {
	it('counts ref and preset uses over the last 90 days only', () => {
		const ledger = fold([
			...baseOps(),
			{
				ts: '2026-11-01T08:10:00.000Z',
				kind: 'preset',
				id: 'p-coffee',
				data: {
					name: 'Coffee',
					sign: '-',
					amount: '3.50',
					from: 'a-cash',
					to: 'c-food',
					note: 'Coffee'
				}
			},
			// 91 days before 2026-12-06 (2026-09-06): outside window.
			{
				ts: '2026-09-06T09:00:00.000Z',
				kind: 'tx',
				id: 't-stale',
				data: {
					date: '2026-09-06',
					amount: '3.50',
					from: 'a-cash',
					to: 'c-food',
					note: 'Coffee'
				}
			},
			// Exactly 90 days before 2026-12-06 (2026-09-07): inside window.
			{
				ts: '2026-09-07T09:00:00.000Z',
				kind: 'tx',
				id: 't-edge',
				data: {
					date: '2026-09-07',
					amount: '3.50',
					from: 'a-cash',
					to: 'c-food',
					note: 'Coffee'
				}
			},
			{
				ts: '2026-12-05T09:00:00.000Z',
				kind: 'tx',
				id: 't-recent',
				data: {
					date: '2026-12-05',
					amount: '3.50',
					from: 'a-cash',
					to: 'c-food',
					note: 'Coffee'
				}
			},
			{
				ts: '2026-12-06T09:00:00.000Z',
				kind: 'tx',
				id: 't-other',
				data: {
					date: '2026-12-06',
					amount: '20.00',
					from: 'a-card',
					to: 'c-food',
					note: 'Market'
				}
			}
		]);

		const counts = usage(ledger, '2026-12-06');
		expect(counts.get('a-cash')).toBe(2);
		expect(counts.get('a-card')).toBe(1);
		expect(counts.get('c-food')).toBe(3);
		expect(counts.get('p-coffee')).toBe(2);
		expect(counts.get('c-salary')).toBeUndefined();
	});
});

describe('reconcile', () => {
	it('emits c-adjust category + positive adjustment tx + recon when actual > book', () => {
		const initialOps = baseOps();
		const ledger = fold(initialOps); // a-cash opening = 100.00 (10000)

		const res = reconcile(ledger, 'a-cash', 10550, '2026-12-06', {
			recon: 'r-1',
			tx: 't-adj-1',
			ts: '2026-12-06T12:00:00.000Z'
		});

		expect(res.diff).toBe(550);
		expect(res.ops.map((o) => o.kind)).toEqual(['category', 'tx', 'recon']);
		expect(res.ops[0]).toMatchObject({
			kind: 'category',
			id: ADJUSTMENTS_CATEGORY_ID,
			data: { name: 'Adjustments', kind: 'expense' }
		});
		expect(res.ops[1]).toMatchObject({
			kind: 'tx',
			id: 't-adj-1',
			data: {
				date: '2026-12-06',
				amount: '5.50',
				from: ADJUSTMENTS_CATEGORY_ID,
				to: 'a-cash',
				recon: 'r-1'
			}
		});
		expect(res.ops[2]).toMatchObject({
			kind: 'recon',
			id: 'r-1',
			data: { account: 'a-cash', date: '2026-12-06', balance: '105.50', adjustment: 't-adj-1' }
		});

		const next = fold([...initialOps, ...res.ops]);
		expect(balance(next, 'a-cash', '2026-12-06')).toBe(10550);
		expect(next.recons.get('r-1')?.balance).toBe(10550);
	});

	it('emits negative adjustment without re-creating c-adjust when it already exists', () => {
		const initialOps: Op[] = [
			...baseOps(),
			{
				ts: '2026-11-02T00:00:00.000Z',
				kind: 'category',
				id: ADJUSTMENTS_CATEGORY_ID,
				data: { name: 'Adjustments', kind: 'expense' }
			}
		];
		const ledger = fold(initialOps); // a-card = -50.00 (-5000)

		// Credit card actually owes $62.25 (-6225), so diff = -1225.
		const res = reconcile(ledger, 'a-card', -6225, '2026-12-06', {
			recon: 'r-2',
			tx: 't-adj-2',
			ts: '2026-12-06T12:00:00.000Z'
		});

		expect(res.diff).toBe(-1225);
		expect(res.ops.map((o) => o.kind)).toEqual(['tx', 'recon']);
		expect(res.ops[0]).toMatchObject({
			kind: 'tx',
			id: 't-adj-2',
			data: {
				date: '2026-12-06',
				amount: '12.25',
				from: 'a-card',
				to: ADJUSTMENTS_CATEGORY_ID,
				recon: 'r-2'
			}
		});

		const next = fold([...initialOps, ...res.ops]);
		expect(balance(next, 'a-card', '2026-12-06')).toBe(-6225);
	});

	it('emits only a recon op (no tx, no c-adjust) when diff is 0', () => {
		const ledger = fold(baseOps());
		const res = reconcile(ledger, 'a-cash', 10000, '2026-12-06', {
			recon: 'r-zero',
			tx: 't-unused',
			ts: '2026-12-06T12:00:00.000Z'
		});

		expect(res.diff).toBe(0);
		expect(res.ops).toHaveLength(1);
		expect(res.ops[0]).toEqual({
			ts: '2026-12-06T12:00:00.000Z',
			kind: 'recon',
			id: 'r-zero',
			data: { account: 'a-cash', date: '2026-12-06', balance: '100.00' }
		});
	});

	it('reconciles as of a past date ignoring later txs and respects zero-decimal currencies', () => {
		const initialOps: Op[] = [
			...baseOps(),
			{
				ts: '2026-11-30T10:00:00.000Z',
				kind: 'tx',
				id: 't-nov',
				data: { date: '2026-11-30', amount: '20.00', from: 'a-cash', to: 'c-food' }
			},
			{
				ts: '2026-12-05T10:00:00.000Z',
				kind: 'tx',
				id: 't-dec',
				data: { date: '2026-12-05', amount: '10.00', from: 'a-cash', to: 'c-food' }
			}
		];
		const ledger = fold(initialOps); // Nov 30: 80.00, Dec 5: 70.00

		const res = reconcile(ledger, 'a-cash', 7500, '2026-11-30', {
			recon: 'r-nov',
			tx: 't-adj-nov',
			ts: '2026-12-06T12:00:00.000Z'
		});
		expect(res.diff).toBe(-500);
		const next = fold([...initialOps, ...res.ops]);
		expect(balance(next, 'a-cash', '2026-11-30')).toBe(7500);
		expect(balance(next, 'a-cash')).toBe(6500);

		const jpyRes = reconcile(next, 'a-jpy', 5250, '2026-12-06', {
			recon: 'r-jpy',
			tx: 't-adj-jpy',
			ts: '2026-12-06T12:01:00.000Z'
		});
		expect(jpyRes.diff).toBe(250);
		expect(jpyRes.ops[0]).toMatchObject({
			kind: 'tx',
			data: { amount: '250', from: ADJUSTMENTS_CATEGORY_ID, to: 'a-jpy' }
		});
		expect(jpyRes.ops[1]).toMatchObject({
			kind: 'recon',
			data: { account: 'a-jpy', balance: '5250', adjustment: 't-adj-jpy' }
		});
	});
});

describe('account order, accountData and refCount', () => {
	it('reads `order` from the log, ignores a bad one and sorts unordered accounts last', () => {
		const lines = [
			'- 2026-11-01T08:00:00.000Z account a-1 {"currency":"USD","kind":"asset","name":"One","opening":"0.00"}',
			'- 2026-11-01T08:00:01.000Z account a-2 {"currency":"USD","kind":"asset","name":"Two","opening":"0.00","order":1}',
			'- 2026-11-01T08:00:02.000Z account a-3 {"currency":"USD","kind":"asset","name":"Three","opening":"0.00","order":0}',
			'- 2026-11-01T08:00:03.000Z account a-4 {"currency":"USD","kind":"asset","name":"Four","opening":"0.00","order":"x"}'
		].join('\n');
		const ledger = fold(parseLog(lines, 'log-a.md'));
		expect(ledger.accounts.get('a-4')?.name).toBe('Four');
		expect(ledger.accounts.get('a-4')?.order).toBeUndefined();
		expect(sortAccounts(ledger.accounts.values()).map((a) => a.id)).toEqual([
			'a-3',
			'a-2',
			'a-1',
			'a-4'
		]);
	});

	it('round-trips an account through accountData and opLine', () => {
		const ledger = fold(
			parseLog(
				'- 2026-11-01T08:00:00.000Z account a-v {"archived":true,"currency":"USD","kind":"liability","name":"Visa","opening":"-12.50","order":2}',
				'log-a.md'
			)
		);
		const acc = ledger.accounts.get('a-v')!;
		const data = accountData(acc);
		expect(data).toEqual({
			name: 'Visa',
			kind: 'liability',
			currency: 'USD',
			opening: '-12.50',
			archived: true,
			order: 2
		});
		const again = fold(
			parseLog(opLine({ ts: acc.ts, kind: 'account', id: 'a-v', data }), 'log-a.md')
		);
		expect(again.accounts.get('a-v')).toEqual(acc);
	});

	it('counts transactions and reconciliations that use an account or category', () => {
		const ledger = fold([
			...baseOps(),
			{
				ts: '2026-11-02T08:00:00.000Z',
				kind: 'recon',
				id: 'r-1',
				data: { account: 'a-cash', date: '2026-11-02', balance: '100.00' },
				file: 'log-a.md'
			}
		]);
		const cashTxs = [...ledger.txs.values()].filter(
			(t) => t.from === 'a-cash' || t.to === 'a-cash'
		).length;
		expect(refCount(ledger, 'a-cash')).toBe(cashTxs + 1);
		expect(refCount(ledger, 'nope')).toBe(0);
	});
});
