import { expect, test, type Browser, type Page } from '@playwright/test';
import { installFakeApi } from './fakeApi';

/**
 * Sync as the app shows it: edits that come in while a note is open, the dot on the Sync button,
 * what happens by itself and what waits for the user. The sync is a stand-in (`fakeSync`); the
 * real ones run in `src/main/gitSync*.test.ts` and `e2e-web/`.
 */

interface FakeSync {
	/** `quiet` of every sync so far. */
	runs: boolean[];
	/** Edits from elsewhere the next sync brings: in note `id`, `from` becomes `to`. */
	incoming: { id: string; from: string; to: string }[];
	/** The next syncs stay under way until `release()`. */
	hold: boolean;
	release(): void;
	/** How the next syncs end; null = they work. */
	result: unknown;
	/** The arguments of every `syncSetup`. */
	setups: unknown[][];
}
type Win = { __sync: FakeSync; api: Record<string, (...args: never[]) => Promise<unknown>> };

function fakeSync(auto: boolean | null): void {
	const w = window as unknown as {
		__sync: FakeSync;
		__syncHarness: { commit(): void; done(): void };
		api: {
			onNotesChanged(cb: () => void): () => void;
			readNote(id: string): Promise<string>;
			writeNote(id: string, content: string, expect?: string): Promise<unknown>;
			setState(key: string, value: unknown): Promise<void>;
			syncStatus(): Promise<unknown>;
			syncSetup(...args: unknown[]): Promise<unknown>;
			syncNow(quiet?: boolean): Promise<unknown>;
		};
	};
	const { api } = w;
	if (auto !== null) void api.setState('settings', { autoSync: { '/notes': auto } });
	let remote = 'https://git.example/notes.git';
	const sync: FakeSync = {
		runs: [],
		incoming: [],
		hold: false,
		release: () => {},
		result: null,
		setups: []
	};
	w.__sync = sync;
	// Like the hosts: a saved note is noticed, which counts what changed since the last sync.
	let noticed = () => {};
	api.onNotesChanged = (cb) => {
		noticed = cb;
		return () => {};
	};
	const { writeNote } = api;
	api.writeNote = async (...args) => {
		const disk = await writeNote(...args);
		noticed();
		return disk;
	};
	api.syncStatus = async () => ({ remote, hasToken: false, unsent: false });
	api.syncSetup = async (...args) => {
		sync.setups.push(args);
		remote = String(args[0]);
		return { ok: true, result: { status: 'ok' } };
	};
	api.syncNow = async (quiet) => {
		sync.runs.push(!!quiet);
		if (sync.hold) await new Promise<void>((r) => (sync.release = r));
		if (sync.result) return sync.result;
		const incoming = sync.incoming.splice(0);
		for (const { id, from, to } of incoming)
			await api.writeNote(id, (await api.readNote(id)).replace(from, to));
		w.__syncHarness.commit();
		if (incoming.length) w.__syncHarness.done();
		return {
			ok: true,
			result: { status: 'ok', received: incoming.length > 0, sent: true }
		};
	};
}

const sync = <T>(page: Page, read: (s: FakeSync) => T) =>
	page.evaluate(`(${read.toString()})(window.__sync)`) as Promise<T>;
const runs = (page: Page) => sync(page, (s) => s.runs);
const file = (page: Page, id: string) =>
	page.evaluate(
		(note) => (window as unknown as Win).api.readNote(note as never),
		id
	) as Promise<string>;

/** A mouse window with notes that sync. `auto`: by themselves; null = never asked. */
async function desktop(browser: Browser, auto: boolean | null) {
	const ctx = await browser.newContext({
		viewport: { width: 1440, height: 900 },
		isMobile: false,
		hasTouch: false
	});
	const page = await ctx.newPage();
	await page.clock.install();
	await page.addInitScript(installFakeApi);
	await page.addInitScript(fakeSync, auto);
	await page.goto('/');
	await expect(page.locator('.body[data-layout="desktop"]')).toBeVisible();
	return { ctx, page };
}

/** Open Plan with the caret at its end. */
async function writeInPlan(page: Page) {
	await page.getByRole('button', { name: /^Work \d+$/ }).click();
	await page.locator('.list-wrap').getByText('Plan', { exact: true }).click();
	await page.locator('.ProseMirror p').last().click();
	await page.keyboard.press('End');
}

const button = (page: Page) => page.getByRole('button', { name: 'Sync', exact: true });
const dot = (page: Page) => page.locator('.titlebar .sync-dot');
const lines = (page: Page) => page.locator('.ProseMirror p').allTextContents();

test.skip(
	({ viewport }) => viewport?.width !== 390,
	'one project is enough: desktops are opened here'
);

test('edits leave by themselves, and one that comes in joins what is being typed', async ({
	browser
}) => {
	const { ctx, page } = await desktop(browser, true);
	// The first sync comes right after the start.
	await page.clock.fastForward(1_500);
	await expect.poll(() => runs(page)).toEqual([true]);

	await writeInPlan(page);
	await page.keyboard.type(' mine');
	await expect.poll(() => file(page, 'Work/plan.md')).toBe('# Plan\n\nfirst line mine');
	await expect(dot(page)).toBeVisible();

	// 20 seconds later it syncs. Typing goes on meanwhile, over a title that changes elsewhere.
	await sync(page, (s) => {
		s.hold = true;
		s.incoming = [{ id: 'Work/plan.md', from: '# Plan', to: '# Plan B' }];
	});
	await page.clock.fastForward(20_000);
	await expect.poll(() => runs(page)).toEqual([true, true]);
	await page.keyboard.type(' too');
	await sync(page, (s) => {
		s.hold = false;
		s.release();
	});
	await expect.poll(() => lines(page)).toEqual(['# Plan B', '', 'first line mine too']);
	// The caret stayed where it was, and Undo takes back what was typed here.
	await page.keyboard.type('!');
	await expect.poll(() => lines(page)).toEqual(['# Plan B', '', 'first line mine too!']);
	await expect.poll(() => file(page, 'Work/plan.md')).toBe('# Plan B\n\nfirst line mine too!');
	// Nothing covered the note or took the keyboard.
	await expect(page.locator('.sync-msg')).toHaveCount(0);
	await expect(page.getByRole('alertdialog')).toHaveCount(0);

	// What was typed during that sync goes with the next.
	await page.clock.runFor(25_000);
	await expect.poll(() => runs(page)).toEqual([true, true, true]);
	await expect(dot(page)).toHaveCount(0);
	await ctx.close();
});

