import { expect, test, type Browser, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { installFakeApi } from './fakeApi';

const helloPkg = JSON.parse(
	readFileSync(resolve(import.meta.dirname, 'fixtures/hello.fr5ax'), 'utf8')
) as unknown;

async function desktopPage(browser: Browser): Promise<Page> {
	const ctx = await browser.newContext({
		viewport: { width: 1440, height: 900 },
		isMobile: false,
		hasTouch: false
	});
	return ctx.newPage();
}

const layoutOf = (page: Page) => page.locator('.body').getAttribute('data-layout');

for (const kind of ['phone', 'desktop'] as const) {
	test(`${kind}: installed extension loads at startup, owns Work, and creates notes`, async ({
		page: phonePage,
		browser
	}, info) => {
		test.skip(info.project.name !== 'phone 390x844', 'one run per layout is enough');
		const page = kind === 'phone' ? phonePage : await desktopPage(browser);
		await page.addInitScript(installFakeApi);
		await page.addInitScript((pkg) => {
			(window as unknown as { __fakeInstalled: unknown[] }).__fakeInstalled = [pkg];
		}, helloPkg);

		await page.goto('/');
		expect(await layoutOf(page)).toBe(kind);

		// View switcher shows Notes + the installed Hello view.
		const views = page.getByRole('group', { name: 'Views' });
		await expect(views.getByRole('button', { name: 'Hello' })).toBeVisible();

		// `host.notes.own(['Work'])` hides Work from the sidebar and All Notes.
		const sidebar = page.locator('.sidebar-wrap');
		await expect(sidebar.getByRole('button', { name: /^All Notes 1$/ })).toBeVisible();
		await expect(sidebar).not.toContainText('Work');

		// Switching to Hello renders the mounted view with the full note count (owned folders included).
		await views.getByRole('button', { name: 'Hello' }).click();
		const view = page.locator('.primary-view[data-view="ext.hello.hello"]');
		await expect(view).toContainText('Hello · 2 notes');

		// Clicking Create note writes Work/x.md through host.notes.create and triggers onChanged.
		await view.getByRole('button', { name: 'Create note' }).click();
		await expect(view).toContainText('Hello · 3 notes');
		const created = await page.evaluate(() =>
			(window as unknown as { api: { readNote(id: string): Promise<string> } }).api.readNote(
				'Work/x.md'
			)
		);
		expect(created).toBe('# X');

		// Switching back to Notes confirms Work (including the new note) stays hidden from notes UI.
		await views.getByRole('button', { name: 'Notes' }).click();
		await expect(sidebar.getByRole('button', { name: /^All Notes 1$/ })).toBeVisible();
		await sidebar.getByRole('button', { name: /^All Notes/ }).click();
		const list = page.locator('.list-wrap');
		await expect(list).toContainText('Hello');
		await expect(list).not.toContainText('Plan');
		await expect(list).not.toContainText('X');
	});
}
