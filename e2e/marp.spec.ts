import { expect, test, type Page } from '@playwright/test';
import { installFakeApi } from './fakeApi';

type FakeApi = { readNote(id: string): Promise<string> };

/** Hello is a two-slide Marp deck; Plan stays a plain note. */
async function installMarpApi(page: Page): Promise<void> {
	await page.addInitScript(installFakeApi);
	await page.addInitScript(() => {
		const api = (window as unknown as { api: FakeApi }).api;
		const read = api.readNote.bind(api);
		api.readNote = async (id: string) =>
			id === 'hello.md' ? '---\nmarp: true\n---\n# One\n\n---\n\n# Two' : read(id);
	});
	await page.goto('/');
}

test('desktop: a Marp note shows Slides, one slide at a time; a plain note has no tab', async ({
	browser
}, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'one desktop run is enough');
	const ctx = await browser.newContext({
		viewport: { width: 1440, height: 900 },
		isMobile: false,
		hasTouch: false
	});
	const page = await ctx.newPage();
	await installMarpApi(page);
	await expect(page.locator('.body[data-layout="desktop"]')).toBeVisible();
	await page.getByRole('button', { name: /^All Notes/ }).click();

	await page.getByText('Plan', { exact: true }).first().click();
	await expect(page.locator('.ProseMirror')).toContainText('first line');
	await expect(page.getByRole('navigation', { name: 'Note views' })).toHaveCount(0);

	await page.getByText('Hello', { exact: true }).first().click();
	const slidesTab = page.getByRole('button', { name: 'Slides', exact: true });
	await expect(slidesTab).toBeVisible();
	await slidesTab.click();

	const deck = page.getByRole('region', { name: 'Slides' });
	await expect(deck.locator('.count')).toHaveText('1 / 2');
	const svgs = deck.locator('.stage svg[data-marpit-svg]');
	await expect(svgs).toHaveCount(2);
	await expect(svgs.nth(0)).toBeVisible();
	await expect(svgs.nth(1)).toBeHidden();
	await expect(svgs.nth(0)).toContainText('One');

	await deck.getByRole('button', { name: 'Next slide' }).click();
	await expect(deck.locator('.count')).toHaveText('2 / 2');
	await expect(svgs.nth(1)).toBeVisible();
	await expect(svgs.nth(1)).toContainText('Two');
	await expect(deck.getByRole('button', { name: 'Next slide' })).toBeDisabled();

	// ← steps back while the deck has focus.
	await page.keyboard.press('ArrowLeft');
	await expect(deck.locator('.count')).toHaveText('1 / 2');

	// Back to Note: the editor is still there.
	await page.getByRole('button', { name: 'Note', exact: true }).click();
	await expect(page.locator('.ProseMirror')).toContainText('# Two');
	await ctx.close();
});
