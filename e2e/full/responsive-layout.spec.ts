import { expect, test, type Page } from '@playwright/test';
import { bootFake, collectErrors, editorPane, layoutOf, list, pm, sidebar } from '../lib/helpers';

const leftEdge = (page: Page, sel: string) =>
	page.locator(sel).evaluate((el) => el.getBoundingClientRect().right);

test('touch layout matches viewport with finger-sized targets', async ({ page }, info) => {
	const errors = collectErrors(page);
	await bootFake(page);

	const expected =
		info.project.name === 'responsive-phone'
			? 'phone'
			: info.project.name === 'responsive-tablet'
				? 'tablet'
				: 'desktop';
	expect(await layoutOf(page)).toBe(expected);
	await expect(page.locator('html')).toHaveAttribute('data-touch', '');

	if (expected === 'phone') {
		await expect(page.getByRole('button', { name: 'Sync', exact: true })).toHaveCount(0);
		await page.getByRole('button', { name: 'More', exact: true }).tap();
		await expect(page.locator('.sheet-root')).toBeVisible();
		const syncItem = page.getByRole('menuitem', { name: 'Sync', exact: true });
		await expect(syncItem).toBeVisible();
		expect((await syncItem.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	} else {
		const syncBtn = page.getByRole('button', { name: 'Sync', exact: true });
		await expect(syncBtn).toBeVisible();
		expect((await syncBtn.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	}
	errors.check();
});

test('phone: stacked panes slide smoothly and return cleanly', async ({ page }, info) => {
	// Skip BEFORE booting the browser page on non-phone projects.
	test.skip(info.project.name !== 'responsive-phone', 'phone-only transition check');
	const errors = collectErrors(page);
	await bootFake(page);

	await sidebar(page)
		.getByRole('button', { name: /^Work \d+$/ })
		.tap();
	await expect.poll(() => list(page).evaluate((el) => el.getBoundingClientRect().x)).toBe(0);
	await list(page).getByText('Plan', { exact: true }).tap();
	await expect
		.poll(() => page.locator('.editor-wrap').evaluate((el) => el.getBoundingClientRect().x))
		.toBe(0);
	await expect(pm(page)).toContainText('first line');

	await page.getByRole('button', { name: 'Back' }).tap();
	await expect(list(page)).toBeVisible();
	await page.getByRole('button', { name: 'Back' }).tap();
	await expect(sidebar(page)).toBeVisible();
	errors.check();
});

test('tablet portrait: drawer slides over list and closes on scrim tap', async ({ page }, info) => {
	test.skip(info.project.name !== 'responsive-tablet', 'tablet-only drawer check');
	const errors = collectErrors(page);
	await bootFake(page);

	const drawer = page.getByRole('button', { name: 'Open folders' });
	// Closed, it ends where the list starts: the screen's edge, or an extension's navigation bar.
	const bar = page.getByRole('navigation', { name: 'Main' });
	const closed = (await bar.count()) ? (await bar.boundingBox())!.width + 1 : 0;
	await expect.poll(() => leftEdge(page, '.sidebar-wrap')).toBeLessThanOrEqual(closed);

	await drawer.tap();
	await expect(drawer).toHaveAttribute('aria-expanded', 'true');
	await expect.poll(() => leftEdge(page, '.sidebar-wrap')).toBeGreaterThan(200);

	await page.getByRole('button', { name: 'Close folders' }).tap({ position: { x: 700, y: 400 } });
	await expect(drawer).toHaveAttribute('aria-expanded', 'false');
	await expect.poll(() => leftEdge(page, '.sidebar-wrap')).toBeLessThanOrEqual(closed);
	errors.check();
});

test('tablet landscape: three panes visible and formatting toolbar appears in edit mode', async ({
	page
}, info) => {
	test.skip(info.project.name !== 'responsive-wide-touch', 'wide-touch-only check');
	const errors = collectErrors(page);
	await bootFake(page);

	await expect(sidebar(page)).toBeVisible();
	await expect(list(page)).toBeVisible();
	await expect(editorPane(page)).toBeVisible();
	await sidebar(page)
		.getByRole('button', { name: /^Work \d+$/ })
		.tap();
	await list(page).getByText('Plan', { exact: true }).tap();

	const toolbar = page.getByRole('toolbar', { name: 'Formatting' });
	await expect(toolbar).toHaveCount(0);
	await page.getByRole('button', { name: 'Edit note' }).tap();
	await expect(toolbar).toBeVisible();
	errors.check();
});
