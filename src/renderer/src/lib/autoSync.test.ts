import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AFTER_EDIT, AT_START, AutoSync, EVERY, FRESH, RETRY, type SyncEnv } from './autoSync';
import type { SyncOutcome } from './sync';

const OK: SyncOutcome = { status: 'ok' };

function setup() {
	const t = {
		online: true,
		visible: true,
		busy: false,
		syncs: 0,
		/** How the next syncs end; the last one counts for the rest. */
		ends: [OK] as (SyncOutcome | Promise<SyncOutcome>)[],
		fire: (event: string) => [...(listeners[event] ?? [])].forEach((cb) => cb()),
		listening: () => Object.values(listeners).reduce((n, set) => n + set.size, 0),
		auto: null as unknown as AutoSync
	};
	const listeners: Record<string, Set<() => void>> = {};
	const env: SyncEnv = {
		online: () => t.online,
		visible: () => t.visible,
		on(event, cb) {
			(listeners[event] ??= new Set()).add(cb);
			return () => listeners[event].delete(cb);
		}
	};
	// As the store does: one sync at a time, and each tells the controller.
	const sync = async (): Promise<SyncOutcome> => {
		t.syncs++;
		const ended = t.auto.began();
		const out = await (t.ends.length > 1 ? t.ends.shift()! : t.ends[0]);
		ended(out);
		return out;
	};
	t.auto = new AutoSync({ sync, busy: () => t.busy }, env);
	return { ...t, t, sync };
}

/** Started, with its first sync done. */
async function running() {
	const s = setup();
	s.auto.start();
	await vi.advanceTimersByTimeAsync(AT_START);
	expect(s.t.syncs).toBe(1);
	s.t.syncs = 0;
	return s;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('AutoSync', () => {
	it('syncs shortly after the start, even when edits come in', async () => {
		const { t, auto } = setup();
		auto.start();
		auto.start();
		auto.edited();
		await vi.advanceTimersByTimeAsync(AT_START - 1);
		expect(t.syncs).toBe(0);
		await vi.advanceTimersByTimeAsync(1);
		expect(t.syncs).toBe(1);
		expect(auto.dirty).toBe(false);
	});

	it('syncs once, 20 s after the last edit', async () => {
		const { t, auto } = await running();
		auto.edited();
		await vi.advanceTimersByTimeAsync(AFTER_EDIT - 1000);
		auto.edited();
		await vi.advanceTimersByTimeAsync(AFTER_EDIT - 1);
		expect(t.syncs).toBe(0);
		await vi.advanceTimersByTimeAsync(1);
		expect(t.syncs).toBe(1);
		await vi.advanceTimersByTimeAsync(AFTER_EDIT);
		expect(t.syncs).toBe(1);
	});

	it('an edit made while a sync runs gets its own', async () => {
		const { t, auto } = await running();
		let end!: (out: SyncOutcome) => void;
		t.ends = [new Promise((r) => (end = r)), OK];
		auto.edited();
		await vi.advanceTimersByTimeAsync(AFTER_EDIT);
		auto.edited();
		end(OK);
		await vi.advanceTimersByTimeAsync(0);
		expect(auto.dirty).toBe(true);
		await vi.advanceTimersByTimeAsync(AFTER_EDIT);
		expect(t.syncs).toBe(2);
		expect(auto.dirty).toBe(false);
	});

	it('looks for changes every 5 minutes while the app is in front', async () => {
		const { t } = await running();
		await vi.advanceTimersByTimeAsync(EVERY);
		expect(t.syncs).toBe(1);
		t.visible = false;
		await vi.advanceTimersByTimeAsync(EVERY * 3);
		expect(t.syncs).toBe(1);
	});

	it('syncs when the app comes back, unless it just did', async () => {
		const { t } = await running();
		t.fire('focus');
		t.fire('visible');
		expect(t.syncs).toBe(0);
		await vi.advanceTimersByTimeAsync(FRESH + 1);
		t.fire('visible');
		await vi.advanceTimersByTimeAsync(0);
		t.fire('focus');
		expect(t.syncs).toBe(1);
	});

	it('tries again as soon as the app comes back after one that failed', async () => {
		const { t, auto } = await running();
		t.ends = [{ status: 'error', code: 'network' }, OK];
		auto.edited();
		await vi.advanceTimersByTimeAsync(AFTER_EDIT);
		expect(auto.dirty).toBe(true);
		await vi.advanceTimersByTimeAsync(FRESH + 1);
		expect(t.syncs).toBe(1); // no retry in a loop
		t.fire('focus');
		await vi.advanceTimersByTimeAsync(0);
		expect(t.syncs).toBe(2);
		expect(auto.dirty).toBe(false);
	});

	it('waits for the network', async () => {
		const { t, auto } = await running();
		t.online = false;
		auto.edited();
		await vi.advanceTimersByTimeAsync(AFTER_EDIT + EVERY);
		expect(t.syncs).toBe(0);
		t.online = true;
		t.fire('online');
		expect(t.syncs).toBe(1);
	});

	it('waits for a pause, and for another sync', async () => {
		const { t, auto } = await running();
		t.busy = true;
		auto.edited();
		await vi.advanceTimersByTimeAsync(AFTER_EDIT + RETRY);
		expect(t.syncs).toBe(0);
		t.busy = false;
		t.ends = [{ status: 'busy' }, OK];
		await vi.advanceTimersByTimeAsync(RETRY);
		expect(t.syncs).toBe(1);
		expect(auto.dirty).toBe(true);
		await vi.advanceTimersByTimeAsync(RETRY);
		expect(t.syncs).toBe(2);
		expect(auto.dirty).toBe(false);
	});

	it('the user’s own sync counts: no second one after it', async () => {
		const { t, auto, sync } = await running();
		auto.edited();
		await sync();
		await vi.advanceTimersByTimeAsync(AFTER_EDIT);
		expect(t.syncs).toBe(1);
		expect(auto.dirty).toBe(false);
	});

	it('sends the last edits as the app closes, and only then', async () => {
		const { t, auto } = await running();
		await auto.leave();
		expect(t.syncs).toBe(0);
		auto.edited();
		await auto.leave();
		expect(t.syncs).toBe(1);
	});

	it('does nothing once stopped', async () => {
		const { t, auto } = await running();
		auto.edited();
		auto.stop();
		auto.edited();
		await auto.leave();
		await vi.advanceTimersByTimeAsync(EVERY * 2);
		expect(t.syncs).toBe(0);
		expect(t.listening()).toBe(0);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('sends for someone who waits: after the sync under way, and not forever', async () => {
		const { t, auto } = await running();
		t.ends = [{ status: 'busy' }, { status: 'busy' }, OK];
		const sent = auto.send(5_000);
		await vi.advanceTimersByTimeAsync(300);
		expect(await sent).toBe(true);
		expect(t.syncs).toBe(3);

		for (const status of ['blocked', 'error'] as const) {
			t.ends = [{ status }];
			expect(await auto.send(5_000)).toBe(false);
		}
		t.ends = [new Promise(() => {})];
		const late = auto.send(5_000);
		await vi.advanceTimersByTimeAsync(5_000);
		expect(await late).toBe(false);
		t.online = false;
		expect(await auto.send(5_000)).toBe(false);
	});
});
