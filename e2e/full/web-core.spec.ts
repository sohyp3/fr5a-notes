import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import {
	DEFAULT_GIT_PORT,
	DEFAULT_REPO,
	DEFAULT_TOKEN,
	commitToRemote,
	lastCommit,
	remoteFile
} from '../lib/gitRemote';
import { collectErrors, list, pm, sidebar } from '../lib/helpers';

const gitRoot = () => process.env.FR5A_E2E_GIT_ROOT!;
const gitPort = () => Number(process.env.FR5A_E2E_FULL_GIT_PORT ?? DEFAULT_GIT_PORT);
const remoteUrl = () => `http://127.0.0.1:${gitPort()}/${DEFAULT_REPO}`;

const isPhone = (page: Page) => page.locator('.body[data-layout="phone"]').count().then(Boolean);

/** The navigation bar an extension may add; such an app opens spaces by itself. */
const appNav = (page: Page) => page.getByRole('navigation', { name: 'Main' });

async function bootWeb(page: Page) {
	await page.goto('/');
	await expect(page.locator('.body[data-layout]')).toBeVisible();
}

async function toList(page: Page) {
	const ready = list(page).getByRole('button', { name: 'New note' });
	const all = sidebar(page).getByRole('button', { name: /^All Notes/ });
	// A tap while the app is still starting doesn't count.
	await expect(async () => {
		if ((await isPhone(page)) && !(await ready.isVisible())) await all.click({ timeout: 1_000 });
		await expect(ready).toBeVisible({ timeout: 2_000 });
	}).toPass({ timeout: 15_000 });
}

async function openNote(page: Page, title: string) {
	await list(page).getByText(title, { exact: true }).click();
	await expect(pm(page)).toBeVisible();
	if ((await pm(page).getAttribute('contenteditable')) !== 'true') {
		await page.getByRole('button', { name: 'Edit note' }).click();
		await expect(pm(page)).toHaveAttribute('contenteditable', 'true');
	}
}

async function syncNow(page: Page) {
	if (await isPhone(page)) {
		await page.getByRole('button', { name: 'More', exact: true }).click();
		await page.getByRole('menuitem', { name: /^Sync/ }).click();
	} else {
		const button = page.getByRole('button', { name: 'Sync', exact: true });
		const opensMenu = await button.getAttribute('aria-haspopup');
		await button.click();
		if (opensMenu) await page.getByRole('menuitem', { name: /^Sync/ }).click();
	}
	// Its end, not just the push: pressing it while one still shows does nothing.
	await expect(page.locator('.sync-msg', { hasText: /Synced|Up to date/ })).toBeVisible({
		timeout: 20_000
	});
}

async function connectGit(page: Page) {
	await page.getByRole('button', { name: 'Settings', exact: true }).click();
	await page
		.getByRole('navigation', { name: 'Settings sections' })
		.getByRole('button', { name: /^Sync/ })
		.click();
	await page.getByLabel('HTTPS clone URL').fill(remoteUrl());
	await page.getByLabel(/access token/i).fill(DEFAULT_TOKEN);
	await page.getByRole('button', { name: 'Connect' }).click();
	await expect(page.getByText('Connected and up to date.')).toBeVisible({ timeout: 20_000 });
	if (await isPhone(page)) {
		const back = page.locator('.titlebar').getByRole('button', { name: 'Back', exact: true });
		await back.click();
		await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();
		await back.click();
	} else {
		// In the overlay, or in the sidebar of an app with a navigation bar of its own.
		await page.getByRole('button', { name: 'Back', exact: true }).click();
	}
	await expect(page.locator('.view-overlay')).toHaveCount(0);
	await toList(page);
	await expect(list(page).getByText('Welcome', { exact: true })).toBeVisible();
}

test('real web build persists notes in IndexedDB across reload', async ({ page }) => {
	const errors = collectErrors(page);
	await bootWeb(page);
	await toList(page);
	await list(page).getByRole('button', { name: 'New note' }).click();
	await expect(pm(page)).toHaveAttribute('contenteditable', 'true');
	await page.keyboard.type('Persisted web note');
	await expect(list(page).getByText('Persisted web note', { exact: true })).toHaveCount(1);

	await page.reload();
	await expect(page.locator('.body[data-layout]')).toBeVisible();
	await toList(page);
	await expect(list(page).getByText('Persisted web note', { exact: true })).toBeVisible();
	errors.check();
});

