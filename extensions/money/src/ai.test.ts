import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
	const state = Object.assign(<T>(value: T) => value, {
		raw: <T>(value: T) => value,
		snapshot: <T>(value: T) => value
	});
	const derived = Object.assign(<T>(value: T) => value, { by: <T>(fn: () => T) => fn() });
	(globalThis as Record<string, unknown>).$state = state;
	(globalThis as Record<string, unknown>).$derived = derived;
});

import type { ExtAiContext } from '../../../src/shared/extApi';
import type { ExtToolResult } from '../../../src/shared/extApi';
import { docs, runTool as runRaw } from './ai';
import { cleanBars } from './chartData';

/** The text the model gets back. */
async function runTool(...args: Parameters<typeof runRaw>): Promise<string> {
	const out = await runRaw(...args);
	return typeof out === 'string' ? out : out.text;
}
import { acquireMoney, releaseMoney, sharedMoney } from './store.svelte';
import { createTestHost, type TestHost } from './testHost';

/** The chat's view: every note except those under `hidden` folders. */
function chat(host: TestHost, hidden: string[] = []): ExtAiContext & { reads: string[] } {
	const reads: string[] = [];
	const ok = (id: string) => !hidden.some((h) => id.startsWith(`${h}/`));
	return {
		reads,
		access: 'all',
		async readable(folder) {
			return [...host.notesMap.keys()].filter((id) => id.startsWith(`${folder}/`) && ok(id));
		},
		async read(id) {
			if (!ok(id)) return null;
			reads.push(id);
			return host.notesMap.get(id)?.text ?? null;
		}
	};
}

async function setup(books = ['Personal']) {
	const host = createTestHost({
		initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' }
	});
	const store = acquireMoney(host);
	await store.whenReady();
	for (const b of books) await store.createBook(b, { currency: 'USD' });
	await store.openBook(books[0]);
	return { host, store };
}

