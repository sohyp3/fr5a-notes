import { expect, type Page } from '@playwright/test';

/** Settings' pages, by the name they show. */
const PAGES = [
	'General',
	'Chat & AI',
	'Memory',
	'Notes',
	'Sync & privacy',
	'Extensions',
	'Account'
] as const;
type SettingsPage = (typeof PAGES)[number];
/** Which page a section is on. */
const ON: Record<string, SettingsPage> = {
	Look: 'General',
	Editor: 'Notes',
	Fonts: 'Notes',
	Toolbar: 'Notes',
	'Links & maps': 'Notes',
	'Folders & storage': 'Notes',
	Shortcuts: 'Notes',
	Encryption: 'Sync & privacy',
	'Other repositories': 'Sync & privacy'
};
/** Rows of their page: they open alone. */
const ROWS = [
	'Toolbar',
	'Links & maps',
	'Folders & storage',
	'Shortcuts',
	'Encryption',
	'Other repositories'
];

/** With Settings open: go to a page, or to a section on one, by the name it shows. */
export async function openSection(page: Page, name: string): Promise<void> {
	const top = PAGES.find((p) => p === name) ?? ON[name];
	if (!top) throw new Error(`No settings page has “${name}”.`);
	await page
		.getByRole('navigation', { name: 'Settings sections' })
		.getByRole('button', { name: new RegExp(`^${top}`) })
		.click();
	if (!ROWS.includes(name)) return;
	await page
		.locator('.view-overlay .settings .pane-body')
		.getByRole('button', { name: new RegExp(`^${name}`) })
		.click();
}

/** Leave Settings from wherever it is (its Back has a test of its own). */
export async function closeSettings(page: Page): Promise<void> {
	await page.keyboard.press('Control+,');
	await expect(page.locator('.view-overlay')).toHaveCount(0);
}
