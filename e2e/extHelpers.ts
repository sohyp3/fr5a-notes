import { expect, type Browser, type Page } from '@playwright/test';

export async function desktopPage(browser: Browser): Promise<Page> {
	const ctx = await browser.newContext({
		viewport: { width: 1440, height: 900 },
		isMobile: false,
		hasTouch: false
	});
	return ctx.newPage();
}

export const layoutOf = (page: Page) => page.locator('.body').getAttribute('data-layout');

export async function openExtensionsSettings(page: Page, kind: 'phone' | 'desktop'): Promise<void> {
	if (kind === 'phone') {
		await page.getByRole('button', { name: 'More' }).click();
		await page.getByRole('menuitem', { name: 'Settings' }).click();
	} else {
		await page.keyboard.press('Control+,');
	}
	const settings = page.locator('.view-overlay .settings');
	await expect(settings).toBeVisible();
	const nav = settings.getByRole('navigation', { name: 'Settings sections' });
	if (await nav.isVisible()) {
		await nav.getByRole('button', { name: /Extensions/ }).click();
	}
	await expect(settings.getByRole('button', { name: 'Install from file…' })).toBeVisible();
}

export async function installExtensionFile(
	page: Page,
	kind: 'phone' | 'desktop',
	filePath: string,
	name: string
): Promise<void> {
	await openExtensionsSettings(page, kind);
	const settings = page.locator('.view-overlay .settings');
	await settings.locator('input[type="file"]').setInputFiles(filePath);
	const dialog = page.getByRole('alertdialog');
	await expect(dialog).toBeVisible();
	await dialog.getByRole('button', { name: 'Install', exact: true }).click();
	await expect(dialog).toHaveCount(0);
	await expect(settings).toContainText(name);
	await settings.getByRole('button', { name: 'Close settings' }).click();
	await expect(settings).toHaveCount(0);
}