test('a conflict found in the background waits on the Sync button', async ({ browser }) => {
	const { ctx, page } = await desktop(browser, true);
	await page.clock.fastForward(1_500);
	await expect.poll(() => runs(page)).toEqual([true]);
	await expect(dot(page)).toHaveCount(0);

	await sync(page, (s) => {
		s.result = { ok: true, result: { status: 'blocked', paths: ['Work/plan.md'] } };
	});
	await writeInPlan(page);
	await page.keyboard.type(' mine');
	await expect(dot(page)).toBeVisible();
	await page.clock.fastForward(20_000);
	await expect.poll(() => runs(page)).toEqual([true, true]);
	await expect(dot(page)).toBeVisible();
	await expect(button(page)).toHaveAttribute('title', /changed here and on another device/);
	await expect(page.locator('.sync-msg')).toHaveCount(0);

	// Sync opens it: that one isn't quiet.
	await sync(page, (s) => (s.result = null));
	await button(page).click();
	await expect(page.getByText('Synced', { exact: true })).toBeVisible();
	expect(await runs(page)).toEqual([true, true, false]);
	await expect(dot(page)).toHaveCount(0);
	await expect(button(page)).toHaveAttribute('title', 'Sync: get changes and send yours');
	await ctx.close();
});

test('a folder with its own git is asked once before it syncs by itself', async ({ browser }) => {
	const { ctx, page } = await desktop(browser, null);
	await page.clock.fastForward(10_000);
	expect(await runs(page)).toEqual([]);

	await button(page).click();
	const ask = page.getByRole('alertdialog', { name: 'Sync these notes automatically?' });
	await ask.getByRole('button', { name: 'Not now' }).click();
	await button(page).click();
	await expect(page.getByText('Synced', { exact: true })).toBeVisible();
	await expect(ask).toHaveCount(0);
	expect(await runs(page)).toEqual([false, false]);

	// Settings → Sync turns it on later: the first one follows.
	await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
	const settings = page.locator('.view-overlay .settings');
	await settings
		.getByRole('navigation')
		.getByRole('button', { name: /Advanced/ })
		.click();
	await settings.getByRole('tab', { name: 'Git sync', exact: true }).click();
	const auto = settings.getByRole('switch', { name: 'Sync automatically' });
	await expect(auto).toHaveAttribute('aria-checked', 'false');
	await auto.click();
	await page.clock.fastForward(1_500);
	await expect.poll(() => runs(page)).toEqual([false, false, true]);
	await expect(settings.getByText(/^Up to date, last synced at/)).toBeVisible();

	// And moves the notes to another address, keeping them in sync.
	await settings.getByRole('button', { name: 'Change…' }).first().click();
	await settings.getByLabel('HTTPS clone URL').fill('https://other.example/notes.git');
	await settings.getByLabel(/access token/i).fill('t0ken');
	await settings.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(settings.getByText('https://other.example/notes.git')).toBeVisible();
	expect(await sync(page, (s) => s.setups)).toEqual([
		['https://other.example/notes.git', 't0ken', true]
	]);
	await ctx.close();
});

test('a note deleted elsewhere closes, unless it is being written', async ({ browser }) => {
	const { ctx, page } = await desktop(browser, true);
	const removeElsewhere = () =>
		page.evaluate(async () => {
			const w = window as unknown as Win & { __syncHarness: { done(): void } };
			await w.api.deleteNote('Work/plan.md' as never);
			w.__syncHarness.done();
		});
	await writeInPlan(page);
	await page.keyboard.type(' mine');
	await removeElsewhere();
	await expect.poll(() => file(page, 'Work/plan.md')).toBe('# Plan\n\nfirst line mine');
	await expect(page.locator('.ProseMirror')).toContainText('first line mine');

	await removeElsewhere();
	await expect(page.locator('.ProseMirror')).toHaveCount(0);
	expect(await file(page, 'Work/plan.md')).toBeUndefined();
	await ctx.close();
});

test('phone: the menu says what isn’t sent yet', async ({ page }) => {
	await page.clock.install();
	await page.addInitScript(installFakeApi);
	await page.addInitScript(fakeSync, false);
	await page.goto('/');
	await page.getByRole('button', { name: /^Work \d+$/ }).tap();
	await page.locator('.list-wrap').getByText('Plan', { exact: true }).tap();
	await page.getByRole('button', { name: 'Edit note' }).tap();
	await page.locator('.ProseMirror p').last().tap();
	await page.keyboard.type('x');
	await page.clock.fastForward(6_000);
	await page.getByRole('button', { name: 'Back' }).tap();
	await expect(dot(page)).toBeVisible();
	await page.getByRole('button', { name: 'More', exact: true }).tap();
	await page.getByRole('menuitem', { name: 'Sync Not sent yet' }).tap();
	await expect.poll(() => runs(page)).toEqual([false]);
	await expect(dot(page)).toHaveCount(0);
});
