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

/** The title bar's Sync; phones keep it in the More menu. */
async function syncNow(page: Page) {
	if (await isPhone(page)) {
		await page.getByRole('button', { name: 'More', exact: true }).click();
		// It may say more: “Sync Not sent yet”.
		await page.getByRole('menuitem', { name: /^Sync/ }).click();
	} else await page.getByRole('button', { name: 'Sync', exact: true }).click();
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

	// An edit leaves the browser as a new commit on the remote.
	const before = lastCommit(root());
	await openNote(page, 'Welcome');
	await pm(page).locator('p').last().click();
	await page.keyboard.press('End');
	await page.keyboard.type(` ${mark}`);
	await syncNow(page);
	await expect.poll(() => lastCommit(root())).not.toBe(before);
	expect(remoteFile(root(), 'welcome.md')).toContain(mark);

	// With nothing to send, a commit made elsewhere shows up after a sync.
	const pulled = `pulled on ${info.project.name}`;
	commitToRemote(root(), 'From elsewhere', (dir) =>
		fs.appendFileSync(path.join(dir, 'welcome.md'), `\n${pulled}\n`)
	);
	await syncNow(page);
	await expect(pm(page)).toContainText(pulled);
});

test('notes sync by themselves, and a conflict waits for the Sync button', async ({
	page
}, info) => {
	const title = `Auto ${info.project.name.split(' ')[0]}`;
	const note = `${title.replace(' ', '_')}.md`;
	const remote = () => remoteFile(root(), note);
	const elsewhere = (from: string, to: string) =>
		commitToRemote(root(), 'From elsewhere', (dir) => {
			const file = path.join(dir, note);
			fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(from, to));
		});
	const waits = page.locator('.titlebar .sync-dot');
	/** Type, and let the next sync come: 20 seconds after the save, if none took it along yet. */
	const typeAndWait = async (text: string) => {
		await page.keyboard.type(text);
		await expect.poll(async () => (await waits.count()) > 0 || remote().includes(text)).toBe(true);
		await page.clock.fastForward(20_000);
	};

	commitToRemote(root(), 'A note', (dir) =>
		fs.writeFileSync(path.join(dir, note), `# ${title}\n\nalpha\n\nomega\n`)
	);
	await page.clock.install();
	await boot(page);
	await connect(page);
	await openNote(page, title);
	await pm(page).getByText('omega', { exact: true }).click();
	await page.keyboard.press('End');
	await typeAndWait(' here');
	await expect.poll(remote).toBe(`# ${title}\n\nalpha\n\nomega here\n`);
	await expect(waits).toHaveCount(0);

	// One that comes in joins the note, and the caret stays.
	elsewhere('alpha', 'alpha, elsewhere');
	await typeAndWait(' again');
	await expect(pm(page)).toContainText('alpha, elsewhere');
	await expect.poll(remote).toBe(`# ${title}\n\nalpha, elsewhere\n\nomega here again\n`);
	await expect(waits).toHaveCount(0);

	// The same line changed on both sides: nothing opens over the note.
	elsewhere('omega here again', 'omega there');
	await typeAndWait('!');
	const mine = page
		.getByRole('radiogroup', { name: `Resolution for ${note}` })
		.getByRole('radio', { name: 'Keep mine' });
	if (await isPhone(page)) {
		await page.getByRole('button', { name: 'More', exact: true }).click();
		await expect(page.getByRole('menuitem', { name: 'Sync Needs a look' })).toBeVisible();
		await page.keyboard.press('Escape');
	} else
		await expect(page.getByRole('button', { name: 'Sync', exact: true })).toHaveAttribute(
			'title',
			/changed here and on another device/
		);
	await expect(pm(page)).toContainText('omega here again!');
	await expect(mine).toHaveCount(0);
	await expect(waits).toBeVisible();

	// Sync asks which one to keep, and sends the answer.
	await syncNow(page);
	await mine.click();
	await page.getByRole('button', { name: 'Apply', exact: true }).click();
	await expect.poll(remote).toBe(`# ${title}\n\nalpha, elsewhere\n\nomega here again!\n`);
	await expect(waits).toHaveCount(0);
	await expect(mine).toHaveCount(0);
});
