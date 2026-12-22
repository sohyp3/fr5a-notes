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
/** Rows of their page, which open alone, by their section's id. */
const ROWS: Record<string, string> = {
	Toolbar: 'toolbar',
	'Links & maps': 'linkedNotes',
	'Folders & storage': 'files',
	Shortcuts: 'shortcuts',
	Encryption: 'encryption',
	'Other repositories': 'repos'
};

/** With Settings open: go to a page, or to a section on one, by the name it shows. */
export async function openSection(page: Page, name: string): Promise<void> {
	const top = PAGES.find((p) => p === name) ?? ON[name];
	if (!top) throw new Error(`No settings page has “${name}”.`);
	await page
		.getByRole('navigation', { name: 'Settings sections' })
		.getByRole('button', { name: new RegExp(`^${top}`) })
		.click();
	if (!ROWS[name]) return;
	const pane = page.locator('.view-overlay .settings .pane-body');
	const row = pane.getByRole('button', { name: new RegExp(`^${name}`) });
	const section = pane.locator(`[data-section="${ROWS[name]}"]`);
	await expect(row.or(section)).toBeVisible();
	// With nothing else on its page (a host that can't sync), it shows there.
	if (!(await section.isVisible())) await row.click();
	await expect(section).toBeVisible();
}

/** Leave Settings from wherever it is (its Back has a test of its own). */
export async function closeSettings(page: Page): Promise<void> {
	await page.keyboard.press('Control+,');
	await expect(page.locator('.view-overlay')).toHaveCount(0);
}
