import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { desktopPage, layoutOf, officialFolder, openExtensionsSettings } from './extHelpers';
import { installFakeApi } from './fakeApi';

const helloFixturePath = resolve(import.meta.dirname, 'fixtures/hello.fr5ax');
const helloPkg = JSON.parse(readFileSync(helloFixturePath, 'utf8')) as {
	format: string;
	manifest: {
		id: string;
		name: string;
		version: string;
		api: number;
		main: string;
		description?: string;
	};
	files: Record<string, string>;
};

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

	test(`${kind}: Settings → Extensions installs, updates, rejects broken files, and removes`, async ({
		page: phonePage,
		browser
	}, info) => {
		test.skip(info.project.name !== 'phone 390x844', 'one run per layout is enough');
		const page = kind === 'phone' ? phonePage : await desktopPage(browser);
		await page.addInitScript(installFakeApi);
		await page.goto('/');
		expect(await layoutOf(page)).toBe(kind);

		const sidebar = page.locator('.sidebar-wrap');
		const views = page.getByRole('group', { name: 'Views' });
		const settings = page.locator('.view-overlay .settings');
		const fileInput = settings.locator('input[type="file"]');

		// Before installing: Work is visible, All Notes has 2 notes, and no view switcher exists.
		await expect(sidebar.getByRole('button', { name: /^All Notes 2$/ })).toBeVisible();
		await expect(sidebar).toContainText('Work');
		await expect(views).toHaveCount(0);

		// Open Settings → Extensions: empty state + Install from file… button.
		await openExtensionsSettings(page, kind);
		await expect(settings).toContainText('No extensions installed.');

		// A broken file (bad JSON) shows the error notice and installs nothing.
		await fileInput.setInputFiles({
			name: 'broken.fr5ax',
			mimeType: 'application/json',
			buffer: Buffer.from('{not valid json')
		});
		const errNotice = page.locator('.notice.error');
		await expect(errNotice).toBeVisible();
		await expect(errNotice).toContainText('not valid JSON');
		await errNotice.getByRole('button', { name: 'Dismiss' }).click();
		await expect(settings).toContainText('No extensions installed.');

		// Install hello.fr5ax: trust dialog appears, confirming loads it immediately without reload.
		await fileInput.setInputFiles(helloFixturePath);
		const dialog = page.getByRole('alertdialog');
		await expect(dialog).toBeVisible();
		await expect(dialog).toContainText('Install Hello 1.0.0?');
		await expect(dialog).toContainText('can read and change all your notes');
		await dialog.getByRole('button', { name: 'Install', exact: true }).click();
		await expect(dialog).toHaveCount(0);

		await expect(page.locator('.notice')).toContainText('Installed Hello');
		await expect(settings).toContainText('Hello');
		await expect(settings).toContainText('1.0.0');
		await expect(settings).toContainText('Playwright fixture extension');
		await expect(settings).not.toContainText('No extensions installed.');

		// Close Settings: view appears in the switcher without reload and Work is hidden.
		await settings.getByRole('button', { name: 'Close settings' }).click();
		await expect(settings).toHaveCount(0);
		await expect(views.getByRole('button', { name: 'Hello' })).toBeVisible();
		await expect(sidebar.getByRole('button', { name: /^All Notes 1$/ })).toBeVisible();
		await expect(sidebar).not.toContainText('Work');

		// Switch to Hello view so removal later also proves the app returns to Notes.
		await views.getByRole('button', { name: 'Hello' }).click();
		await expect(page.locator('.primary-view[data-view="ext.hello.hello"]')).toContainText(
			'Hello · 2 notes'
		);

		// Reopen Settings → Extensions while on the Hello view, then install a bumped version.
		await openExtensionsSettings(page, kind);
		const bumped = {
			...helloPkg,
			manifest: { ...helloPkg.manifest, version: '1.1.0' }
		};
		await fileInput.setInputFiles({
			name: 'hello-1.1.0.fr5ax',
			mimeType: 'application/json',
			buffer: Buffer.from(JSON.stringify(bumped))
		});
		await expect(dialog).toBeVisible();
		await expect(dialog).toContainText('Update Hello 1.0.0 → 1.1.0?');
		await dialog.getByRole('button', { name: 'Update', exact: true }).click();
		await expect(dialog).toHaveCount(0);
		await expect(settings).toContainText('1.1.0');

		// Attempting a downgrade shows the danger Replace dialog; cancelling keeps 1.1.0.
		await fileInput.setInputFiles(helloFixturePath);
		await expect(dialog).toBeVisible();
		await expect(dialog).toContainText('Replace Hello 1.1.0 with older 1.0.0?');
		await expect(dialog.getByRole('button', { name: 'Replace', exact: true })).toHaveClass(
			/\bdanger\b/
		);
		await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
		await expect(dialog).toHaveCount(0);
		await expect(settings).toContainText('1.1.0');

		// Reload from the ⋯ menu (sheet on phones, popover on desktop).
		await settings.getByRole('button', { name: 'Actions for Hello' }).click();
		const menu = page.getByRole('menu', { name: 'Actions for Hello' });
		await expect(menu).toBeVisible();
		if (kind === 'phone') await expect(menu).toHaveClass(/\bsheet\b/);
		await menu.getByRole('menuitem', { name: 'Reload' }).click();
		await expect(page.locator('.notice')).toContainText('Reloaded Hello');

		// Off: it stays listed but is gone from the app; on brings it back.
		const power = settings.getByRole('switch', { name: 'Hello', exact: true });
		await expect(power).toBeChecked();
		await power.click();
		await expect(power).not.toBeChecked();
		await expect(page.locator('.primary-view[data-view="ext.hello.hello"]')).toHaveCount(0);
		await expect(settings.getByRole('button', { name: 'Open Hello', exact: true })).toHaveCount(0);
		await power.click();
		await expect(power).toBeChecked();
		await expect(settings.getByRole('button', { name: 'Open Hello', exact: true })).toBeVisible();

		// Remove from the ⋯ menu: confirm dialog, then empty state; closing returns to Notes with Work back.
		await settings.getByRole('button', { name: 'Actions for Hello' }).click();
		await page
			.getByRole('menu', { name: 'Actions for Hello' })
			.getByRole('menuitem', { name: 'Remove' })
			.click();
		await expect(dialog).toBeVisible();
		await expect(dialog).toContainText('Remove Hello?');
		await expect(dialog).toContainText('Its data in your notes stays.');
		await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
		await expect(dialog).toHaveCount(0);
		await expect(settings).toContainText('No extensions installed.');

		// A package whose script fails to load displays its load error inline on the row.
		const badLoadPkg = {
			format: 'fr5a-extension',
			manifest: {
				id: 'bad-load',
				name: 'Bad Load',
				version: '1.0.0',
				api: 1,
				main: 'main.js'
			},
			files: { 'main.js': '/* missing __fr5a.define */' }
		};
		await fileInput.setInputFiles({
			name: 'bad-load.fr5ax',
			mimeType: 'application/json',
			buffer: Buffer.from(JSON.stringify(badLoadPkg))
		});
		await expect(dialog).toBeVisible();
		await dialog.getByRole('button', { name: 'Install', exact: true }).click();
		await expect(dialog).toHaveCount(0);
		await expect(settings.getByRole('alert')).toContainText('__fr5a.define');
		await settings.getByRole('button', { name: 'Actions for Bad Load' }).click();
		await page
			.getByRole('menu', { name: 'Actions for Bad Load' })
			.getByRole('menuitem', { name: 'Remove' })
			.click();
		await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
		await expect(dialog).toHaveCount(0);
		await expect(settings).toContainText('No extensions installed.');

		await settings.getByRole('button', { name: 'Close settings' }).click();
		await expect(settings).toHaveCount(0);
		await expect(views).toHaveCount(0);
		await expect(page.locator('.primary-views')).toHaveCount(0);
		await expect(sidebar.getByRole('button', { name: /^All Notes 2$/ })).toBeVisible();
		await expect(sidebar).toContainText('Work');
	});
}

