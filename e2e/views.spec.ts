import { expect, test, type Browser, type Page } from '@playwright/test';
import { installFakeApi } from './fakeApi';

/**
 * Registers a test extension with one primary view ("Agent", an input that
 * keeps what's typed) through the dev-only `window.__fr5aTestExtensions` hook.
 * `labs` false: the notes UI isn't mounted and the app starts on the view.
 */
async function installViews(page: Page, labs: boolean): Promise<void> {
	await page.addInitScript(installFakeApi);
	await page.addInitScript((labsOn: boolean) => {
		// A hand-written Svelte 5 component: called with the anchor to insert before.
		const AgentView = (anchor: Node) => {
			const el = document.createElement('div');
			el.className = 'test-agent';
			el.innerHTML = '<h1>Agent screen</h1><input aria-label="Agent input" />';
			anchor.parentNode!.insertBefore(el, anchor);
		};
		(window as unknown as { __fr5aTestExtensions: unknown[] }).__fr5aTestExtensions = [
			{
				id: 'test-agent',
				views: [{ id: 'agent', label: 'Agent', icon: 'ai', component: AgentView }],
				shell: { labs: () => labsOn, startView: () => (labsOn ? 'notes' : 'agent') }
			}
		];
	}, labs);
	await page.goto('/');
}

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
	test(`${kind}: Labs off shows only the view, no notes UI, and Settings opens`, async ({
		page: phonePage,
		browser
	}, info) => {
		test.skip(info.project.name !== 'phone 390x844', 'one run per layout is enough');
		const page = kind === 'phone' ? phonePage : await desktopPage(browser);
		await installViews(page, false);
		await expect(page.getByText('Agent screen')).toBeVisible();
		expect(await layoutOf(page)).toBe(kind);
		await expect(page.locator('.notelist')).toHaveCount(0);
		await expect(page.locator('.sidebar-wrap, .editor-wrap, .ProseMirror')).toHaveCount(0);
		// One option only: no switcher.
		await expect(page.getByRole('group', { name: 'Views' })).toHaveCount(0);
		if (kind === 'phone') {
			await page.getByRole('button', { name: 'More' }).click();
			await page.getByRole('menuitem', { name: 'Settings' }).click();
		} else {
			await page.getByRole('button', { name: 'Settings' }).click();
		}
		await expect(page.locator('.view-overlay .settings')).toBeVisible();
		if (kind === 'phone') {
			// Back leaves Settings, then there's nowhere further (no notes pane appears).
			// Let the menu's exit and the overlay's entry finish first.
			await page.evaluate(() =>
				Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})))
			);
			await page.getByRole('button', { name: 'Back' }).tap();
			await expect(page.locator('.view-overlay')).toHaveCount(0);
			await expect(page.getByRole('button', { name: 'Back' })).toHaveCount(0);
			await expect(page.getByText('Agent screen')).toBeVisible();
		}
	});

	test(`${kind}: Labs on, the switcher toggles the view and notes; the editor keeps its text`, async ({
		page: phonePage,
		browser
	}, info) => {
		test.skip(info.project.name !== 'phone 390x844', 'one run per layout is enough');
		const page = kind === 'phone' ? phonePage : await desktopPage(browser);
		await installViews(page, true);
		expect(await layoutOf(page)).toBe(kind);
		const views = page.getByRole('group', { name: 'Views' });
		await expect(views.getByRole('button')).toHaveCount(2);
		await expect(views.getByRole('button', { name: 'Notes' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);

		await page.getByRole('button', { name: /^All Notes/ }).click();
		await page.getByText('Hello', { exact: true }).first().click();
		const editor = page.locator('.ProseMirror');
		await expect(editor).toContainText('world');
		if ((await editor.getAttribute('contenteditable')) !== 'true')
			await page.getByRole('button', { name: 'Edit note' }).click();
		await editor.locator('p').last().click();
		await page.keyboard.press('End');
		await page.keyboard.type(' and more');
		await expect(editor).toContainText('world and more');

		await views.getByRole('button', { name: 'Agent' }).click();
		await expect(page.getByText('Agent screen')).toBeVisible();
		await expect(editor).toBeHidden();
		await page.getByLabel('Agent input').fill('kept');

		await views.getByRole('button', { name: 'Notes' }).click();
		await expect(page.locator('.primary-views')).toBeHidden();
		await expect(editor).toBeVisible();
		await expect(editor).toContainText('world and more');

		// The view kept its state while hidden.
		await views.getByRole('button', { name: 'Agent' }).click();
		await expect(page.getByLabel('Agent input')).toHaveValue('kept');
		if (kind === 'phone') {
			// Back returns to the notes, where the editor was.
			await page.getByRole('button', { name: 'Back' }).tap();
			await expect(page.locator('.primary-views')).toBeHidden();
			await expect(editor).toBeVisible();
		}
	});
}
