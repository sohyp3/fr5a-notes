/**
 * Monthly budgets (pure): how much of each budget a month has used, the pace through the month
 * and the spending no budget covers. Amounts are integer minor units, like the rest of the ledger.
 */
import { toDecimal } from './amount';
import type { BudgetData } from './ops';
import { categoryTotals, type Budget, type Ledger } from './state';

export type BudgetStatus = 'ok' | 'ahead' | 'over';

export interface BudgetProgress {
	budget: Budget;
	/** Net spending this month in the budget's categories and currency (refunds subtract). */
	spent: number;
	/** `amount - spent`; negative when over. */
	left: number;
	/** Spending by the end of today if it ran evenly through the month (paced budgets), or null. */
	expected: number | null;
	/** What is left per day, today included (current month, paced, money left), or null. */
	perDay: number | null;
	/** `over` the amount, `ahead` of the even pace, or `ok`. */
	status: BudgetStatus;
}

export interface Unbudgeted {
	category: string;
	currency: string;
	spent: number;
}

export interface MonthBudgets {
	/** `YYYY-MM`. */
	month: string;
	/** Share of the month gone by the end of today: 0 for a future month, 1 for a past one. */
	elapsed: number;
	/** Days left in the month, today included (0 unless it's the current month). */
	daysLeft: number;
	/** Active budgets, in name order. */
	rows: BudgetProgress[];
	/** Per currency: the budgets' total and what they used. */
	totals: Map<string, { amount: number; spent: number }>;
	/** Expense spending no active budget covers, largest first. */
	unbudgeted: Unbudgeted[];
}

/** The op data that recreates `budget`. */
export function budgetData(budget: Budget): BudgetData {
	const data: BudgetData = {
		name: budget.name,
		categories: [...budget.categories],
		amount: toDecimal(budget.amount, budget.currency),
		currency: budget.currency
	};
	if (!budget.paced) data.paced = false;
	if (budget.archived) data.archived = true;
	return data;
}

/** `YYYY-MM` of a `YYYY-MM-DD` date. */
export function monthOf(date: string): string {
	return date.slice(0, 7);
}

/** The month `delta` months from `month`. */
export function shiftMonth(month: string, delta: number): string {
	const [y, m] = month.split('-').map(Number);
	const total = y * 12 + (m - 1) + delta;
	return `${String(Math.floor(total / 12)).padStart(4, '0')}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** First and last day of `month` (inclusive) and its length. */
export function monthRange(month: string): { from: string; to: string; days: number } {
	const [y, m] = month.split('-').map(Number);
	const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
	return { from: `${month}-01`, to: `${month}-${String(days).padStart(2, '0')}`, days };
}

function byName(a: { name: string }, b: { name: string }): number {
	return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
}

/** Active (not archived) budgets, in name order. */
export function activeBudgets(ledger: Ledger): Budget[] {
	return [...ledger.budgets.values()].filter((b) => !b.archived).sort(byName);
}

/** Every budget's progress in `month`, seen from `today` (`YYYY-MM-DD`). */
export function budgetMonth(ledger: Ledger, month: string, today: string): MonthBudgets {
	const { from, to, days } = monthRange(month);
	const current = monthOf(today) === month;
	const dayOfMonth = current ? Number(today.slice(8, 10)) : 0;
	const elapsed = current ? dayOfMonth / days : month < monthOf(today) ? 1 : 0;
	const daysLeft = current ? days - dayOfMonth + 1 : 0;

	const spending = categoryTotals(ledger, from, to).expense;
	const spentIn = (category: string, currency: string) =>
		spending.get(category)?.get(currency) ?? 0;

	const covered = new Set<string>();
	const totals = new Map<string, { amount: number; spent: number }>();
	const rows: BudgetProgress[] = activeBudgets(ledger).map((budget) => {
		let spent = 0;
		for (const c of budget.categories) {
			covered.add(`${c}\u0000${budget.currency}`);
			spent += spentIn(c, budget.currency);
		}
		const left = budget.amount - spent;
		const expected = budget.paced ? Math.round(budget.amount * elapsed) : null;
		const perDay =
			budget.paced && current && left > 0 && daysLeft > 0 ? Math.floor(left / daysLeft) : null;
		const status: BudgetStatus =
			spent > budget.amount ? 'over' : expected !== null && spent > expected ? 'ahead' : 'ok';
		const sum = totals.get(budget.currency) ?? { amount: 0, spent: 0 };
		sum.amount += budget.amount;
		sum.spent += spent;
		totals.set(budget.currency, sum);
		return { budget, spent, left, expected, perDay, status };
	});

	const unbudgeted: Unbudgeted[] = [];
	for (const [category, perCurrency] of spending) {
		for (const [currency, spent] of perCurrency) {
			if (spent > 0 && !covered.has(`${category}\u0000${currency}`))
				unbudgeted.push({ category, currency, spent });
		}
	}
	unbudgeted.sort((a, b) => b.spent - a.spent);

	return { month, elapsed, daysLeft, rows, totals, unbudgeted };
}

/** A budget draft's problem, or null. `amount` is minor units (null = unparsed). */
export function validateBudget(
	ledger: Ledger,
	draft: { name: string; categories: readonly string[]; amount: number | null },
	selfId?: string
): string | null {
	const name = draft.name.trim();
	if (!name) return 'Name the budget';
	for (const b of ledger.budgets.values()) {
		if (b.id !== selfId && !b.archived && b.name.trim().toLowerCase() === name.toLowerCase())
			return 'A budget with this name already exists';
	}
	if (draft.categories.length === 0) return 'Pick at least one category';
	for (const c of draft.categories) {
		if (ledger.categories.get(c)?.kind !== 'expense') return 'Budgets cover expense categories';
	}
	if (draft.amount === null || !Number.isSafeInteger(draft.amount) || draft.amount <= 0)
		return 'Amount must be greater than zero';
	return null;
}