for (const kind of ['phone', 'desktop'] as const) {
	test(`${kind}: official extensions install and update with one press`, async ({
		page: phonePage,
		browser
	}, info) => {
		test.skip(info.project.name !== 'phone 390x844', 'one run per layout is enough');
		const page = kind === 'phone' ? phonePage : await desktopPage(browser);
		const serve = (files: Record<string, string>) =>
			page.evaluate((f) => void Object.assign(window, { __official: f }), files);
		await page.addInitScript(installFakeApi);
		await page.goto('/');
		// Nothing is asked for before the page is opened.
		const asked = () =>
			page.evaluate(() =>
				(window as unknown as { __http: string[] }).__http.filter((u) => u.includes('ext.example'))
			);
		await expect(page.locator('.sidebar-wrap')).toBeVisible();
		expect(await asked()).toEqual([]);

		// Out of reach: it says so, and installing from a file still works.
		await openExtensionsSettings(page, kind);
		const settings = page.locator('.view-overlay .settings');
		await expect(settings).toContainText('The extensions aren’t available now.');
		await expect(settings.getByRole('button', { name: 'Install from file…' })).toBeEnabled();

		await serve(await officialFolder('1.0.0'));
		await settings.getByRole('button', { name: 'Try again' }).click();
		const list = settings.getByRole('list', { name: 'Official extensions' });
		await expect(list.getByRole('listitem')).toHaveCount(1);
		await expect(list).toContainText('Says hello');

		// A list somebody changed isn't fr5a's.
		const folder = await officialFolder('1.0.0');
		await serve({ ...folder, 'index.json': folder['index.json'].replace('Says', 'Shouts') });
		await settings.getByRole('button', { name: 'Close settings' }).click();
		await expect(settings).toHaveCount(0);
		await openExtensionsSettings(page, kind);
		await expect(settings).toContainText('aren’t signed by fr5a');
		await serve(folder);
		await settings.getByRole('button', { name: 'Try again' }).click();
		await expect(list.getByRole('listitem')).toHaveCount(1);

		// A damaged download installs nothing.
		await serve({ ...(await officialFolder('1.0.0')), 'hello-1.0.0.fr5ax': '{}' });
		await list.getByRole('button', { name: 'Install Hello' }).click();
		await expect(page.locator('.notice.error')).toContainText('The download of Hello is damaged.');
		await expect(settings).toContainText('No extensions installed.');

		await serve(await officialFolder('1.0.0'));
		await list.getByRole('button', { name: 'Install Hello' }).click();
		await expect(page.locator('.notice')).toContainText('Installed Hello');
		await expect(settings.getByRole('switch', { name: 'Hello' })).toBeChecked();
		await expect(settings).toContainText('You have them all, up to date.');

		// A newer version is offered the next time the page opens.
		await settings.getByRole('switch', { name: 'Update extensions automatically' }).click();
		await serve(await officialFolder('1.1.0'));
		await settings.getByRole('button', { name: 'Close settings' }).click();
		await expect(settings).toHaveCount(0);
		await openExtensionsSettings(page, kind);
		await list.getByRole('button', { name: 'Update Hello' }).click();
		await expect(settings).toContainText('You have them all, up to date.');
		await expect(settings).toContainText('1.1.0');
	});
}
