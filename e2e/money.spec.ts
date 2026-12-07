import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { desktopPage, installExtensionFile, layoutOf } from './extHelpers';
import { installFakeApi } from './fakeApi';

const moneyPkgPath = resolve(import.meta.dirname, '../out/ext/money.fr5ax');

for (const kind of ['phone', 'desktop'] as const) {
	test(`${kind}: installing built money.fr5ax creates a book hidden from the sidebar`, async ({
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

		// Empty state shows the "Create your first book" form prefilled with "Personal" and USD.
		await expect(view.getByRole('heading', { name: 'Create your first book' })).toBeVisible();
		await expect(view.getByLabel('Book name')).toHaveValue('Personal');
		await expect(view.getByLabel('Currency')).toHaveValue('USD');
		await expect(view).toContainText('Hiding from AI also encrypts the book.');

		// Creating the book opens it with the default accounts.
		await view.getByRole('button', { name: 'Create book' }).click();
		await expect(view.getByRole('heading', { name: 'Personal' })).toBeVisible();
		await expect(view).toContainText('Cash');
		await expect(view).toContainText('Bank');
		await expect(view).toContainText('Credit card');

		// Creating a second book shows the book switcher and lets the user switch between books.
		await view.getByRole('button', { name: 'New book' }).click();
		await view.getByLabel('Book name').fill('Business');
		await view.getByLabel('Currency').selectOption('EUR');
		await view.getByRole('button', { name: 'Create book' }).click();
		const switcher = view.getByRole('combobox', { name: 'Book' });
		await expect(switcher).toHaveValue('Business');
		await expect(view).toContainText('EUR');
		await switcher.selectOption('Personal');
		await expect(switcher).toHaveValue('Personal');
		await expect(view).toContainText('USD');

		// The log notes `Money/Personal/log-*.md` and `Money/Business/log-*.md` exist in the fake host.
		const notes = await page.evaluate(() =>
			(window as unknown as { api: { listNotes(): Promise<{ id: string }[]> } }).api.listNotes()
		);
		const moneyLog = notes.find((n) => /^Money\/Personal\/log-[0-9a-z]{4}\.md$/.test(n.id));
		const businessLog = notes.find((n) => /^Money\/Business\/log-[0-9a-z]{4}\.md$/.test(n.id));
		expect(moneyLog).toBeDefined();
		expect(businessLog).toBeDefined();

		const logContent = await page.evaluate(
			(id) =>
				(window as unknown as { api: { readNote(p: string): Promise<string> } }).api.readNote(id),
			moneyLog!.id
		);
		expect(logContent).toContain('<!-- fr5a-money: 1 -->');
		expect(logContent).toContain('"currency":"USD"');
		expect(logContent).toContain('"name":"Groceries"');

		// Switching back to Notes confirms Money logs are absent from the sidebar and All Notes.
		await views.getByRole('button', { name: 'Notes' }).click();
		const sidebar = page.locator('.sidebar-wrap');
		await expect(sidebar.getByRole('button', { name: /^All Notes 2$/ })).toBeVisible();
		await expect(sidebar).not.toContainText('Money');
		await expect(sidebar).not.toContainText('Personal');
		await expect(sidebar).not.toContainText('Business');

		await sidebar.getByRole('button', { name: /^All Notes/ }).click();
		const list = page.locator('.list-wrap');
		await expect(list).toContainText('Hello');
		await expect(list).not.toContainText('Money log');
		expect(pageErrors).toEqual([]);
	});
}