test('real web build git sync connects, pushes local edit, and pulls remote commit', async ({
	page
}, info) => {
	const errors = collectErrors(page, [/401/]);
	const mark = `push-${info.project.name}`;
	await bootWeb(page);
	await connectGit(page);

	const before = lastCommit(gitRoot());
	await openNote(page, 'Welcome');
	await pm(page).locator('p').last().click();
	await page.keyboard.press('End');
	await page.keyboard.type(` ${mark}`);
	await syncNow(page);
	await expect.poll(() => lastCommit(gitRoot())).not.toBe(before);
	expect(remoteFile(gitRoot(), 'welcome.md')).toContain(mark);

	const pulled = `pull-${info.project.name}`;
	commitToRemote(gitRoot(), 'Remote edit', (dir) =>
		fs.appendFileSync(path.join(dir, 'welcome.md'), `\n${pulled}\n`)
	);
	await syncNow(page);
	await expect(pm(page)).toContainText(pulled);
	errors.check();
});

test('real web build spaces isolate IndexedDB notes across reloads', async ({ page }) => {
	const errors = collectErrors(page);
	await bootWeb(page);
	test.skip((await appNav(page).count()) > 0, 'accounts open the spaces there');
	await toList(page);
	await list(page).getByRole('button', { name: 'New note' }).click();
	await page.keyboard.type('Default space note');
	await expect(list(page).getByText('Default space note', { exact: true })).toHaveCount(1);

	type Host = { openSpace(id: string | null): Promise<void> };
	const openSpace = (id: string | null) =>
		page.evaluate(
			(next) =>
				void (window as unknown as { __fr5aPlatform: Host }).__fr5aPlatform
					.openSpace(next)
					.catch(() => {}),
			id
		);

	await Promise.all([page.waitForEvent('load'), openSpace('alt1')]);
	await expect(page.locator('.body[data-layout]')).toBeVisible();
	await toList(page);
	await expect(list(page).getByText('Default space note', { exact: true })).toHaveCount(0);

	await Promise.all([page.waitForEvent('load'), openSpace(null)]);
	await expect(page.locator('.body[data-layout]')).toBeVisible();
	await toList(page);
	await expect(list(page).getByText('Default space note', { exact: true })).toBeVisible();
	errors.check();
});

test('the web app opens without a connection, with its notes, and still saves', async ({
	page,
	context
}) => {
	await bootWeb(page);
	await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
	const manifest = await page.evaluate(async () => {
		const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!;
		return (await (await fetch(link.href)).json()) as { display: string; icons: { src: string }[] };
	});
	expect(manifest.display).toBe('standalone');
	for (const { src } of manifest.icons) expect((await page.request.get(src)).ok()).toBe(true);
	await toList(page);
	await list(page).getByRole('button', { name: 'New note' }).click();
	await expect(pm(page)).toHaveAttribute('contenteditable', 'true');
	await page.keyboard.type('Written online');
	await expect(list(page).getByText('Written online', { exact: true })).toHaveCount(1);

	await context.setOffline(true);
	// Really no connection: a file nobody kept can't be had.
	expect(
		await page.evaluate(() =>
			fetch('./version.json').then(
				() => 'got',
				() => 'gone'
			)
		)
	).toBe('gone');
	// A new tab is the app opened again.
	await page.close();
	const again = await context.newPage();
	const errors = collectErrors(again, [/ERR_INTERNET_DISCONNECTED|Failed to fetch/]);
	await bootWeb(again);
	await toList(again);
	await openNote(again, 'Written online');
	await pm(again).click();
	await again.keyboard.press('Control+End');
	await again.keyboard.press('Enter');
	await again.keyboard.type('and offline too');
	await expect(pm(again).locator('p')).toHaveText(['# Written online', 'and offline too']);
	// The save waits half a second.
	await again.waitForTimeout(1_500);
	await again.reload();
	await toList(again);
	await openNote(again, 'Written online');
	await expect(pm(again)).toContainText('and offline');
	errors.check();
	await context.setOffline(false);
});
