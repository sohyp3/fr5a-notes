/**
 * The Money AI tools (`aiTools.ts` declares them). Reads go through the chat's guarded context,
 * so a book hidden from cloud AI, or not mentioned in a restricted chat, isn't there at all.
 * Writes ask the user, then go through the shared store, the same one the view uses.
 */
import type { ExtAiContext, ExtensionHost, ExtToolResult } from '../../../src/shared/extApi';
import type { BarsView } from './chartData';
import { parseAmount, toDecimal } from './ledger/amount';
import {
	activeBudgets,
	budgetData,
	budgetMonth,
	monthOf,
	monthRange,
	validateBudget
} from './ledger/budgets';
import { isValidDate, parseLog, type BudgetData, type Op, type TxData } from './ledger/ops';
import {
	balance,
	categoryTotals,
	fold,
	sortAccounts,
	totals,
	validateTx,
	type Ledger,
	type Tx
} from './ledger/state';
import { blockedFolders, cleanBookNames, cleanRootPath } from './root';
import { acquireMoney, releaseMoney, sharedMoney, type MoneyStore } from './store.svelte';
import { localDate } from './ui/filters';

const LOG_RE = /^log-.+\.md$/;
const MAX_ADD = 50;

interface BookRead {
	name: string;
	ledger: Ledger;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const money = (minor: number, currency: string): string =>
	`${toDecimal(minor, currency)} ${currency}`;

class ToolError extends Error {}

async function rootOf(host: ExtensionHost): Promise<string> {
	const live = sharedMoney();
	if (live) {
		await live.whenReady();
		return live.root;
	}
	const saved = await host.state.load<{ root?: unknown }>();
	return cleanRootPath(saved?.root);
}

/** Readable books → their log note ids. */
async function readableBooks(
	host: ExtensionHost,
	ai: ExtAiContext
): Promise<Map<string, string[]>> {
	const root = await rootOf(host);
	const books = new Map<string, string[]>();
	for (const id of await ai.readable(root)) {
		const parts = id.slice(root.length + 1).split('/');
		if (parts.length !== 2 || !LOG_RE.test(parts[1])) continue;
		const ids = books.get(parts[0]) ?? [];
		ids.push(id);
		books.set(parts[0], ids);
	}
	return books;
}

async function readBook(host: ExtensionHost, ai: ExtAiContext, wanted: string): Promise<BookRead> {
	// Edits still waiting in the view's write queue belong in what the AI reads.
	await sharedMoney()?.flush();
	const books = await readableBooks(host, ai);
	const names = [...books.keys()].sort();
	if (!names.length)
		throw new ToolError(
			'No Money book this chat can read. Books hidden from cloud AI stay out; in a chat that only reads mentioned notes, mention the Money folder with @.'
		);
	let name: string | undefined;
	if (wanted) {
		name = names.find((n) => n.toLowerCase() === wanted.toLowerCase());
		if (!name) throw new ToolError(`No readable book "${wanted}". Books: ${names.join(', ')}.`);
	} else if (names.length === 1) {
		name = names[0];
	} else {
		const open = sharedMoney()?.activeBook;
		name = open && books.has(open) ? open : undefined;
		if (!name) throw new ToolError(`Several books: ${names.join(', ')}. Pass book.`);
	}
	const ops: Op[] = [];
	for (const id of books.get(name) ?? []) {
		const text = await ai.read(id);
		if (text !== null) ops.push(...parseLog(text, id.slice(id.lastIndexOf('/') + 1)));
	}
	return { name, ledger: fold(ops) };
}

function refName(ledger: Ledger, id: string): string {
	return ledger.accounts.get(id)?.name ?? ledger.categories.get(id)?.name ?? id;
}

/** An account or category id by name; `account:` / `category:` pick a side when both match. */
function refByName(ledger: Ledger, raw: string): string {
	let name = raw.trim();
	let only: 'account' | 'category' | null = null;
	const m = /^(account|category):\s*(.+)$/i.exec(name);
	if (m) {
		only = m[1].toLowerCase() as 'account' | 'category';
		name = m[2].trim();
	}
	const key = name.toLowerCase();
	const pick = <T extends { id: string; name: string; archived: boolean }>(items: Iterable<T>) => {
		const all = [...items].filter((x) => x.name.trim().toLowerCase() === key);
		const live = all.filter((x) => !x.archived);
		return live.length ? live : all;
	};
	const accounts = only === 'category' ? [] : pick(ledger.accounts.values());
	const categories = only === 'account' ? [] : pick(ledger.categories.values());
	const hits = [...accounts, ...categories];
	if (hits.length === 1) return hits[0].id;
	if (hits.length > 1)
		throw new ToolError(`"${raw}" is ambiguous: write account:${name} or category:${name}.`);
	throw new ToolError(`No account or category called "${raw}". See money_overview for names.`);
}

function amountCurrency(ledger: Ledger, from: string, to: string): string {
	return (
		ledger.accounts.get(from)?.currency ?? ledger.accounts.get(to)?.currency ?? ledger.book.currency
	);
}

function parsePositive(raw: unknown, currency: string, what: string): number {
	const text = typeof raw === 'number' ? String(raw) : str(raw);
	const minor = text ? parseAmount(text, currency) : null;
	if (minor === null || minor <= 0)
		throw new ToolError(`${what} "${text}" isn't a positive amount in ${currency}.`);
	return minor;
}

function describeTx(
	ledger: Ledger,
	tx: Pick<Tx, 'date' | 'amount' | 'from' | 'to' | 'toAmount' | 'note'>
): string {
	const cur = amountCurrency(ledger, tx.from, tx.to);
	const toCur = ledger.accounts.get(tx.to)?.currency ?? cur;
	const to = tx.toAmount !== undefined ? ` (${money(tx.toAmount, toCur)})` : '';
	const note = tx.note ? ` · ${tx.note}` : '';
	return `${tx.date} · ${money(tx.amount, cur)} · ${refName(ledger, tx.from)} → ${refName(ledger, tx.to)}${to}${note}`;
}

/** Build a transaction from names, checked against the ledger. */
function draftTx(
	ledger: Ledger,
	input: Record<string, unknown>,
	base?: Tx
): TxData & { minor: number; toMinor?: number } {
	const from = input.from !== undefined ? refByName(ledger, str(input.from)) : (base?.from ?? '');
	const to = input.to !== undefined ? refByName(ledger, str(input.to)) : (base?.to ?? '');
	const date = input.date !== undefined ? str(input.date) : (base?.date ?? localDate());
	if (!isValidDate(date)) throw new ToolError(`"${date}" isn't a YYYY-MM-DD date.`);
	const cur = amountCurrency(ledger, from, to);
	const minor =
		input.amount !== undefined ? parsePositive(input.amount, cur, 'Amount') : (base?.amount ?? 0);
	const toCur = ledger.accounts.get(to)?.currency ?? cur;
	const fromAcc = ledger.accounts.get(from);
	const toAcc = ledger.accounts.get(to);
	const cross = Boolean(fromAcc && toAcc && fromAcc.currency !== toAcc.currency);
	const toMinor = !cross
		? undefined
		: input.toAmount !== undefined
			? parsePositive(input.toAmount, toCur, 'toAmount')
			: base?.toAmount;
	const problem = validateTx(ledger, { date, amount: minor, from, to, toAmount: toMinor });
	if (problem) throw new ToolError(problem);
	const data: TxData & { minor: number; toMinor?: number } = {
		date,
		amount: toDecimal(minor, cur),
		from,
		to,
		minor
	};
	if (toMinor !== undefined) {
		data.toAmount = toDecimal(toMinor, toCur);
		data.toMinor = toMinor;
	}
	const note = input.note !== undefined ? str(input.note) : (base?.note ?? '');
	if (note) data.note = note;
	return data;
}

function txData(d: TxData): TxData {
	const data: TxData = { date: d.date, amount: d.amount, from: d.from, to: d.to };
	if (d.toAmount !== undefined) data.toAmount = d.toAmount;
	if (d.note !== undefined) data.note = d.note;
	return data;
}

/** Open `book` in the shared store, run `fn`, write it out, and put the view's book back. */
async function inBook<T>(
	host: ExtensionHost,
	book: string,
	fn: (store: MoneyStore) => T
): Promise<T> {
	const store = acquireMoney(host);
	try {
		await store.whenReady();
		const prev = store.activeBook;
		if (prev !== book && !(await store.openBook(book)))
			throw new ToolError(`Book "${book}" isn't available on this device.`);
		try {
			if (store.locked) throw new ToolError('The book is locked: unlock the vault first.');
			const result = fn(store);
			await store.flush();
			return result;
		} finally {
			if (prev && prev !== book) await store.openBook(prev);
		}
	} finally {
		await releaseMoney(store);
	}
}

const DECLINED = 'The user declined; nothing was changed.';

// --- tools -------------------------------------------------------------------------------------

async function overview(host: ExtensionHost, ai: ExtAiContext, a: Record<string, unknown>) {
	const { name, ledger } = await readBook(host, ai, str(a.book));
	const today = localDate();
	const month = /^\d{4}-\d{2}$/.test(str(a.month)) ? str(a.month) : monthOf(today);
	const out: string[] = [
		`Book: ${name} (default currency ${ledger.book.currency})`,
		'',
		'Accounts:'
	];
	const accounts = sortAccounts(ledger.accounts.values()).filter((x) => !x.archived);
	for (const acc of accounts)
		out.push(`- ${acc.name} (${acc.kind}): ${money(balance(ledger, acc.id), acc.currency)}`);
	if (!accounts.length) out.push('- none');
	const sums = [...totals(ledger)].map(([cur, v]) => money(v, cur));
	if (sums.length) out.push(`Total: ${sums.join(', ')}`);
	const cats = [...ledger.categories.values()].filter((c) => !c.archived);
	const list = (kind: string) =>
		cats
			.filter((c) => c.kind === kind)
			.map((c) => c.name)
			.sort()
			.join(', ') || 'none';
	out.push('', `Expense categories: ${list('expense')}`, `Income categories: ${list('income')}`);
	const presets = [...ledger.presets.values()].map((p) => {
		const bits = [
			p.sign === '+' ? 'in' : 'out',
			p.amount,
			p.from && refName(ledger, p.from),
			p.to && refName(ledger, p.to)
		];
		return `${p.name} (${bits.filter(Boolean).join(' ')})`;
	});
	if (presets.length) out.push(`Presets: ${presets.join('; ')}`);

	const b = budgetMonth(ledger, month, today);
	out.push(
		'',
		`Budgets ${month}${b.daysLeft ? ` (${b.daysLeft} days left, today included)` : ''}:`
	);
	for (const r of b.rows) {
		const cur = r.budget.currency;
		const covers = r.budget.categories.map((c) => refName(ledger, c)).join(', ');
		const status =
			r.status === 'over' ? 'OVER' : r.status === 'ahead' ? 'ahead of pace' : 'on track';
		const perDay = r.perDay !== null ? `, about ${money(r.perDay, cur)} a day` : '';
		const kind = r.budget.paced ? '' : ', paid in one go';
		out.push(
			`- ${r.budget.name} [${covers}${kind}]: spent ${money(r.spent, cur)} of ${money(r.budget.amount, cur)}, ${money(r.left, cur)} left${perDay}; ${status}`
		);
	}
	if (!b.rows.length) out.push('- none');
	if (b.unbudgeted.length)
		out.push(
			`Not budgeted: ${b.unbudgeted.map((u) => `${refName(ledger, u.category)} ${money(u.spent, u.currency)}`).join(', ')}`
		);
	const range = monthRange(month);
	const t = categoryTotals(ledger, range.from, range.to);
	const rows = (m: Map<string, Map<string, number>>) =>
		[...m]
			.flatMap(([id, per]) => [...per].map(([cur, v]) => `${refName(ledger, id)} ${money(v, cur)}`))
			.join(', ') || 'none';
	out.push('', `Spending ${month}: ${rows(t.expense)}`, `Income ${month}: ${rows(t.income)}`);
	return out.join('\n');
}

async function transactions(host: ExtensionHost, ai: ExtAiContext, a: Record<string, unknown>) {
	const { name, ledger } = await readBook(host, ai, str(a.book));
	const from = str(a.from);
	const to = str(a.to);
	const side = str(a.account) ? refByName(ledger, str(a.account)) : '';
	const words = str(a.text).toLowerCase().split(/\s+/).filter(Boolean);
	const limit = Math.min(300, Math.max(1, Math.floor(Number(a.limit) || 50)));
	const rows = [...ledger.txs.values()]
		.filter((tx) => (!from || tx.date >= from) && (!to || tx.date <= to))
		.filter((tx) => !side || tx.from === side || tx.to === side)
		.filter((tx) => {
			if (!words.length) return true;
			const hay =
				`${tx.note ?? ''} ${refName(ledger, tx.from)} ${refName(ledger, tx.to)}`.toLowerCase();
			return words.every((w) => hay.includes(w));
		})
		.sort((x, y) => (x.date === y.date ? (x.ts < y.ts ? 1 : -1) : x.date < y.date ? 1 : -1));
	if (!rows.length) return `No transactions in ${name} match.`;
	const shown = rows
		.slice(0, limit)
		.map((tx) => `- ${tx.id} · ${describeTx(ledger, tx)}${tx.recon ? ' · (reconciliation)' : ''}`);
	const more =
		rows.length > limit
			? `\n…and ${rows.length - limit} more (narrow the dates or raise limit).`
			: '';
	return `${name}: ${rows.length} transaction(s)\n${shown.join('\n')}${more}`;
}

async function addTransactions(host: ExtensionHost, ai: ExtAiContext, a: Record<string, unknown>) {
	const { name, ledger } = await readBook(host, ai, str(a.book));
	const list = Array.isArray(a.transactions) ? a.transactions : [];
	if (!list.length) return 'Pass transactions: [{amount, from, to, date?, note?}].';
	if (list.length > MAX_ADD) return `At most ${MAX_ADD} transactions per call.`;
	const drafts: ReturnType<typeof draftTx>[] = [];
	const problems: string[] = [];
	list.forEach((item, i) => {
		try {
			drafts.push(draftTx(ledger, (item ?? {}) as Record<string, unknown>));
		} catch (err) {
			if (!(err instanceof ToolError)) throw err;
			problems.push(`#${i + 1}: ${err.message}`);
		}
	});
	if (problems.length)
		return `Nothing was added. Fix these and call again:\n${problems.join('\n')}`;
	const lines = drafts.map(
		(d) => `• ${describeTx(ledger, { ...d, amount: d.minor, toAmount: d.toMinor })}`
	);
	const ok = await host.ui.confirm({
		title: `Add ${drafts.length === 1 ? 'a transaction' : `${drafts.length} transactions`} to ${name}?`,
		message: `The AI wants to add:\n${lines.join('\n')}`,
		confirm: 'Add'
	});
	if (!ok) return DECLINED;
	const batch = `ai-${Date.now()}`;
	const ids = await inBook(host, name, (store) =>
		drafts.map((d) => store.add('tx', txData(d), { batch }))
	);
	return `Added ${ids.length} to ${name}:\n${drafts.map((d, i) => `- ${ids[i]} · ${describeTx(ledger, { ...d, amount: d.minor, toAmount: d.toMinor })}`).join('\n')}`;
}

async function editTransaction(host: ExtensionHost, ai: ExtAiContext, a: Record<string, unknown>) {
	const { name, ledger } = await readBook(host, ai, str(a.book));
	const id = str(a.id);
	const tx = ledger.txs.get(id);
	if (!tx) return `No transaction ${id} in ${name}. Use money_transactions for ids.`;
	if (tx.recon)
		return `${id} is a reconciliation adjustment: change it from Money's Reconcile instead.`;
	if (a.delete === true) {
		const ok = await host.ui.confirm({
			title: `Delete a transaction from ${name}?`,
			message: `The AI wants to delete:\n• ${describeTx(ledger, tx)}`,
			confirm: 'Delete',
			danger: true
		});
		if (!ok) return DECLINED;
		await inBook(host, name, (store) => store.removeTx(id));
		return `Deleted ${id}.`;
	}
	const next = draftTx(ledger, a, tx);
	const after = describeTx(ledger, { ...next, amount: next.minor, toAmount: next.toMinor });
	if (after === describeTx(ledger, tx)) return 'Nothing to change.';
	const ok = await host.ui.confirm({
		title: `Change a transaction in ${name}?`,
		message: `Before: ${describeTx(ledger, tx)}\nAfter: ${after}`,
		confirm: 'Change'
	});
	if (!ok) return DECLINED;
	await inBook(host, name, (store) => store.editTx(id, txData(next)));
	return `Changed ${id}: ${after}`;
}

async function setBudget(host: ExtensionHost, ai: ExtAiContext, a: Record<string, unknown>) {
	const { name: book, ledger } = await readBook(host, ai, str(a.book));
	const wanted = str(a.name);
	if (!wanted) return 'Pass the budget name.';
	const existing = activeBudgets(ledger).find(
		(b) => b.name.trim().toLowerCase() === wanted.toLowerCase()
	);
	const cats = (raw: unknown): string[] =>
		(Array.isArray(raw) ? raw : []).map((c) => {
			const id = refByName(ledger, `category:${str(c)}`);
			if (ledger.categories.get(id)?.kind !== 'expense')
				throw new ToolError(`"${str(c)}" isn't an expense category.`);
			return id;
		});
	const names = (ids: string[]) => ids.map((c) => refName(ledger, c)).join(', ');

	if (a.delete === true) {
		if (!existing) return `No budget "${wanted}" in ${book}.`;
		const ok = await host.ui.confirm({
			title: `Delete the budget "${existing.name}"?`,
			message: 'Transactions stay as they are.',
			confirm: 'Delete',
			danger: true
		});
		if (!ok) return DECLINED;
		await inBook(host, book, (store) => store.removeBudget(existing.id));
		return `Deleted the budget "${existing.name}".`;
	}

	const currency = existing?.currency ?? ledger.book.currency;
	const categories = a.categories !== undefined ? cats(a.categories) : (existing?.categories ?? []);
	const amount =
		a.amount !== undefined
			? parsePositive(a.amount, currency, 'Amount')
			: (existing?.amount ?? null);
	const finalName = str(a.rename) || existing?.name || wanted;
	const problem = validateBudget(ledger, { name: finalName, categories, amount }, existing?.id);
	if (problem) return `Nothing was saved: ${problem}.`;
	const data: BudgetData = {
		...(existing ? budgetData(existing) : {}),
		name: finalName,
		categories,
		amount: toDecimal(amount ?? 0, currency),
		currency
	};
	const paced = typeof a.paced === 'boolean' ? a.paced : (existing?.paced ?? true);
	if (paced) delete data.paced;
	else data.paced = false;
	const summary = `${finalName}: ${money(amount ?? 0, currency)} a month for ${names(categories)}${paced ? '' : ', paid in one go'}`;
	const ok = await host.ui.confirm({
		title: existing ? `Change the budget "${existing.name}"?` : `Add a budget to ${book}?`,
		message: existing
			? `Before: ${existing.name}: ${money(existing.amount, currency)} a month for ${names(existing.categories)}\nAfter: ${summary}`
			: summary,
		confirm: existing ? 'Change' : 'Add'
	});
	if (!ok) return DECLINED;
	await inBook(host, book, (store) =>
		existing ? store.editBudget(existing.id, data) : store.addBudget(data)
	);
	return `${existing ? 'Changed' : 'Added'} the budget ${summary}.`;
}

async function chart(
	host: ExtensionHost,
	ai: ExtAiContext,
	a: Record<string, unknown>
): Promise<ExtToolResult> {
	const { name, ledger } = await readBook(host, ai, str(a.book));
	const today = localDate();
	const month = /^\d{4}-\d{2}$/.test(str(a.month)) ? str(a.month) : monthOf(today);
	const kind = str(a.chart) === 'spending' ? 'spending' : 'budgets';
	let view: BarsView;
	if (kind === 'budgets') {
		const b = budgetMonth(ledger, month, today);
		view = {
			title: `${name} · budgets ${month}`,
			...(b.daysLeft ? { note: `${b.daysLeft} days left · the tick is today's even pace` } : {}),
			rows: b.rows.map((r) => {
				const cur = r.budget.currency;
				const amount = r.budget.amount || 1;
				return {
					label: r.budget.name,
					value: `${toDecimal(r.spent, cur)} of ${money(r.budget.amount, cur)}`,
					fill: Math.max(0, r.spent / amount),
					...(r.expected !== null ? { pace: r.expected / amount } : {}),
					status: r.status
				};
			})
		};
	} else {
		const range = monthRange(month);
		const rows = [...categoryTotals(ledger, range.from, range.to).expense]
			.flatMap(([id, per]) => [...per].map(([cur, v]) => ({ id, cur, v })))
			.filter((r) => r.v > 0)
			.sort((x, y) => y.v - x.v)
			.slice(0, 20);
		const top = new Map<string, number>();
		for (const r of rows) top.set(r.cur, Math.max(top.get(r.cur) ?? 0, r.v));
		view = {
			title: `${name} · spending ${month}`,
			rows: rows.map((r) => ({
				label: refName(ledger, r.id),
				value: money(r.v, r.cur),
				fill: r.v / (top.get(r.cur) || 1)
			}))
		};
	}
	const text = view.rows.length
		? `Drew the ${kind} chart for ${month} in the chat (the user sees it):\n${view.rows.map((r) => `- ${r.label}: ${r.value}${r.status && r.status !== 'ok' ? ` (${r.status})` : ''}`).join('\n')}`
		: `Nothing to chart: no ${kind === 'budgets' ? 'budgets' : 'spending'} in ${name} for ${month}.`;
	return view.rows.length ? { text, view: { kind: 'bars', data: view } } : { text };
}

/** What the `money_docs` tool answers: the data model, live book status and the rules. */
export async function docs(host: ExtensionHost, ai: ExtAiContext): Promise<string> {
	const root = await rootOf(host);
	const saved = await host.state.load<{ aiBlocked?: unknown }>().catch(() => null);
	const blocked = new Set(
		blockedFolders(root, sharedMoney()?.aiBlocked ?? cleanBookNames(saved?.aiBlocked))
	);
	const readable = await readableBooks(host, ai);
	const all = new Set<string>();
	for (const n of host.notes.list()) {
		if (!n.id.startsWith(`${root}/`)) continue;
		const parts = n.id.slice(root.length + 1).split('/');
		if (parts.length === 2 && LOG_RE.test(parts[1])) all.add(parts[0]);
	}
	const lines: string[] = [];
	let kept = 0;
	let hidden = 0;
	for (const book of [...all].sort()) {
		const folder = `${root}/${book}`;
		if (blocked.has(folder)) {
			kept++;
			continue;
		}
		const p = host.privacy.folder(folder);
		if (!readable.has(book)) {
			hidden++;
			continue;
		}
		const flags = [p.encrypted ? 'encrypted on disk' : 'plain text on disk'];
		lines.push(`- ${book} (${folder}/): readable in this chat, ${flags.join(', ')}`);
	}
	const access =
		ai.access === 'read'
			? 'Read only: the user turned off the tools that change Money data for AI chats.'
			: 'Read and change: every change asks the user first in a dialog; a decline means nothing changed.';
	return `# Money: how it works (for the AI)

Money keeps budgets and transactions as plain Markdown notes in the user's notes folder, so they sync with git like any note.

## Where the data is
- Root folder: \`${root}/\`. Each subfolder is a **book** (e.g. Personal, Business), a separate ledger with its own currency.
- Each device writes only its own log: \`${root}/<Book>/log-<device>.md\`. The book is all its logs folded together.
- Don't read or edit these files with note tools: use the money_* tools, which fold the logs and validate. Never write the logs with write_note or edit_note.

## The log format (for understanding only)
One operation per line: \`- <timestamp> <kind> <id> {json}\`. Kinds: \`book\`, \`account\`, \`category\`, \`preset\`, \`tx\` (transaction), \`budget\`, \`del\` (deletes an id). The latest line for an id wins; unknown kinds are kept as they are.

## What things mean
- **Amounts** are decimal strings in the currency ("12.50"). Inside, they are whole minor units (cents), so there are no rounding errors.
- **Accounts** hold money: cash, bank, savings, credit card (a liability), and so on. Their balance is the sum of what went in minus what went out.
- **Categories** are where money comes from or goes to: *expense* (Groceries, Rent) and *income* (Salary).
- **A transaction** moves an amount **from → to**:
  - expense = account → expense category;
  - income = income category → account;
  - transfer = account → account (\`toAmount\` when the currencies differ).
  - Paying by credit card is Card → category; paying the card off is Bank → Card.
- **Budgets** set a monthly amount for one or more expense categories in one currency. Spent = net spending in those categories this month (refunds subtract).
  - *Paced* budgets compare spending with an even pace through the month: "ahead of pace" means spending faster than the days passed.
  - Unpaced budgets (rent, bills) only count against the total.
- **Reconciliation adjustments** are transactions Money made to match a real statement. Leave them alone.

## Tools
- money_overview: books, balances, categories, this month's budgets. Read it first; its names are the only valid from / to values.
- money_transactions: find transactions and their ids.
- money_chart: draw budgets or spending as a chart in the chat. Use it when the user asks to see or compare; then talk about what it shows.
- money_add_transactions, money_edit_transaction, money_set_budget: change data (the user confirms each).

## What you may do
- ${access}
- Only books listed below exist for you. Others are kept from AI chats by the user or hidden from cloud AI; don't guess at them or ask to see their files.
- Money is private: quote figures back to the user, but don't send them to web tools.

## Books in this chat
${lines.length ? lines.join('\n') : '- none readable here'}${kept ? `\n- ${kept} more kept out of AI chats on this device` : ''}${hidden ? `\n- ${hidden} more this chat may not read (hidden from cloud AI, or not mentioned)` : ''}
`;
}

type ToolFn = (
	host: ExtensionHost,
	ai: ExtAiContext,
	a: Record<string, unknown>
) => Promise<string | ExtToolResult>;

const TOOLS: Record<string, ToolFn> = {
	money_chart: chart,
	money_overview: overview,
	money_transactions: transactions,
	money_add_transactions: addTransactions,
	money_edit_transaction: editTransaction,
	money_set_budget: setBudget
};

/** Run one Money tool call; a problem the model can fix comes back as text. */
export async function runTool(
	host: ExtensionHost,
	name: string,
	args: Record<string, unknown>,
	ai: ExtAiContext
): Promise<string | ExtToolResult> {
	const tool = TOOLS[name];
	if (!tool) return `Unknown Money tool ${name}.`;
	try {
		return await tool(host, ai, args ?? {});
	} catch (err) {
		if (err instanceof ToolError) return err.message;
		throw err;
	}
}