describe('Money AI tools', () => {
	it('adds transactions by name after the user confirms, one undo step', async () => {
		const { host, store } = await setup();
		const confirm = vi.spyOn(host.ui, 'confirm');
		const out = await runTool(
			host,
			'money_add_transactions',
			{
				transactions: [
					{ amount: '3.50', from: 'cash', to: 'Eating out', note: 'coffee', date: '2026-12-08' },
					{ amount: '1200', from: 'Salary', to: 'Bank', date: '2026-12-01' }
				]
			},
			chat(host)
		);
		expect(out).toMatch(/^Added 2 to Personal/);
		expect(confirm.mock.calls[0][0].message).toContain(
			'2026-12-08 · 3.50 USD · Cash → Eating out · coffee'
		);
		const txs = store.txs.map((t) => [t.date, t.amount, t.note ?? '']);
		expect(txs).toContainEqual(['2026-12-08', 350, 'coffee']);
		expect(host.notesMap.get('Money/Personal/log-dev1.md')!.text).toContain('"note":"coffee"');
		expect(store.undoLast()).toBe(true);
		expect(store.txs).toHaveLength(0);
		await releaseMoney(store);
		expect(sharedMoney()).toBeNull();
	});

	it('writes nothing when a row is wrong or the user declines', async () => {
		const { host, store } = await setup();
		const bad = await runTool(
			host,
			'money_add_transactions',
			{
				transactions: [
					{ amount: '5', from: 'Cash', to: 'Nope' },
					{ amount: '-1', from: 'Cash', to: 'Fun' }
				]
			},
			chat(host)
		);
		expect(bad).toContain('#1: No account or category called "Nope"');
		expect(bad).toContain('#2: Amount "-1"');
		vi.spyOn(host.ui, 'confirm').mockResolvedValue(false);
		const no = await runTool(
			host,
			'money_add_transactions',
			{ transactions: [{ amount: '5', from: 'Cash', to: 'Fun' }] },
			chat(host)
		);
		expect(no).toMatch(/declined/);
		expect(store.txs).toHaveLength(0);
		await releaseMoney(store);
	});

	it('reads, edits and deletes; never sees a hidden book', async () => {
		const { host, store } = await setup(['Personal', 'Private']);
		await runTool(
			host,
			'money_add_transactions',
			{
				book: 'personal',
				transactions: [{ amount: '10', from: 'Cash', to: 'Fun', date: '2026-12-02' }]
			},
			chat(host)
		);
		const ai = chat(host, ['Money/Private']);
		const list = await runTool(host, 'money_transactions', { book: 'Personal' }, ai);
		const id = /- (t-\S+) ·/.exec(list)![1];
		expect(list).toContain('2026-12-02 · 10.00 USD · Cash → Fun');
		expect(await runTool(host, 'money_overview', { book: 'Private' }, ai)).toMatch(
			/No readable book "Private". Books: Personal/
		);
		expect(ai.reads.every((r) => !r.startsWith('Money/Private'))).toBe(true);
		// One readable book: no need to name it.
		expect(
			await runTool(host, 'money_edit_transaction', { id, amount: '12', to: 'Groceries' }, ai)
		).toMatch(/Changed .*12.00 USD · Cash → Groceries/);
		expect(await runTool(host, 'money_edit_transaction', { id, delete: true }, ai)).toBe(
			`Deleted ${id}.`
		);
		expect(store.activeBook).toBe('Personal');
		await releaseMoney(store);
	});

	it('sets budgets and reports them in the overview', async () => {
		const { host, store } = await setup();
		const ai = chat(host);
		expect(
			await runTool(
				host,
				'money_set_budget',
				{ name: 'Food', categories: ['Groceries', 'Eating out'], amount: '400' },
				ai
			)
		).toMatch(/^Added the budget Food: 400.00 USD/);
		expect(
			await runTool(
				host,
				'money_set_budget',
				{ name: 'Pay', categories: ['Salary'], amount: '1' },
				ai
			)
		).toMatch(/isn't an expense category/);
		expect(
			await runTool(host, 'money_set_budget', { name: 'food', amount: '450', paced: false }, ai)
		).toMatch(/^Changed the budget Food: 450.00 USD .*paid in one go/);
		const today = new Date();
		const d = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`;
		await runTool(
			host,
			'money_add_transactions',
			{ transactions: [{ amount: '50', from: 'Cash', to: 'Groceries', date: d }] },
			ai
		);
		const view = await runTool(host, 'money_overview', {}, ai);
		expect(view).toContain(
			'- Food [Groceries, Eating out, paid in one go]: spent 50.00 USD of 450.00 USD, 400.00 USD left; on track'
		);
		expect(view).toContain('- Cash (asset): -50.00 USD');
		expect(store.ledger.budgets.size).toBe(1);
		expect(await runTool(host, 'money_set_budget', { name: 'Food', delete: true }, ai)).toBe(
			'Deleted the budget "Food".'
		);
		await releaseMoney(store);
	});

	it('explains how to give access when nothing is readable', async () => {
		const { host, store } = await setup();
		expect(await runTool(host, 'money_overview', {}, chat(host, ['Money']))).toMatch(
			/mention the Money folder/
		);
		await releaseMoney(store);
	});

	it('draws budgets as a chat view and returns the numbers as text', async () => {
		const { host, store } = await setup();
		const ai = chat(host);
		await runTool(
			host,
			'money_set_budget',
			{ name: 'Food', categories: ['Groceries'], amount: '100' },
			ai
		);
		const today = new Date();
		const d = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`;
		await runTool(
			host,
			'money_add_transactions',
			{ transactions: [{ amount: '150', from: 'Cash', to: 'Groceries', date: d }] },
			ai
		);
		const out = (await runRaw(host, 'money_chart', { chart: 'budgets' }, ai)) as ExtToolResult;
		expect(out.text).toMatch(/- Food: 150.00 of 100.00 USD \(over\)/);
		expect(out.view?.kind).toBe('bars');
		const bars = cleanBars(out.view?.data);
		expect(bars?.rows[0]).toMatchObject({ label: 'Food', status: 'over', fill: 1 });
		const spend = (await runRaw(host, 'money_chart', { chart: 'spending' }, ai)) as ExtToolResult;
		expect(cleanBars(spend.view?.data)?.rows[0]).toMatchObject({ label: 'Groceries', fill: 1 });
		await releaseMoney(store);
	});

	it('docs list readable books and only count the others', async () => {
		const { host, store } = await setup(['Personal', 'Private', 'Work']);
		await store.setAiBlocked('Work', true);
		expect(host.aiBlocked).toEqual(['Money/Work']);
		const text = await docs(host, { ...chat(host, ['Money/Private']), access: 'read' });
		expect(text).toContain('- Personal (Money/Personal/): readable in this chat');
		expect(text).not.toMatch(/Private|Work/);
		expect(text).toContain('1 more kept out of AI chats');
		expect(text).toContain('1 more this chat may not read');
		expect(text).toContain('Read only');
		await releaseMoney(store);
	});
});
