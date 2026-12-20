import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { PlatformApi } from '../src/renderer/src/lib/platform/types';
import { GIT_PORT, REPO, TOKEN, commitToRemote, lastCommit, remoteFile } from './gitServer';

/**
 * Spaces on the real web host: separate notes, state and secrets in one browser.
 * Nothing in the app switches spaces, so the specs call the platform, which this
 * build exposes as `window.__fr5aPlatform`.
 */

type TestWindow = { __fr5aPlatform: PlatformApi };

const root = () => process.env.FR5A_E2E_GIT_ROOT!;
const REMOTE_URL = `http://127.0.0.1:${GIT_PORT}/${REPO}`;

const isPhone = (page: Page) => page.locator('.body[data-layout="phone"]').count().then(Boolean);
const list = (page: Page) => page.locator('.list-wrap');
const pm = (page: Page) => page.locator('.ProseMirror');
const booted = (page: Page) => expect(page.locator('.body[data-layout]')).toBeVisible();

async function boot(page: Page) {
	await page.goto('/');
	await booted(page);
}

async function toList(page: Page) {
	if (await isPhone(page))
		await page
			.locator('.sidebar-wrap')
			.getByRole('button', { name: /^All Notes/ })
			.click();
	await expect(list(page).getByRole('button', { name: 'New note' })).toBeVisible();
}

async function newNote(page: Page, title: string) {
	await toList(page);
	await list(page).getByRole('button', { name: 'New note' }).click();
	await expect(pm(page)).toHaveAttribute('contenteditable', 'true');
	await page.keyboard.type(title);
	await expect(list(page).getByText(title, { exact: true })).toHaveCount(1);
}

/** Switch spaces and wait for the app to come back. */
async function openSpace(page: Page, id: string | null, adopt = false) {
	const loaded = page.waitForEvent('load');
	await page.evaluate(
		([id, adopt]) => {
			const { __fr5aPlatform } = window as unknown as TestWindow;
			void __fr5aPlatform.openSpace!(id, { adopt });
		},
		[id, adopt] as const
	);
	await loaded;
	await booted(page);
	expect(await currentSpace(page)).toBe(id);
}

const currentSpace = (page: Page) =>
	page.evaluate(() => (window as unknown as TestWindow).__fr5aPlatform.currentSpace!());

const noteTimes = (page: Page) =>
	page.evaluate(async () =>
		(await (window as unknown as TestWindow).__fr5aPlatform.listNotes()).map((n) => [n.id, n.mtime])
	);

test('a note of one space leaves no trace in another', async ({ page }) => {
	await boot(page);
	await openSpace(page, 'a');
	await page.evaluate(() =>
		(window as unknown as TestWindow).__fr5aPlatform.setState('settings', { tabs: true })
	);
	await page.reload();
	await booted(page);
	await newNote(page, 'Secret plan');
	await expect(page.locator('.editor-wrap')).toContainText('Secret plan');

	await openSpace(page, 'b');
	expect(await page.title()).not.toContain('Secret plan');
	await expect(page.locator('body')).not.toContainText('Secret plan');
	await toList(page);
	await expect(page.locator('body')).not.toContainText('Secret plan');
	await expect(list(page).getByText('Secret plan')).toHaveCount(0);
	await page
		.getByPlaceholder(/search/i)
		.first()
		.fill('Secret');
	await expect(list(page).getByText('Secret plan')).toHaveCount(0);
	// Nor in what the app keeps for the space: last note, tabs, settings.
	const state = await page.evaluate(async () => {
		const { __fr5aPlatform: p } = window as unknown as TestWindow;
		return [
			await p.getState('lastOpenFile'),
			await p.getState('tabs'),
			await p.getState('settings')
		];
	});
	expect(JSON.stringify(state)).not.toContain('Secret');
	expect((state[2] as { tabs?: boolean } | null)?.tabs ?? false).toBe(false);

	await openSpace(page, 'a');
	await toList(page);
	await expect(list(page).getByText('Secret plan', { exact: true })).toBeVisible();
});

