import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createLock } from './lock';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('lets one in at a time, even when two ask at once', async () => {
	const lock = createLock();
	const got = [lock.take(0), lock.take(0)];
	expect(await Promise.all(got)).toEqual([true, false]);
	lock.release();
	expect(lock.taken).toBe(false);
	expect(await lock.take(0)).toBe(true);
});

it('waits for whoever has it, but no longer than asked', async () => {
	const lock = createLock();
	await lock.take();
	const brief = lock.take(1_000);
	const patient = lock.take();
	await vi.advanceTimersByTimeAsync(1_100);
	expect(await brief).toBe(false);
	lock.release();
	await vi.advanceTimersByTimeAsync(100);
	expect(await patient).toBe(true);
	expect(lock.taken).toBe(true);
});
