import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { GIT_PORT, REPO, TOKEN, commitToRemote, lastCommit, remoteFile } from './gitServer';

/**
 * The web build end to end, on the real Capacitor web host: notes live in the
 * browser (IndexedDB) and git sync talks to `gitServer.ts` over fetch. Each
 * test gets a fresh context, so a fresh browser profile; the remote is shared
 * (one worker), so assertions look at what this test changed.
 */

const root = () => process.env.FR5A_E2E_GIT_ROOT!;
const REMOTE_URL = `http://127.0.0.1:${GIT_PORT}/${REPO}`;

const isPhone = (page: Page) => page.locator('.body[data-layout="phone"]').count().then(Boolean);
const list = (page: Page) => page.locator('.list-wrap');
const pm = (page: Page) => page.locator('.ProseMirror');

async function boot(page: Page) {
	await page.goto('/');
	await expect(page.locator('.body[data-layout]')).toBeVisible();
}

/** A title-bar sync action; phones keep them in the More menu. */
async function syncAction(page: Page, name: 'Pull' | 'Push') {
	if (await isPhone(page)) {
		await page.getByRole('button', { name: 'More', exact: true }).click();
		await page.getByRole('menuitem', { name, exact: true }).click();
	} else await page.getByRole('button', { name, exact: true }).click();
	await expect(page.locator('.sync-msg', { hasText: /ing…/ })).toHaveCount(0, { timeout: 20_000 });
}

/** The note list: phones start on the folders pane, so walk into All Notes. */
async function toList(page: Page) {
	if (await isPhone(page))
		await page
			.locator('.sidebar-wrap')
			.getByRole('button', { name: /^All Notes/ })
			.click();
	await expect(list(page).getByRole('button', { name: 'New note' })).toBeVisible();
}

async function openNote(page: Page, title: string) {
	await list(page).getByText(title, { exact: true }).click();
	await expect(pm(page)).toBeVisible();
	if ((await pm(page).getAttribute('contenteditable')) !== 'true') {
		await page.getByRole('button', { name: 'Edit note' }).click();
		await expect(pm(page)).toHaveAttribute('contenteditable', 'true');
	}
}

async function connect(page: Page) {
	await page
		.locator('.sidebar-wrap')
		.getByRole('button', { name: 'Settings', exact: true })
		.click();
	const nav = page.getByRole('navigation', { name: 'Settings sections' });
	await nav.getByRole('button', { name: /Advanced/ }).click();
	await page.getByRole('tab', { name: 'Git sync', exact: true }).click();
	await page.getByLabel('HTTPS clone URL').fill(REMOTE_URL);
	await page.getByLabel(/access token/i).fill(TOKEN);
	await page.getByRole('button', { name: 'Connect' }).click();
	await expect(page.getByText('Connected and up to date.')).toBeVisible({ timeout: 20_000 });
	await page.getByRole('button', { name: 'Close settings' }).click();
	await toList(page);
	await expect(list(page).getByText('Welcome', { exact: true })).toBeVisible();
}

test('notes persist in the browser across reloads', async ({ page }) => {
	await boot(page);
	await toList(page);
	await list(page).getByRole('button', { name: 'New note' }).click();
	await expect(pm(page)).toHaveAttribute('contenteditable', 'true');
	await page.keyboard.type('Hello web');
	// Saved: the draft became a file (phones show the editor over the list).
	await expect(list(page).getByText('Hello web', { exact: true })).toHaveCount(1);
	await page.reload();
	await expect(page.locator('.body[data-layout]')).toBeVisible();
	await toList(page);
	await expect(list(page).getByText('Hello web', { exact: true })).toBeVisible();
});

test('git sync: connect, push, pull against a real remote', async ({ page }, info) => {
	const mark = `edited on ${info.project.name}`;
	await boot(page);
	await connect(page);

	// Push: an edit leaves the browser as a new commit on the remote.
	const before = lastCommit(root());
	await openNote(page, 'Welcome');
	await pm(page).locator('p').last().click();
	await page.keyboard.press('End');
	await page.keyboard.type(` ${mark}`);
	await syncAction(page, 'Push');
	await expect.poll(() => lastCommit(root())).not.toBe(before);
	expect(remoteFile(root(), 'welcome.md')).toContain(mark);

	// Pull: a commit made elsewhere shows up after a sync.
	const pulled = `pulled on ${info.project.name}`;
	commitToRemote(root(), 'From elsewhere', (dir) =>
		fs.appendFileSync(path.join(dir, 'welcome.md'), `\n${pulled}\n`)
	);
	await syncAction(page, 'Pull');
	await expect(pm(page)).toContainText(pulled);
});
