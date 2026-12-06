import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { desktopPage, installExtensionFile, layoutOf } from './extHelpers';
import { installFakeApi } from './fakeApi';

const moneyPkgPath = resolve(import.meta.dirname, '../out/ext/money.fr5ax');

for (const kind of ['phone', 'desktop'] as const) {
	test(`${kind}: installing built money.fr5ax shows the Money view`, async ({
		page: phonePage,
		browser
	}, info) => {
		test.skip(info.project.name !== 'phone 390x844', 'one run per layout is enough');
		const page = kind === 'phone' ? phonePage : await desktopPage(browser);
		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		await page.addInitScript(installFakeApi);
		await page.goto('/');
		expect(await layoutOf(page)).toBe(kind);

		await installExtensionFile(page, kind, moneyPkgPath, 'Money');

		const views = page.getByRole('group', { name: 'Views' });
		await expect(views.getByRole('button', { name: 'Money' })).toBeVisible();

		await views.getByRole('button', { name: 'Money' }).click();
		const view = page.locator('.primary-view[data-view="ext.money.money"]');
		await expect(view).toBeVisible();
		await expect(view.getByRole('heading', { name: 'Money' })).toBeVisible();
		await expect(view).toContainText('Ready · 0 books');
		expect(pageErrors).toEqual([]);
	});
}
