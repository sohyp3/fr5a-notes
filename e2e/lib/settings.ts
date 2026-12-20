import { expect, type Page } from '@playwright/test';

/** Settings' pages; every other section is in the list on Advanced. */
const PAGES = ['General', 'Sync', 'AI', 'Extensions', 'Account', 'Advanced'];

/** With Settings open: go to a page, or to a section on Advanced, by the name it shows. */
export async function openSection(page: Page, name: string): Promise<void> {
	const settings = page.locator('.view-overlay .settings');
	const starts = new RegExp(`^${name}`);
	const top = PAGES.includes(name) ? starts : name === 'Appearance' ? /^General/ : /^Advanced/;
	await page
		.getByRole('navigation', { name: 'Settings sections' })
		.getByRole('button', { name: top })
		.click();
	if (top.source !== '^Advanced' || name === 'Advanced') return;
	await settings.locator('.pane-body').getByRole('button', { name: starts }).click();
}

/** Leave Settings from wherever it is (its Back has a test of its own). */
export async function closeSettings(page: Page): Promise<void> {
	await page.keyboard.press('Control+,');
	await expect(page.locator('.view-overlay')).toHaveCount(0);
}
