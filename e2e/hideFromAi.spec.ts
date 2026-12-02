import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { installFakeApi } from './fakeApi';

/**
 * Hiding a note or folder from AI encrypts it: without a key it asks to set
 * encryption up; with one the file's body becomes an armored message. Notes
 * hidden before that (still plain) are encrypted from Settings → Encryption.
 */

const PGP = '-----BEGIN PGP MESSAGE-----';
const sidebar = (page: Page) => page.locator('.sidebar-wrap');
const list = (page: Page) => page.locator('.list-wrap');

type FakeApi = { readNote(id: string): Promise<string> };
const readFake = (page: Page, id: string) =>
	page.evaluate((id) => (window as unknown as { api: FakeApi }).api.readNote(id), id);

/** A mouse window; `seed` notes are written before the app boots. */
async function desktopPage(browser: Browser, seed: Record<string, string> = {}) {
	const ctx = await browser.newContext({
		viewport: { width: 1280, height: 800 },
		isMobile: false,
		hasTouch: false
	});
	const page = await ctx.newPage();
	await page.addInitScript(installFakeApi);
	await page.addInitScript((notes) => {
		const api = (window as unknown as { api: { writeNote(id: string, text: string): void } }).api;
		for (const [id, text] of Object.entries(notes)) api.writeNote(id, text);
	}, seed);
	await page.goto('/');
	await expect(page.locator('.body')).toHaveAttribute('data-layout', 'desktop');
	return { ctx, page };
}

async function openEncryptionSettings(page: Page) {
	await sidebar(page).getByRole('button', { name: 'Settings', exact: true }).click();
	const nav = page.getByRole('navigation', { name: 'Settings sections' });
	await nav.getByRole('button', { name: /Advanced/ }).click();
	await page.getByRole('tab', { name: 'Encryption', exact: true }).click();
}

/** Settings → Encryption: switch it on and create a key (stays in Settings). */
async function createKey(page: Page) {
	await openEncryptionSettings(page);
	await page.getByRole('switch', { name: 'Encrypt notes' }).click();
	await page.getByLabel('Passphrase', { exact: true }).fill('correct horse');
	await page.getByLabel('Repeat passphrase').fill('correct horse');
	await page.getByRole('button', { name: 'Create key' }).click();
	await expect(page.getByText('Unlocked', { exact: true })).toBeVisible();
}

/** Hold a finger on `target` until its menu opens. */
async function longPress(page: Page, target: Locator) {
	const box = (await target.boundingBox())!;
	const cdp = await page.context().newCDPSession(page);
	const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
	await page.waitForTimeout(750);
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await expect(page.getByRole('menu')).toBeVisible();
}

// The desktop tests open their own mouse window: run them (and the phone
// test) once, on the phone project.
test.beforeEach(() => {
	test.skip(test.info().project.name !== 'phone 390x844', 'phone project only');
});

test('phone: without a key, hiding from AI offers to set up encryption', async ({ page }) => {
	await page.addInitScript(installFakeApi);
	await page.goto('/');
	await expect(page.locator('.body')).toHaveAttribute('data-layout', 'phone');
	await sidebar(page)
		.getByRole('button', { name: /^All Notes/ })
		.tap();
	await expect.poll(() => list(page).evaluate((el) => el.getBoundingClientRect().x)).toBe(0);
	await longPress(page, list(page).getByRole('button', { name: /Hello/ }));
	await page.getByRole('menuitem', { name: 'Hide from AI (encrypts)' }).tap();

	const dialog = page.getByRole('alertdialog');
	await expect(dialog).toContainText('Encryption needed');
	await dialog.getByRole('button', { name: 'Set up encryption' }).tap();
	await expect(page.getByRole('switch', { name: 'Encrypt notes' })).toBeVisible();
	// Nothing was written.
	expect(await readFake(page, 'hello.md')).toBe('# Hello\n\nworld');
});

test('desktop: without a key the folder menu asks too; with one a note is encrypted', async ({
	browser
}) => {
	const { ctx, page } = await desktopPage(browser);
	await sidebar(page)
		.getByRole('button', { name: /^Work \d+$/ })
		.click({ button: 'right' });
	await page.getByRole('menuitem', { name: 'Hide from AI (encrypts)' }).click();
	await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
	expect(await readFake(page, 'Work/plan.md')).toBe('# Plan\n\nfirst line');

	await createKey(page);
	await page.getByRole('button', { name: 'Close settings' }).click();
	await sidebar(page)
		.getByRole('button', { name: /^All Notes/ })
		.click();
	await list(page).getByRole('button', { name: /Hello/ }).click({ button: 'right' });
	await page.getByRole('menuitem', { name: 'Hide from AI (encrypts)' }).click();
	await expect.poll(() => readFake(page, 'hello.md')).toContain(PGP);
	const text = await readFake(page, 'hello.md');
	expect(text.startsWith(`<!-- ai: local -->\n${PGP}`)).toBe(true);
	expect(text).not.toContain('world');
	const card = list(page).getByRole('button', { name: /Hello/ });
	await expect(card.getByRole('img', { name: 'Hidden from cloud AI' })).toBeVisible();
	await expect(card.getByRole('img', { name: 'Encrypted' })).toBeVisible();

	// Letting the AI read it again keeps it encrypted.
	await card.click({ button: 'right' });
	await page.getByRole('menuitem', { name: 'Let AI read (stays encrypted)' }).click();
	await expect.poll(() => readFake(page, 'hello.md')).toMatch(new RegExp(`^${PGP}`));
	await ctx.close();
});

test('desktop: hiding a folder from AI encrypts its notes', async ({ browser }) => {
	const { ctx, page } = await desktopPage(browser, { 'Work/second.md': '# Second\n\nmore' });
	await createKey(page);
	await page.getByRole('button', { name: 'Close settings' }).click();
	await sidebar(page)
		.getByRole('button', { name: /^Work \d+$/ })
		.click({ button: 'right' });
	await page.getByRole('menuitem', { name: 'Hide from AI (encrypts)' }).click();
	for (const id of ['Work/plan.md', 'Work/second.md'])
		await expect.poll(() => readFake(page, id)).toMatch(new RegExp(`^<!-- ai: local -->\\n${PGP}`));
	expect(await readFake(page, 'hello.md')).toBe('# Hello\n\nworld');
	await ctx.close();
});

test('desktop: notes hidden before are encrypted only on "Encrypt them"', async ({ browser }) => {
	const { ctx, page } = await desktopPage(browser, {
		'hello.md': '<!-- ai: local -->\n# Hello\n\nworld'
	});
	await createKey(page);
	const row = page.locator('.row', { hasText: 'Hidden from AI but not encrypted' });
	await expect(row).toContainText('1 note is hidden from AI but not encrypted');
	// Nothing happens until the button is pressed.
	expect(await readFake(page, 'hello.md')).toBe('<!-- ai: local -->\n# Hello\n\nworld');

	await row.getByRole('button', { name: 'Encrypt them' }).click();
	await expect
		.poll(() => readFake(page, 'hello.md'))
		.toMatch(new RegExp(`^<!-- ai: local -->\\n${PGP}`));
	await expect(row).toHaveCount(0);
	await ctx.close();
});
