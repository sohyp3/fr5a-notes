import { expect, test } from '@playwright/test';
import { bootFake, collectErrors, editorPane, layoutOf, list, pm, sidebar } from '../lib/helpers';

test.describe('@mobile phone layout smoke', () => {
	test.use({
		viewport: { width: 390, height: 844 },
		isMobile: true,
		hasTouch: true,
		deviceScaleFactor: 2
	});

	test('@mobile phone stacked navigation folder -> note -> back -> back', async ({ page }) => {
		const errors = collectErrors(page);
		await bootFake(page);
		expect(await layoutOf(page)).toBe('phone');

		await expect(sidebar(page)).toBeVisible();
		await expect(list(page)).toBeHidden();

		await sidebar(page)
			.getByRole('button', { name: /^Work \d+$/ })
			.tap();
		await expect(list(page)).toBeVisible();

		await list(page).getByText('Plan', { exact: true }).tap();
		await expect(editorPane(page)).toBeVisible();
		await expect(pm(page)).toContainText('first line');
		await expect(pm(page)).toHaveAttribute('contenteditable', 'false');

		await page.getByRole('button', { name: 'Back' }).tap();
		await expect(list(page)).toBeVisible();
		await page.getByRole('button', { name: 'Back' }).tap();
		await expect(sidebar(page)).toBeVisible();

		errors.check();
	});
});

test.describe('@mobile tablet portrait drawer smoke', () => {
	test.use({
		viewport: { width: 800, height: 1280 },
		isMobile: true,
		hasTouch: true,
		deviceScaleFactor: 2
	});

	test('@mobile tablet opens folders drawer and filters notes', async ({ page }) => {
		const errors = collectErrors(page);
		await bootFake(page);
		expect(await layoutOf(page)).toBe('tablet');

		const drawer = page.getByRole('button', { name: 'Open folders' });
		await expect(drawer).toHaveAttribute('aria-expanded', 'false');
		await drawer.tap();
		await expect(drawer).toHaveAttribute('aria-expanded', 'true');

		await sidebar(page)
			.getByRole('button', { name: /^Work \d+$/ })
			.tap();
		await expect(drawer).toHaveAttribute('aria-expanded', 'false');
		await expect(list(page).getByText('Plan', { exact: true })).toBeVisible();
		await expect(list(page).getByText('Hello', { exact: true })).toHaveCount(0);

		errors.check();
	});
});

test('@settings a very narrow window shows the list of pages, then one page', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 800 });
	await bootFake(page);
	await page.keyboard.press('Control+,');
	const pages = page.getByRole('navigation', { name: 'Settings sections' });
	await pages.getByRole('button', { name: /^Sync & privacy/ }).click();
	await expect(pages).toBeHidden();
	const title = page.locator('.settings h1');
	expect((await title.boundingBox())!.height).toBeLessThan(40);
	await page.getByRole('button', { name: 'All settings' }).click();
	await expect(pages).toBeVisible();
	// With room again, both show.
	await page.setViewportSize({ width: 1200, height: 800 });
	await expect(title).toBeVisible();
	await expect(pages).toBeVisible();
});
