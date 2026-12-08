import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Vitest does not run the Svelte 5 rune compiler on `.svelte.ts` files; stub runes before import.
vi.hoisted(() => {
	const state = Object.assign(<T>(value: T) => value, {
		raw: <T>(value: T) => value,
		snapshot: <T>(value: T) => value
	});
	const derived = Object.assign(<T>(value: T) => value, {
		by: <T>(fn: () => T) => fn()
	});
	(globalThis as Record<string, unknown>).$state = state;
	(globalThis as Record<string, unknown>).$derived = derived;
});

import { newLog, opLine, parseLog, type Op } from './ledger/ops';
import { fold } from './ledger/state';
import {
	createMoney,
	DEFAULT_ACCOUNTS,
	DEFAULT_CATEGORIES,
	DEFAULT_ROOT,
	type MoneyDeviceState
} from './store.svelte';
import { createTestHost } from './testHost';

function makeLog(label: string, ops: Op[]): string {
	return `${newLog(label)}${ops.map(opLine).join('\n')}\n`;
}

beforeEach(() => {
	vi.useRealTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('device state and folder ownership', () => {
	it('generates a 4-char base36 device id once, owns Money/, and reuses saved state', async () => {
		const host = createTestHost({ platform: 'android' });
		const store = createMoney(host);

		// Owns default root synchronously at start.
		expect(host.owned).toEqual([DEFAULT_ROOT]);

		await store.whenReady();
		expect(store.ready).toBe(true);
		expect(store.device).toMatch(/^[0-9a-z]{4}$/);
		expect(store.deviceLabel).toBe('Android');
		expect(store.root).toBe('Money');
		expect(store.books).toEqual([]);
		expect(store.activeBook).toBeNull();

		const saved = host.savedState as MoneyDeviceState;
		expect(saved).toEqual({
			device: store.device,
			deviceLabel: 'Android',
			root: 'Money'
		});

		await store.destroy();

		// A second instance on the same device keeps the exact same device id and custom root.
		const host2 = createTestHost({
			platform: 'android',
			initialState: {
				device: saved.device,
				deviceLabel: 'Pixel',
				root: 'Finance/Money',
				lastBook: 'Personal',
				lastFrom: 'a-cash',
				widget: { book: 'Personal', showBalances: true }
			}
		});
		const store2 = createMoney(host2);
		await store2.whenReady();

		expect(store2.device).toBe(saved.device);
		expect(store2.deviceLabel).toBe('Pixel');
		expect(store2.root).toBe('Finance/Money');
		expect(store2.lastFrom).toBe('a-cash');
		expect(store2.widget).toEqual({ book: 'Personal', showBalances: true });
		expect(host2.owned).toEqual(['Finance/Money']);

		await store2.setRoot('Ledger');
		expect(store2.root).toBe('Ledger');
		expect(host2.owned).toEqual(['Ledger']);
		expect((host2.savedState as MoneyDeviceState).root).toBe('Ledger');

		await store2.destroy();
	});
});

describe('createBook', () => {
	it('creates folder, default accounts and categories, opens book, and persists lastBook', async () => {
		const host = createTestHost({
			platform: 'linux',
			initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' }
		});
		const store = createMoney(host);
		await store.whenReady();

		const name = await store.createBook('Personal', { currency: 'USD' });
		expect(name).toBe('Personal');
		expect(host.folders.has('Money')).toBe(true);
		expect(host.folders.has('Money/Personal')).toBe(true);

		const logId = 'Money/Personal/log-dev1.md';
		const note = host.notesMap.get(logId);
		expect(note).toBeDefined();
		expect(note!.encrypted).toBe(false);
		expect(note!.aiLocal).toBe(false);
		expect(note!.text).toContain('<!-- fr5a-money: 1 -->');
		expect(note!.text).toContain('# Money log · Laptop');

		expect(store.books.map((b) => b.name)).toEqual(['Personal']);
		expect(store.activeBook).toBe('Personal');
		expect(store.currency).toBe('USD');
		expect(
			store.accounts.map((a) => ({ name: a.name, kind: a.kind, currency: a.currency }))
		).toEqual(DEFAULT_ACCOUNTS.map((a) => ({ name: a.name, kind: a.kind, currency: 'USD' })));
		expect(store.categories.map((c) => ({ name: c.name, kind: c.kind }))).toEqual(
			DEFAULT_CATEGORIES.map((c) => ({ name: c.name, kind: c.kind }))
		);
		expect(store.totals.get('USD')).toBe(0);

		// Never writes ledger data into host.state.
		expect(host.savedState).toEqual({
			device: 'dev1',
			deviceLabel: 'Laptop',
			root: 'Money',
			lastBook: 'Personal'
		});

		// Zero-decimal currency formats opening balances as '0'.
		const jpy = await store.createBook('Travel', { currency: 'jpy' });
		expect(jpy).toBe('Travel');
		expect(store.currency).toBe('JPY');
		const travelText = host.notesMap.get('Money/Travel/log-dev1.md')!.text;
		expect(travelText).toContain('"opening":"0"');

		// Duplicate name (case-insensitive) is refused.
		expect(await store.createBook('personal')).toBeNull();
		expect(store.error).toMatch(/already exists/i);

		await store.destroy();
	});

	it('sets privacy before creating the first file and stops when encryption is refused', async () => {
		// Refused when encryption is not ready (no key).
		const noKeyHost = createTestHost({
			encryptionReady: false,
			initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' }
		});
		const store1 = createMoney(noKeyHost);
		await store1.whenReady();

		expect(await store1.createBook('Secret', { encrypted: true })).toBeNull();
		expect(noKeyHost.notesMap.size).toBe(0);
		expect(noKeyHost.creates).toHaveLength(0);
		expect(noKeyHost.notifications.some((n) => n.kind === 'error')).toBe(true);

		expect(await store1.createBook('Private', { hiddenFromAi: true })).toBeNull();
		expect(noKeyHost.notesMap.size).toBe(0);
		await store1.destroy();

		// When encryption IS ready, hiding from AI sets both hiddenFromAi and encrypted before creation.
		const readyHost = createTestHost({
			encryptionReady: true,
			initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' }
		});
		const store2 = createMoney(readyHost);
		await store2.whenReady();

		expect(await store2.createBook('Private', { hiddenFromAi: true })).toBe('Private');
		const created = readyHost.notesMap.get('Money/Private/log-dev1.md');
		expect(created).toBeDefined();
		expect(created!.encrypted).toBe(true);
		expect(created!.aiLocal).toBe(true);
		expect(store2.activePrivacy).toEqual({ encrypted: true, hiddenFromAi: true });

		await store2.destroy();
	});
});

describe('multi-device folding and external change watching', () => {
	it('folds two device logs and re-reads only files whose mtime changed on onChanged', async () => {
		const dev1Ops: Op[] = [
			{ ts: '2026-01-01T10:00:00.000Z', kind: 'book', id: 'book', data: { currency: 'USD' } },
			{
				ts: '2026-01-01T10:00:01.000Z',
				kind: 'account',
				id: 'a-cash',
				data: { name: 'Cash', kind: 'asset', currency: 'USD', opening: '100.00' }
			},
			{
				ts: '2026-01-01T10:00:02.000Z',
				kind: 'category',
				id: 'c-food',
				data: { name: 'Groceries', kind: 'expense' }
			},
			{
				ts: '2026-01-02T10:00:00.000Z',
				kind: 'tx',
				id: 't-1',
				data: { date: '2026-01-02', amount: '12.50', from: 'a-cash', to: 'c-food', note: 'Lunch' }
			}
		];
		const dev2Ops: Op[] = [
			{
				ts: '2026-01-03T10:00:00.000Z',
				kind: 'tx',
				id: 't-2',
				data: { date: '2026-01-03', amount: '7.50', from: 'a-cash', to: 'c-food', note: 'Coffee' }
			}
		];

		const host = createTestHost({
			initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' },
			initialNotes: {
				'Money/Personal/log-dev1.md': { text: makeLog('Laptop', dev1Ops), mtime: 10 },
				'Money/Personal/log-dev2.md': { text: makeLog('Phone', dev2Ops), mtime: 10 },
				'Money/Personal/readme.md': { text: '# Ignored non-log note', mtime: 10 },
				'Notes/hello.md': { text: '# Normal note', mtime: 10 }
			}
		});

		const store = createMoney(host);
		await store.whenReady();

		expect(store.books.map((b) => b.name)).toEqual(['Personal']);
		expect(store.activeBook).toBe('Personal');
		expect(store.txs).toHaveLength(2);
		expect(store.balanceOf('a-cash')).toBe(8000); // $100 - $12.50 - $7.50
		expect(store.totals.get('USD')).toBe(8000);
		expect(host.reads.sort()).toEqual(['Money/Personal/log-dev1.md', 'Money/Personal/log-dev2.md']);

		// Emitting onChanged with no mtime changes reads nothing.
		host.resetReads();
		host.emitChanged();
		await Promise.resolve();
		expect(host.reads).toEqual([]);

		// Sync pull updates ONLY log-dev2.md (new tx + edit of t-1).
		const dev2Updated: Op[] = [
			...dev2Ops,
			{
				ts: '2026-01-04T10:00:00.000Z',
				kind: 'tx',
				id: 't-1',
				data: { date: '2026-01-02', amount: '15.00', from: 'a-cash', to: 'c-food', note: 'Fixed' }
			},
			{
				ts: '2026-01-04T10:00:01.000Z',
				kind: 'tx',
				id: 't-3',
				data: { date: '2026-01-04', amount: '5.00', from: 'a-cash', to: 'c-food' }
			}
		];
		host.putExternal('Money/Personal/log-dev2.md', makeLog('Phone', dev2Updated), { mtime: 20 });
		await vi.waitFor(() => {
			expect(store.txs).toHaveLength(3);
		});

		// ONLY log-dev2.md was re-read; log-dev1.md was untouched.
		expect(host.reads).toEqual(['Money/Personal/log-dev2.md']);
		expect(store.balanceOf('a-cash')).toBe(7250); // $100 - $15 - $7.50 - $5
		expect(store.ledger.txs.get('t-1')?.note).toBe('Fixed');

		await store.destroy();
	});

	it('creates this device log on first write without rewriting another device log', async () => {
		const dev1Ops: Op[] = [
			{ ts: '2026-01-01T10:00:00.000Z', kind: 'book', id: 'book', data: { currency: 'USD' } },
			{
				ts: '2026-01-01T10:00:01.000Z',
				kind: 'account',
				id: 'a-cash',
				data: { name: 'Cash', kind: 'asset', currency: 'USD', opening: '50.00' }
			},
			{
				ts: '2026-01-01T10:00:02.000Z',
				kind: 'category',
				id: 'c-food',
				data: { name: 'Groceries', kind: 'expense' }
			}
		];
		const originalDev1Text = makeLog('Laptop', dev1Ops);

		const host = createTestHost({
			initialState: { device: 'dev2', deviceLabel: 'Phone', root: 'Money' },
			initialNotes: {
				'Money/Personal/log-dev1.md': { text: originalDev1Text, mtime: 1 }
			}
		});

		const store = createMoney(host);
		await store.whenReady();

		const txId = store.addTx({
			date: '2026-01-05',
			amount: '9.99',
			from: 'a-cash',
			to: 'c-food',
			note: 'Snack'
		});
		// Optimistically applied immediately before flush.
		expect(store.ledger.txs.get(txId)?.amount).toBe(999);
		expect(store.balanceOf('a-cash')).toBe(4001);

		await store.flush();

		// Second device got its own log file; dev1's log was never modified.
		expect(host.notesMap.get('Money/Personal/log-dev1.md')!.text).toBe(originalDev1Text);
		const dev2Note = host.notesMap.get('Money/Personal/log-dev2.md');
		expect(dev2Note).toBeDefined();
		expect(dev2Note!.text).toContain('# Money log · Phone');
		expect(parseLog(dev2Note!.text, 'log-dev2.md').some((o) => o.id === txId)).toBe(true);

		await store.destroy();
	});

	it('folds 10,000 ops well under 16 ms (directly and on store incremental onChanged)', async () => {
		const opsA: Op[] = [
			{ ts: '2026-01-01T00:00:00.000Z', kind: 'book', id: 'book', data: { currency: 'USD' } },
			{
				ts: '2026-01-01T00:00:01.000Z',
				kind: 'account',
				id: 'a-cash',
				data: { name: 'Cash', kind: 'asset', currency: 'USD', opening: '100000.00' }
			},
			{
				ts: '2026-01-01T00:00:02.000Z',
				kind: 'category',
				id: 'c-food',
				data: { name: 'Groceries', kind: 'expense' }
			}
		];
		const opsB: Op[] = [];
		for (let i = 0; i < 5000; i++) {
			opsA.push({
				ts: '2026-01-02T00:00:00.000Z',
				kind: 'tx',
				id: `t-a-${i}`,
				data: { date: '2026-01-02', amount: '1.25', from: 'a-cash', to: 'c-food' },
				file: 'log-dev1.md'
			});
			opsB.push({
				ts: '2026-01-03T00:00:00.000Z',
				kind: 'tx',
				id: `t-b-${i}`,
				data: { date: '2026-01-03', amount: '2.50', from: 'a-cash', to: 'c-food' },
				file: 'log-dev2.md'
			});
		}

		const allOps = [...opsA, ...opsB];
		// Warm up JIT once, then measure the 10,000-op fold (best of 3 to avoid OS preemption spikes).
		fold(allOps);
		let bestFoldMs = Infinity;
		let folded = fold(allOps);
		for (let run = 0; run < 3; run++) {
			const t0 = performance.now();
			folded = fold(allOps);
			const ms = performance.now() - t0;
			if (ms < bestFoldMs) bestFoldMs = ms;
		}

		expect(folded.txs.size).toBe(10000);
		expect(bestFoldMs).toBeLessThan(16);

		// Also verify incremental store sync re-reads only the changed log and re-folds 10,000+ ops under 16 ms.
		const host = createTestHost({
			initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' },
			initialNotes: {
				'Money/Big/log-dev1.md': { text: makeLog('Laptop', allOps), mtime: 1 }
			}
		});
		const store = createMoney(host);
		await store.whenReady();
		expect(store.txs).toHaveLength(10000);

		const extraOps: Op[] = [];
		let bestSyncMs = Infinity;
		for (let run = 1; run <= 3; run++) {
			host.resetReads();
			extraOps.push({
				ts: `2026-01-04T00:00:0${run}.000Z`,
				kind: 'tx',
				id: `t-extra-${run}`,
				data: { date: '2026-01-04', amount: '3.00', from: 'a-cash', to: 'c-food' }
			});
			const s0 = performance.now();
			host.putExternal('Money/Big/log-dev2.md', makeLog('Phone', extraOps), { mtime: run + 1 });
			for (let i = 0; i < 10 && store.ledger.txs.size < 10000 + run; i++) {
				await Promise.resolve();
			}
			const ms = performance.now() - s0;
			if (ms < bestSyncMs) bestSyncMs = ms;
			expect(host.reads).toEqual(['Money/Big/log-dev2.md']);
		}

		expect(store.ledger.txs.size).toBe(10003);
		expect(bestSyncMs).toBeLessThan(16);

		await store.destroy();
	});

	it('flushes pending writes before switching books and picks up newly synced books', async () => {
		const host = createTestHost({
			initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' }
		});
		const store = createMoney(host);
		await store.whenReady();
		expect(store.books).toEqual([]);

		// Sync delivers a book while the store is in empty state -> opens it automatically.
		const syncedOps: Op[] = [
			{ ts: '2026-01-01T10:00:00.000Z', kind: 'book', id: 'book', data: { currency: 'EUR' } },
			{
				ts: '2026-01-01T10:00:01.000Z',
				kind: 'account',
				id: 'a-eur',
				data: { name: 'Checking', kind: 'asset', currency: 'EUR', opening: '200.00' }
			},
			{
				ts: '2026-01-01T10:00:02.000Z',
				kind: 'category',
				id: 'c-misc',
				data: { name: 'Other', kind: 'expense' }
			}
		];
		host.putExternal('Money/Business/log-dev2.md', makeLog('Phone', syncedOps));
		await vi.waitFor(() => {
			expect(store.activeBook).toBe('Business');
			expect(store.currency).toBe('EUR');
		});

		// Create a second book, commit an unflushed tx, then immediately switch back to Business.
		await store.createBook('Personal', { currency: 'USD' });
		const cash = store.accounts.find((a) => a.name === 'Cash')!;
		const food = store.categories.find((c) => c.name === 'Groceries')!;
		store.addTx({ date: '2026-02-01', amount: '11.25', from: cash.id, to: food.id });
		expect(host.writes).toHaveLength(0);

		// openBook flushes Personal's pending tx before switching.
		expect(await store.openBook('Business')).toBe(true);
		expect(store.activeBook).toBe('Business');
		expect(store.currency).toBe('EUR');
		expect(host.writes).toHaveLength(1);
		expect(host.writes[0].id).toBe('Money/Personal/log-dev1.md');

		// Switch back to Personal and verify the flushed tx persisted.
		expect(await store.openBook('Personal')).toBe(true);
		expect(store.balanceOf(cash.id)).toBe(-1125);

		await store.destroy();
	});
});

describe('write coalescing, serialization, CRUD, and undoLast', () => {
	it('coalesces rapid commits into one write and enforces the 300 ms interval', async () => {
		vi.useFakeTimers();

		const host = createTestHost({
			initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' }
		});
		const store = createMoney(host);
		await store.whenReady();
		await store.createBook('Personal');

		const cash = store.accounts.find((a) => a.name === 'Cash')!;
		const food = store.categories.find((c) => c.name === 'Groceries')!;

		// Burst 1: 5 rapid commits in the same turn -> 0 writes immediately, 1 write after 1 frame.
		for (let i = 0; i < 5; i++) {
			store.addTx({
				date: '2026-02-01',
				amount: '1.00',
				from: cash.id,
				to: food.id,
				note: `item ${i}`
			});
		}
		expect(store.txs).toHaveLength(5);
		expect(host.writes).toHaveLength(0);

		await vi.advanceTimersByTimeAsync(20);
		expect(host.writes).toHaveLength(1);
		expect(parseLog(host.writes[0].text).filter((o) => o.kind === 'tx')).toHaveLength(5);

		// Burst 2: commits 50 ms and 120 ms later wait for the 300 ms window, then coalesce into 1 write.
		await vi.advanceTimersByTimeAsync(50);
		store.addTx({ date: '2026-02-02', amount: '2.00', from: cash.id, to: food.id, note: 'b1' });
		await vi.advanceTimersByTimeAsync(70);
		store.addTx({ date: '2026-02-02', amount: '3.00', from: cash.id, to: food.id, note: 'b2' });
		expect(host.writes).toHaveLength(1);

		await vi.advanceTimersByTimeAsync(200);
		expect(host.writes).toHaveLength(2);
		expect(parseLog(host.writes[1].text).filter((o) => o.kind === 'tx')).toHaveLength(7);

		await store.destroy();
	});

	it('serializes writes while an earlier write is still in flight', async () => {
		vi.useFakeTimers();

		const host = createTestHost({
			initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' }
		});
		const store = createMoney(host);
		await store.whenReady();
		await store.createBook('Personal');

		const cash = store.accounts.find((a) => a.name === 'Cash')!;
		const food = store.categories.find((c) => c.name === 'Groceries')!;

		let activeWrites = 0;
		let maxConcurrent = 0;
		let releaseFirst: (() => void) | null = null;
		let callCount = 0;
		host.onWrite = async () => {
			callCount++;
			activeWrites++;
			if (activeWrites > maxConcurrent) maxConcurrent = activeWrites;
			if (callCount === 1) {
				await new Promise<void>((resolve) => {
					releaseFirst = resolve;
				});
			}
			activeWrites--;
		};

		store.addTx({ date: '2026-02-01', amount: '1.00', from: cash.id, to: food.id });
		await vi.advanceTimersByTimeAsync(20);
		expect(callCount).toBe(1);

		// Two more commits arrive while write #1 is in flight.
		store.addTx({ date: '2026-02-02', amount: '2.00', from: cash.id, to: food.id });
		store.addTx({ date: '2026-02-03', amount: '3.00', from: cash.id, to: food.id });
		expect(callCount).toBe(1);

		const flushing = store.flush();
		releaseFirst!();
		await flushing;

		expect(maxConcurrent).toBe(1);
		expect(host.writes).toHaveLength(2);
		expect(parseLog(host.writes[1].text).filter((o) => o.kind === 'tx')).toHaveLength(3);

		await store.destroy();
	});

	it('supports add / edit / remove for every kind and undoLast() across all operations', async () => {
		const host = createTestHost({
			initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' }
		});
		const store = createMoney(host);
		await store.whenReady();
		await store.createBook('Personal');

		// Account: add, edit, remove, undo remove, undo edit, undo add.
		const accId = store.addAccount({
			name: 'Savings',
			kind: 'asset',
			currency: 'USD',
			opening: '500.00'
		});
		expect(store.ledger.accounts.get(accId)?.opening).toBe(50000);
		store.editAccount(accId, {
			name: 'High Yield',
			kind: 'asset',
			currency: 'USD',
			opening: '750.00'
		});
		expect(store.ledger.accounts.get(accId)?.name).toBe('High Yield');
		store.removeAccount(accId);
		expect(store.ledger.accounts.has(accId)).toBe(false);

		expect(store.undoLast()).toBe(true);
		expect(store.ledger.accounts.get(accId)?.name).toBe('High Yield');
		expect(store.ledger.accounts.get(accId)?.opening).toBe(75000);

		expect(store.undoLast()).toBe(true);
		expect(store.ledger.accounts.get(accId)?.name).toBe('Savings');
		expect(store.ledger.accounts.get(accId)?.opening).toBe(50000);

		expect(store.undoLast()).toBe(true);
		expect(store.ledger.accounts.has(accId)).toBe(false);
		expect(store.canUndo).toBe(false);
		expect(store.undoLast()).toBe(false);

		// Category, Preset, Tx, Recon, Book CRUD.
		const cash = store.accounts.find((a) => a.name === 'Cash')!;
		const catId = store.addCategory({ name: 'Coffee', kind: 'expense' });
		store.editCategory(catId, { name: 'Cafe', kind: 'expense' });
		expect(store.ledger.categories.get(catId)?.name).toBe('Cafe');

		const presetId = store.addPreset({
			name: 'Morning coffee',
			sign: '-',
			amount: '3.50',
			from: cash.id,
			to: catId
		});
		store.editPreset(presetId, {
			name: 'Latte',
			sign: '-',
			amount: '4.50',
			from: cash.id,
			to: catId
		});
		expect(store.ledger.presets.get(presetId)?.name).toBe('Latte');

		const txId = store.addTx({
			date: '2026-03-01',
			amount: '4.50',
			from: cash.id,
			to: catId,
			note: 'Oat latte'
		});
		store.editTx(txId, {
			date: '2026-03-01',
			amount: '5.00',
			from: cash.id,
			to: catId,
			note: 'Large latte'
		});
		expect(store.ledger.txs.get(txId)?.amount).toBe(500);

		const reconId = store.addRecon({
			account: cash.id,
			date: '2026-03-01',
			balance: '-5.00'
		});
		store.editRecon(reconId, {
			account: cash.id,
			date: '2026-03-02',
			balance: '-5.00'
		});
		expect(store.ledger.recons.get(reconId)?.date).toBe('2026-03-02');
		store.removeRecon(reconId);
		expect(store.ledger.recons.has(reconId)).toBe(false);
		expect(store.undoLast()).toBe(true);
		expect(store.ledger.recons.get(reconId)?.date).toBe('2026-03-02');

		store.editBook({ currency: 'EUR' });
		expect(store.currency).toBe('EUR');
		expect(store.undoLast()).toBe(true);
		expect(store.currency).toBe('USD');

		store.removePreset(presetId);
		expect(store.ledger.presets.has(presetId)).toBe(false);
		store.removeTx(txId);
		expect(store.ledger.txs.has(txId)).toBe(false);
		store.removeCategory(catId);
		expect(store.ledger.categories.has(catId)).toBe(false);

		// Flush and reload in a fresh store to verify disk round-trip matches in-memory state.
		await store.flush();
		await store.destroy();

		const reloaded = createMoney(host);
		await reloaded.whenReady();
		expect(reloaded.currency).toBe('USD');
		expect(reloaded.ledger.accounts.has(accId)).toBe(false);
		expect(reloaded.ledger.categories.has(catId)).toBe(false);
		expect(reloaded.ledger.presets.has(presetId)).toBe(false);
		expect(reloaded.ledger.txs.has(txId)).toBe(false);
		expect(reloaded.ledger.recons.get(reconId)?.date).toBe('2026-03-02');

		await reloaded.destroy();
	});
});

describe('locked / encrypted flow and book privacy', () => {
	it('enters locked state for encrypted books when vault is locked and loads after unlock', async () => {
		const ops: Op[] = [
			{ ts: '2026-01-01T10:00:00.000Z', kind: 'book', id: 'book', data: { currency: 'USD' } },
			{
				ts: '2026-01-01T10:00:01.000Z',
				kind: 'account',
				id: 'a-bank',
				data: { name: 'Bank', kind: 'asset', currency: 'USD', opening: '2500.00' }
			}
		];

		const host = createTestHost({
			locked: true,
			encryptionReady: true,
			encryptedFolders: ['Money/Personal'],
			initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' },
			initialNotes: {
				'Money/Personal/log-dev1.md': { text: makeLog('Laptop', ops), encrypted: true, mtime: 5 }
			}
		});

		const store = createMoney(host);
		await store.whenReady();

		expect(store.activeBook).toBe('Personal');
		expect(store.locked).toBe(true);
		expect(store.accounts).toEqual([]);
		expect(host.reads).toEqual([]);
		expect(() => store.addCategory({ name: 'Nope', kind: 'expense' })).toThrow(/locked/i);

		// Host state never caches decrypted data.
		expect(JSON.stringify(host.savedState)).not.toContain('2500');
		expect(JSON.stringify(host.savedState)).not.toContain('Bank');

		// Unlocking loads the book.
		expect(await store.unlock()).toBe(true);
		expect(store.locked).toBe(false);
		expect(store.accounts).toHaveLength(1);
		expect(store.balanceOf('a-bank')).toBe(250000);

		// Re-locking drops decrypted data immediately.
		host.setLocked(true, true);
		await vi.waitFor(() => {
			expect(store.locked).toBe(true);
		});
		expect(store.accounts).toEqual([]);
		expect(store.totals.size).toBe(0);

		await store.destroy();
	});

	it('transitions to locked state when host.notes.read throws VaultLockedError', async () => {
		const ops: Op[] = [
			{ ts: '2026-01-01T10:00:00.000Z', kind: 'book', id: 'book', data: { currency: 'USD' } },
			{
				ts: '2026-01-01T10:00:01.000Z',
				kind: 'account',
				id: 'a-cash',
				data: { name: 'Cash', kind: 'asset', currency: 'USD', opening: '10.00' }
			}
		];

		const host = createTestHost({
			locked: false,
			initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' },
			initialNotes: {
				'Money/Personal/log-dev1.md': { text: makeLog('Laptop', ops), encrypted: true, mtime: 5 }
			}
		});
		host.forceReadLockedError = true;

		const store = createMoney(host);
		await store.whenReady();

		expect(store.locked).toBe(true);
		expect(store.accounts).toEqual([]);

		host.forceReadLockedError = false;
		expect(await store.unlock()).toBe(true);
		expect(store.locked).toBe(false);
		expect(store.balanceOf('a-cash')).toBe(1000);

		await store.destroy();
	});

	it('passes through setEncrypted and setHiddenFromAi and reflects privacy.folder', async () => {
		const host = createTestHost({
			encryptionReady: true,
			initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' }
		});
		const store = createMoney(host);
		await store.whenReady();
		await store.createBook('Personal');

		expect(store.bookPrivacy('Personal')).toEqual({ encrypted: false, hiddenFromAi: false });
		expect(store.activePrivacy).toEqual({ encrypted: false, hiddenFromAi: false });

		expect(await store.setHiddenFromAi('Personal', true)).toBe(true);
		expect(store.activePrivacy).toEqual({ encrypted: true, hiddenFromAi: true });
		expect(store.bookPrivacy('Personal')).toEqual({ encrypted: true, hiddenFromAi: true });

		// Unhiding from AI keeps encryption on.
		expect(await store.setHiddenFromAi('Personal', false)).toBe(true);
		expect(store.activePrivacy).toEqual({ encrypted: true, hiddenFromAi: false });

		expect(await store.setEncrypted('Personal', false)).toBe(true);
		expect(store.activePrivacy).toEqual({ encrypted: false, hiddenFromAi: false });

		await store.destroy();
	});
});

describe('moveAccount', () => {
	it('swaps display order in one undoable commit and keeps the order through a reload', async () => {
		const host = createTestHost({
			initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' }
		});
		const store = createMoney(host);
		await store.whenReady();
		await store.createBook('Personal');

		const names = () => store.accounts.map((a) => a.name);
		expect(names()).toEqual(DEFAULT_ACCOUNTS.map((a) => a.name));

		expect(store.moveAccount(store.accounts[0].id, -1)).toBe(false);
		expect(store.moveAccount(store.accounts[2].id, 1)).toBe(false);

		expect(store.moveAccount(store.accounts[2].id, -1)).toBe(true);
		expect(names()).toEqual(['Cash', 'Credit card', 'Bank']);

		const added = store.addAccount({
			name: 'Wallet',
			kind: 'asset',
			currency: 'EUR',
			opening: '0.00'
		});
		expect(names()).toEqual(['Cash', 'Credit card', 'Bank', 'Wallet']);
		expect(store.moveAccount(added, -1)).toBe(true);
		expect(names()).toEqual(['Cash', 'Credit card', 'Wallet', 'Bank']);

		expect(store.undoLast()).toBe(true);
		expect(names()).toEqual(['Cash', 'Credit card', 'Bank', 'Wallet']);

		await store.flush();
		await store.destroy();

		const again = createMoney(host);
		await again.whenReady();
		expect(again.accounts.map((a) => a.name)).toEqual(['Cash', 'Credit card', 'Bank', 'Wallet']);
		await again.destroy();
	});
});

describe('reconcile', () => {
	it('adds one adjustment + recon, records the latest recon, and undoes both in one step', async () => {
		const host = createTestHost({
			initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' }
		});
		const store = createMoney(host);
		await store.whenReady();
		await store.createBook('Personal');

		const cash = store.accounts.find((a) => a.name === 'Cash')!;
		const before = store.balanceOf(cash.id);
		const txCount = store.ledger.txs.size;

		const diff = store.reconcile(cash.id, before - 1240, '2026-12-01');
		expect(diff).toBe(-1240);
		expect(store.balanceOf(cash.id)).toBe(before - 1240);
		expect(store.ledger.txs.size).toBe(txCount + 1);
		const adj = [...store.ledger.txs.values()].find((t) => t.recon);
		expect(adj).toMatchObject({ amount: 1240, from: cash.id, to: 'c-adjust' });
		expect(store.lastReconOf(cash.id)).toMatchObject({
			date: '2026-12-01',
			balance: before - 1240,
			adjustment: adj!.id
		});

		// Matching: only a recon record, no new transaction.
		expect(store.reconcile(cash.id, before - 1240, '2026-12-02')).toBe(0);
		expect(store.ledger.txs.size).toBe(txCount + 1);
		expect(store.lastReconOf(cash.id)?.date).toBe('2026-12-02');
		expect(store.lastReconOf(cash.id)?.adjustment).toBeUndefined();

		expect(store.undoLast()).toBe(true);
		expect(store.lastReconOf(cash.id)?.date).toBe('2026-12-01');
		expect(store.undoLast()).toBe(true);
		expect(store.lastReconOf(cash.id)).toBeUndefined();
		expect(store.ledger.txs.size).toBe(txCount);
		expect(store.ledger.categories.has('c-adjust')).toBe(false);
		expect(store.balanceOf(cash.id)).toBe(before);

		await store.destroy();
	});
});

describe('importTxs', () => {
	it('creates placeholders, writes txs in one batch, upserts by id, and undoes in one step', async () => {
		const host = createTestHost({
			initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' }
		});
		const store = createMoney(host);
		await store.whenReady();
		await store.createBook('Personal');

		const cash = store.accounts.find((a) => a.name === 'Cash')!;
		const groc = store.categories.find((c) => c.name === 'Groceries')!;
		const first = store.addTx({ date: '2026-03-01', amount: '1.00', from: cash.id, to: groc.id });
		const txCount = store.ledger.txs.size;
		const catCount = store.ledger.categories.size;

		const n = store.importTxs(
			{
				creates: [
					{ key: 'new:category:0', kind: 'category', data: { name: 'Books', kind: 'expense' } }
				],
				txs: [
					{ data: { date: '2026-03-02', amount: '4.00', from: cash.id, to: 'new:category:0' } },
					{ data: { date: '2026-03-03', amount: '5.00', from: cash.id, to: 'new:category:0' } },
					{ id: first, data: { date: '2026-03-01', amount: '2.00', from: cash.id, to: groc.id } }
				]
			},
			'b1'
		);
		expect(n).toBe(3);
		const books = store.categories.find((c) => c.name === 'Books')!;
		expect(books.id).toMatch(/^c-dev1-/);
		expect(store.ledger.txs.size).toBe(txCount + 2);
		expect([...store.ledger.txs.values()].filter((t) => t.to === books.id)).toHaveLength(2);
		expect(store.ledger.txs.get(first)?.amount).toBe(200);

		// A later commit in the same batch joins the same undo step.
		store.importTxs(
			{
				creates: [],
				txs: [{ data: { date: '2026-03-04', amount: '6.00', from: cash.id, to: groc.id } }]
			},
			'b1'
		);
		expect(store.ledger.txs.size).toBe(txCount + 3);
		store.addCategory({ name: 'Extra', kind: 'expense' });
		expect(store.undoLast()).toBe(true);
		expect(store.undoLast()).toBe(true);
		expect(store.ledger.txs.size).toBe(txCount);
		expect(store.ledger.categories.size).toBe(catCount);
		expect(store.ledger.txs.get(first)?.amount).toBe(100);

		await store.flush();
		const logs = host.notes.list().filter((x) => /log-dev1\.md$/.test(x.id));
		expect(logs).toHaveLength(1);
		await store.destroy();
	});
});

describe('safety and consistency regressions', () => {
	it('never overwrites the device log when the vault locks while a write is queued', async () => {
		vi.useFakeTimers();

		const host = createTestHost({
			initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' }
		});
		const store = createMoney(host);
		await store.whenReady();
		await store.createBook('Secret', { encrypted: true });

		const cash = store.accounts.find((a) => a.name === 'Cash')!;
		const food = store.categories.find((c) => c.name === 'Groceries')!;
		store.addTx({ date: '2026-03-01', amount: '10.00', from: cash.id, to: food.id, note: 'saved' });
		await store.flush();

		const logId = 'Money/Secret/log-dev1.md';
		const beforeText = host.notesMap.get(logId)!.text;

		// Queue another tx, then lock the vault before the write timer fires.
		store.addTx({ date: '2026-03-02', amount: '5.00', from: cash.id, to: food.id, note: 'queued' });
		host.setLocked(true);
		await vi.advanceTimersByTimeAsync(500);

		expect(store.locked).toBe(true);
		expect(host.notesMap.get(logId)!.text).toBe(beforeText);
		await store.destroy();
	});

	it('preserves <!-- ai: local --> across subsequent writes to a newly created device log', async () => {
		const seedLog = [
			'<!-- ai: local -->',
			'<!-- fr5a-money: 1 -->',
			'# Money log · Phone',
			'',
			'- 2026-01-01T10:00:00.000Z book book {"currency":"USD"}',
			'- 2026-01-01T10:00:01.000Z account a-cash {"currency":"USD","kind":"asset","name":"Cash","opening":"100.00"}',
			'- 2026-01-01T10:00:02.000Z category c-groc {"kind":"expense","name":"Groceries"}',
			''
		].join('\n');
		const host = createTestHost({
			initialState: { device: 'dev2', deviceLabel: 'Laptop', root: 'Money' },
			hiddenFolders: ['Money/Private'],
			encryptedFolders: ['Money/Private'],
			initialNotes: {
				'Money/Private/log-dev1.md': { text: seedLog, encrypted: true, aiLocal: true }
			}
		});
		const store = createMoney(host);
		await store.whenReady();

		// First write creates log-dev2.md; second write appends to it.
		store.addTx({
			date: '2026-03-01',
			amount: '4.00',
			from: 'a-cash',
			to: 'c-groc',
			note: 'first'
		});
		await store.flush();
		store.addTx({
			date: '2026-03-02',
			amount: '6.00',
			from: 'a-cash',
			to: 'c-groc',
			note: 'second'
		});
		await store.flush();

		const text = host.notesMap.get('Money/Private/log-dev2.md')!.text;
		expect(text).toContain('<!-- ai: local -->');
		expect(text).toContain('"note":"first"');
		expect(text).toContain('"note":"second"');
		await store.destroy();
	});

	it('bumps bookVersion after switching books, respects future book ts, and batches removeTxs', async () => {
		const futureLog = [
			'<!-- fr5a-money: 1 -->',
			'# Money log · Future',
			'',
			'- 2099-01-01T00:00:00.000Z book book {"currency":"EUR"}',
			'- 2026-01-01T10:00:01.000Z account a-cash {"currency":"EUR","kind":"asset","name":"Cash","opening":"50.00"}',
			'- 2026-01-01T10:00:02.000Z category c-groc {"kind":"expense","name":"Groceries"}',
			''
		].join('\n');
		const host = createTestHost({
			initialState: { device: 'dev1', deviceLabel: 'Laptop', root: 'Money' },
			initialNotes: { 'Money/Clock/log-other.md': futureLog }
		});
		const store = createMoney(host);
		await store.whenReady();

		// editBook beats a future-skewed peer timestamp.
		expect(store.currency).toBe('EUR');
		store.editBook({ currency: 'USD' });
		expect(store.currency).toBe('USD');

		// removeTxs deletes multiple rows in one commit & one undo step.
		const t1 = store.addTx({ date: '2026-03-01', amount: '1.00', from: 'a-cash', to: 'c-groc' });
		const t2 = store.addTx({ date: '2026-03-02', amount: '2.00', from: 'a-cash', to: 'c-groc' });
		expect(store.removeTxs([t1, t2])).toBe(2);
		expect(store.ledger.txs.size).toBe(0);
		expect(store.undoLast()).toBe(true);
		expect(store.ledger.txs.size).toBe(2);

		// Creating & switching books bumps bookVersion after the new ledger is loaded.
		const beforeVer = store.bookVersion;
		await store.createBook('Second', { currency: 'GBP' });
		expect(store.bookVersion).toBeGreaterThan(beforeVer);
		expect(store.currency).toBe('GBP');

		const ver2 = store.bookVersion;
		await store.openBook('Clock');
		expect(store.bookVersion).toBeGreaterThan(ver2);
		expect(store.activeBook).toBe('Clock');

		await store.destroy();
	});
});