test('settings do not carry over from the default space', async ({ page }) => {
	await boot(page);
	// The copy older versions kept in localStorage, which every space shares.
	await page.evaluate(() => {
		localStorage.setItem('fr5a-settings', JSON.stringify({ hiddenFolders: ['Secret folder'] }));
	});
	await page.reload();
	await booted(page);
	const settings = () =>
		page.evaluate(() =>
			(window as unknown as TestWindow).__fr5aPlatform.getState<{ hiddenFolders?: string[] }>(
				'settings'
			)
		);
	expect((await settings())?.hiddenFolders).toEqual(['Secret folder']);
	await openSpace(page, 'a');
	expect(await settings()).toBeNull();
	expect(await page.evaluate(() => localStorage.getItem('fr5a-settings'))).toBeNull();
});

test('adopt takes the notes and the git remote along, and still syncs', async ({ page }, info) => {
	const mark = `adopted on ${info.project.name}`;
	const file = `adopt-${info.project.name.replace(/\W+/g, '-')}.md`;
	commitToRemote(root(), 'A note to adopt', (dir) =>
		fs.writeFileSync(path.join(dir, file), '# Adopt me\n')
	);
	await boot(page);
	const setup = await page.evaluate(
		([url, token]) => (window as unknown as TestWindow).__fr5aPlatform.syncSetup!(url, token),
		[REMOTE_URL, TOKEN] as const
	);
	expect(setup).toMatchObject({ ok: true });
	const times = await noteTimes(page);
	expect(times.map(([id]) => id)).toContain(file);

	await openSpace(page, 'a', true);
	// The same notes, with their times (the list order).
	expect(await noteTimes(page)).toEqual(times);
	const before = lastCommit(root());
	const pushed = await page.evaluate(
		async ([file, text]) => {
			const { __fr5aPlatform: p } = window as unknown as TestWindow;
			await p.writeNote(file, text);
			return p.syncNow();
		},
		[file, `# Adopt me\n\n${mark}\n`] as const
	);
	expect(pushed).toMatchObject({ ok: true, result: { status: 'ok' } });
	expect(lastCommit(root())).not.toBe(before);
	expect(remoteFile(root(), file)).toContain(mark);

	await openSpace(page, null);
	const left = await page.evaluate(async () => {
		const { __fr5aPlatform: p } = window as unknown as TestWindow;
		return { notes: await p.listNotes(), sync: await p.syncStatus!() };
	});
	expect(left).toEqual({ notes: [], sync: { remote: null, hasToken: false, unsent: false } });
});

test('another tab follows into the adopted space with its unsaved edit', async ({
	page,
	context
}) => {
	await boot(page);
	await newNote(page, 'Shared');
	const other = await context.newPage();
	await boot(other);
	await toList(other);
	await list(other).getByText('Shared', { exact: true }).click();
	if ((await pm(other).getAttribute('contenteditable')) !== 'true')
		await other.getByRole('button', { name: 'Edit note' }).click();
	await pm(other).locator('p').last().click();
	await other.keyboard.press('End');

	const reloaded = other.waitForEvent('load');
	await other.keyboard.type(' late');
	await openSpace(page, 'a', true);
	await reloaded;
	await booted(other);
	expect(await currentSpace(other)).toBe('a');
	const text = await other.evaluate(() =>
		(window as unknown as TestWindow).__fr5aPlatform.readNote('Shared.md')
	);
	expect(text).toContain('Shared late');
});

test('a device secret survives a new tab; the others end with theirs', async ({
	page,
	context
}) => {
	await boot(page);
	await page.evaluate(async () => {
		const { __fr5aPlatform: p } = window as unknown as TestWindow;
		await p.setSecret('login', 'device', { device: true });
		await p.setSecret('openai', 'session');
	});
	await openSpace(page, 'a');
	const other = await context.newPage();
	await page.close();
	await boot(other);
	const read = await other.evaluate(async () => {
		const { __fr5aPlatform: p } = window as unknown as TestWindow;
		return [await p.getSecret('login', { device: true }), await p.getSecret('openai')];
	});
	expect(read).toEqual(['device', null]);
});
