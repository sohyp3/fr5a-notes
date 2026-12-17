import { describe, expect, it } from 'vitest';
import {
	activeBudgets,
	budgetData,
	budgetMonth,
	monthRange,
	shiftMonth,
	validateBudget
} from './budgets';
import { opLine, parseLog } from './ops';
import { fold } from './state';

const L = (lines: string[]) => fold(parseLog(lines.join('\n'), 'log-a.md'));
const T = '2026-12-01T08:00:00.000Z';
const line = (kind: string, id: string, data: Record<string, unknown>) =>
	opLine({ ts: T, kind, id, data });

function ledger(extra: string[] = []) {
	return L([
		line('book', 'book', { currency: 'USD' }),
		line('account', 'a-cash', { name: 'Cash', kind: 'asset', currency: 'USD', opening: '0' }),
		line('account', 'a-eur', { name: 'Euro', kind: 'asset', currency: 'EUR', opening: '0' }),
		line('category', 'c-food', { name: 'Groceries', kind: 'expense' }),
		line('category', 'c-cafe', { name: 'Cafés', kind: 'expense' }),
		line('category', 'c-rent', { name: 'Rent', kind: 'expense' }),
		line('category', 'c-fun', { name: 'Fun', kind: 'expense' }),
		line('category', 'c-pay', { name: 'Salary', kind: 'income' }),
		line('budget', 'b-food', {
			name: 'Food',
			categories: ['c-food', 'c-cafe'],
			amount: '300',
			currency: 'USD'
		}),
		line('budget', 'b-rent', {
			name: 'Rent',
			categories: ['c-rent'],
			amount: '1000.00',
			currency: 'USD',
			paced: false
		}),
		line('tx', 't1', { date: '2026-12-02', amount: '100', from: 'a-cash', to: 'c-food' }),
		line('tx', 't2', { date: '2026-12-03', amount: '20', from: 'a-cash', to: 'c-cafe' }),
		line('tx', 't3', { date: '2026-12-04', amount: '10', from: 'c-food', to: 'a-cash' }),
		line('tx', 't4', { date: '2026-12-01', amount: '1000', from: 'a-cash', to: 'c-rent' }),
		line('tx', 't5', { date: '2026-12-05', amount: '40', from: 'a-cash', to: 'c-fun' }),
		line('tx', 't6', { date: '2026-12-05', amount: '15', from: 'a-eur', to: 'c-food' }),
		line('tx', 't7', { date: '2026-11-30', amount: '500', from: 'a-cash', to: 'c-food' }),
		line('tx', 't8', { date: '2026-12-05', amount: '900', from: 'c-pay', to: 'a-cash' }),
		...extra
	]);
}

describe('budgets', () => {
	it('parses budget ops and drops malformed ones', () => {
		const l = ledger([
			line('budget', 'b-bad1', { name: 'X', categories: [], amount: '1', currency: 'USD' }),
			line('budget', 'b-bad2', { name: 'X', categories: ['c'], amount: '-1', currency: 'USD' }),
			line('budget', 'b-bad3', {
				name: 'X',
				categories: ['c'],
				amount: '1',
				currency: 'USD',
				paced: 1
			})
		]);
		expect([...l.budgets.keys()].sort()).toEqual(['b-food', 'b-rent']);
		const food = l.budgets.get('b-food')!;
		expect(food).toMatchObject({ amount: 30000, currency: 'USD', paced: true, archived: false });
		expect(l.budgets.get('b-rent')!.paced).toBe(false);
	});

	it('round-trips through budgetData', () => {
		const l = ledger();
		const data = budgetData(l.budgets.get('b-rent')!);
		expect(data).toEqual({
			name: 'Rent',
			categories: ['c-rent'],
			amount: '1000.00',
			currency: 'USD',
			paced: false
		});
		const again = L([line('budget', 'b-x', { ...data })]);
		expect(budgetData(again.budgets.get('b-x')!)).toEqual(data);
	});

	it('counts the month, refunds and pace', () => {
		const m = budgetMonth(ledger(), '2026-12', '2026-12-10');
		expect(m.daysLeft).toBe(22);
		expect(m.elapsed).toBeCloseTo(10 / 31);
		const food = m.rows.find((r) => r.budget.id === 'b-food')!;
		// 100 + 20 - 10 refund; the EUR purchase and November don't count.
		expect(food.spent).toBe(11000);
		expect(food.left).toBe(19000);
		expect(food.expected).toBe(Math.round((30000 * 10) / 31));
		expect(food.status).toBe('ahead');
		expect(food.perDay).toBe(Math.floor(19000 / 22));
		const rent = m.rows.find((r) => r.budget.id === 'b-rent')!;
		expect(rent).toMatchObject({
			spent: 100000,
			left: 0,
			expected: null,
			perDay: null,
			status: 'ok'
		});
		expect(m.totals.get('USD')).toEqual({ amount: 130000, spent: 111000 });
		expect(m.unbudgeted).toEqual([
			{ category: 'c-fun', currency: 'USD', spent: 4000 },
			{ category: 'c-food', currency: 'EUR', spent: 1500 }
		]);
	});

	it('marks over, and has no pace in past or future months', () => {
		const over = budgetMonth(ledger(), '2026-11', '2026-12-10');
		const food = over.rows.find((r) => r.budget.id === 'b-food')!;
		expect(over.elapsed).toBe(1);
		expect(food).toMatchObject({ spent: 50000, left: -20000, status: 'over', perDay: null });
		const future = budgetMonth(ledger(), '2027-01', '2026-12-10');
		expect(future.elapsed).toBe(0);
		expect(future.rows.every((r) => r.status === 'ok' && r.spent === 0)).toBe(true);
	});

	it('leaves archived and deleted budgets out', () => {
		const l = ledger([
			opLine({
				ts: '2026-12-02T00:00:00.000Z',
				kind: 'budget',
				id: 'b-food',
				data: { name: 'Food', categories: ['c-food'], amount: '1', currency: 'USD', archived: true }
			}),
			opLine({ ts: '2026-12-02T00:00:00.000Z', kind: 'del', id: 'b-rent', data: {} })
		]);
		expect(activeBudgets(l)).toEqual([]);
		expect(budgetMonth(l, '2026-12', '2026-12-10').unbudgeted.length).toBe(5);
	});

	it('steps months and sizes them', () => {
		expect(shiftMonth('2026-12', 1)).toBe('2027-01');
		expect(shiftMonth('2026-01', -1)).toBe('2025-12');
		expect(shiftMonth('2026-05', -17)).toBe('2024-12');
		expect(monthRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29', days: 29 });
	});

	it('validates drafts', () => {
		const l = ledger();
		const ok = { name: 'Fun', categories: ['c-fun'], amount: 100 };
		expect(validateBudget(l, ok)).toBeNull();
		expect(validateBudget(l, { ...ok, name: ' ' })).toMatch(/Name/);
		expect(validateBudget(l, { ...ok, name: 'food' })).toMatch(/exists/);
		expect(validateBudget(l, { ...ok, name: 'food' }, 'b-food')).toBeNull();
		expect(validateBudget(l, { ...ok, categories: [] })).toMatch(/category/);
		expect(validateBudget(l, { ...ok, categories: ['c-pay'] })).toMatch(/expense/);
		expect(validateBudget(l, { ...ok, amount: 0 })).toMatch(/Amount/);
		expect(validateBudget(l, { ...ok, amount: null })).toMatch(/Amount/);
	});
});
