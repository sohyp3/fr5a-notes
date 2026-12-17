/**
 * The Money tools offered to the AI (definitions only: `main.js` stays small). Each call loads
 * `app.js`, which runs it in `ai.ts` next to the store the view uses.
 */
import type {
	ExtAiContext,
	ExtensionHost,
	ExtToolDef,
	ExtToolResult
} from '../../../src/shared/extApi';
import type { MoneyApp } from './app';

const book = {
	type: 'string',
	description: 'Book name (e.g. "Personal"). Omit when there is one book, or for the open one.'
};

interface Spec {
	name: string;
	access: 'read' | 'write';
	description: string;
	properties: Record<string, unknown>;
	required?: string[];
}

const SPECS: Spec[] = [
	{
		name: 'money_overview',
		access: 'read',
		description:
			"Read the Money ledger: books, account balances, expense / income categories, presets, this month's budgets (spent, left, per day) and spending by category. Read this before adding or changing anything: names below are the only valid from / to values.",
		properties: {
			book,
			month: { type: 'string', description: 'YYYY-MM for budgets and spending; default this month' }
		}
	},
	{
		name: 'money_chart',
		access: 'read',
		description:
			'Draw a Money chart in the chat for the user: "budgets" (each budget\'s spending against its amount, with today\'s pace) or "spending" (expense by category). Use it when the user asks to see, compare or check how a month went; you get the numbers back as text.',
		properties: {
			book,
			chart: { type: 'string', enum: ['budgets', 'spending'] },
			month: { type: 'string', description: 'YYYY-MM; default this month' }
		},
		required: ['chart']
	},
	{
		name: 'money_transactions',
		access: 'read',
		description:
			'List Money transactions, newest first, with their ids (for money_edit_transaction). Filters are optional and combine.',
		properties: {
			book,
			from: { type: 'string', description: 'First date, YYYY-MM-DD' },
			to: { type: 'string', description: 'Last date, YYYY-MM-DD' },
			account: { type: 'string', description: 'Account or category name on either side' },
			text: { type: 'string', description: 'Words to find in the note or names' },
			limit: { type: 'number', description: 'At most this many (default 50, max 300)' }
		}
	},
	{
		name: 'money_add_transactions',
		access: 'write',
		description:
			'Add transactions to a Money book; the user confirms first. amount is positive; the direction is from → to: an expense goes from an account to an expense category (Cash → Groceries), income from an income category to an account (Salary → Bank), a transfer between two accounts. A credit card is an account (liability): paying with it is Card → category. from / to are account or category names from money_overview. toAmount only for a transfer between accounts in different currencies.',
		properties: {
			book,
			transactions: {
				type: 'array',
				maxItems: 50,
				items: {
					type: 'object',
					properties: {
						date: { type: 'string', description: 'YYYY-MM-DD; default today' },
						amount: { type: 'string', description: 'Positive, e.g. "3.50"' },
						from: { type: 'string' },
						to: { type: 'string' },
						toAmount: { type: 'string' },
						note: { type: 'string' }
					},
					required: ['amount', 'from', 'to']
				}
			}
		},
		required: ['transactions']
	},
	{
		name: 'money_edit_transaction',
		access: 'write',
		description:
			'Change or delete one Money transaction by id (from money_transactions); the user confirms first. Fields left out keep their value.',
		properties: {
			book,
			id: { type: 'string' },
			delete: { type: 'boolean', description: 'true to delete it' },
			date: { type: 'string' },
			amount: { type: 'string' },
			from: { type: 'string' },
			to: { type: 'string' },
			toAmount: { type: 'string' },
			note: { type: 'string' }
		},
		required: ['id']
	},
	{
		name: 'money_set_budget',
		access: 'write',
		description:
			'Create, change or delete a monthly budget, found by name; the user confirms first. A budget covers expense categories (names from money_overview) with one monthly amount in the book currency. paced: false for bills paid in one go (rent), so it gets no daily pace.',
		properties: {
			book,
			name: { type: 'string' },
			categories: { type: 'array', items: { type: 'string' } },
			amount: { type: 'string', description: 'Monthly amount, e.g. "400"' },
			paced: { type: 'boolean' },
			rename: { type: 'string', description: 'New name' },
			delete: { type: 'boolean' }
		},
		required: ['name']
	}
];

/** The tools, run through `app.js` with the host `activate()` received. */
export function moneyTools(host: () => ExtensionHost | null): ExtToolDef[] {
	return SPECS.map((spec) => ({
		name: spec.name,
		description: spec.description,
		access: spec.access,
		parameters: {
			type: 'object',
			properties: spec.properties,
			...(spec.required ? { required: spec.required } : {})
		},
		async run(args: Record<string, unknown>, ai: ExtAiContext): Promise<string | ExtToolResult> {
			const h = host();
			if (!h) return 'Money is not running.';
			if (!ai.readable) return 'Update fr5a to use Money from the chat.';
			const app = await h.load<MoneyApp>('app.js');
			return app.runTool(h, spec.name, args, ai);
		}
	}));
}

/** The `money_docs` answer, built in `app.js` from live state. */
export async function moneyDocs(host: ExtensionHost | null, ai: ExtAiContext): Promise<string> {
	if (!host) return 'Money is not running.';
	const app = await host.load<MoneyApp>('app.js');
	return app.docs(host, ai);
}
