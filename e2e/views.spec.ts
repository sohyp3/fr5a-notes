import { openSection } from './settingsHelpers';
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

	test(`${kind}: a view's badge shows on its button and in its name`, async ({
		page: phonePage,
		browser
	}, info) => {
		test.skip(info.project.name !== 'phone 390x844', 'one run per layout is enough');
		const page = kind === 'phone' ? phonePage : await desktopPage(browser);
		await page.addInitScript(installFakeApi);
		await page.addInitScript(() => {
			const mount = () => () => {};
			(window as unknown as { __fr5aTestExtensions: unknown[] }).__fr5aTestExtensions = [
				{
					id: 'test-badge',
					views: [
						{ id: 'inbox', label: 'Inbox', icon: 'inbox', badge: 3, mount },
						{ id: 'many', label: 'Many', icon: 'bot', badge: 120, mount },
						{ id: 'none', label: 'None', icon: 'user', badge: 0, mount }
					]
				}
			];
		});
		await page.goto('/');
		const views = page.getByRole('group', { name: 'Views' });
		const inbox = views.getByRole('button', { name: 'Inbox, 3 waiting', exact: true });
		await expect(inbox.getByText('3', { exact: true })).toBeVisible();
		const many = views.getByRole('button', { name: 'Many, 120 waiting', exact: true });
		await expect(many.getByText('99+', { exact: true })).toBeVisible();
		await expect(views.getByRole('button', { name: 'None', exact: true })).toHaveText('');
		await expect(views.getByRole('button', { name: 'Notes', exact: true })).toHaveText('');
	});

	test(`${kind}: mounted view + settings section render, clean up, and ownedFolders hide Work`, async ({
		page: phonePage,
		browser
	}, info) => {
		test.skip(info.project.name !== 'phone 390x844', 'one run per layout is enough');
		const page = kind === 'phone' ? phonePage : await desktopPage(browser);
		await page.addInitScript(installFakeApi);
		await page.addInitScript(() => {
			// Give Work/plan.md and hello.md distinct tags to confirm owned folders leave tags too.
			const api = (
				window as unknown as {
					api: {
						listNotes(): Promise<{ id: string; tags: string[] }[]>;
					};
				}
			).api;
			const origListNotes = api.listNotes.bind(api);
			api.listNotes = async () =>
				(await origListNotes()).map((note) => ({
					...note,
					tags: note.id === 'Work/plan.md' ? ['workonly'] : ['general']
				}));

			const win = window as unknown as {
				__mountedDestroyed: number;
				__mountedSettingsDestroyed: number;
				__flakyMounted: number;
				__fr5aTestExtensions: unknown[];
			};
			win.__mountedDestroyed = 0;
			win.__mountedSettingsDestroyed = 0;
			win.__flakyMounted = 0;
			win.__fr5aTestExtensions = [
				{
					id: 'test-mounted',
					ownedFolders: () => ['Work'],
					views: [
						{
							id: 'mounted',
							label: 'Mounted',
							icon: 'ai',
							mount: (el: HTMLElement) => {
								const p = document.createElement('p');
								p.textContent = 'mounted';
								el.appendChild(p);
								return () => {
									win.__mountedDestroyed += 1;
									p.remove();
								};
							}
						},
						{
							id: 'flaky',
							label: 'Flaky',
							icon: 'graph',
							mount: (el: HTMLElement) => {
								win.__flakyMounted += 1;
								if (win.__flakyMounted === 1) throw new Error('boom on mount');
								const p = document.createElement('p');
								p.textContent = 'recovered';
								el.appendChild(p);
								return () => {
									p.remove();
								};
							}
						}
					],
					settings: [
						{
							id: 'mounted-sec',
							label: 'Mounted section',
							icon: 'settings',
							desc: 'Mounted settings test',
							mount: (el: HTMLElement) => {
								const p = document.createElement('p');
								p.textContent = 'mounted settings';
								el.appendChild(p);
								return () => {
									win.__mountedSettingsDestroyed += 1;
									p.remove();
								};
							}
						}
					]
				}
			];
		});
		await page.goto('/');
		expect(await layoutOf(page)).toBe(kind);

		// Owned folder `Work` and its tag `#workonly` are absent from the sidebar.
		const sidebar = page.locator('.sidebar-wrap');
		await expect(sidebar.getByRole('button', { name: /^All Notes 1$/ })).toBeVisible();
		await expect(sidebar).not.toContainText('Work');
		await expect(sidebar).not.toContainText('workonly');
		await expect(sidebar).toContainText('general');

		// All Notes and search omit `Work/plan.md`.
		await sidebar.getByRole('button', { name: /^All Notes/ }).click();
		const list = page.locator('.list-wrap');
		await expect(list).toContainText('Hello');
		await expect(list).not.toContainText('Plan');
		await list.getByLabel('Search notes').fill('plan');
		await expect(list).not.toContainText('Plan');
		await list.getByLabel('Search notes').fill('');
		await expect(list).toContainText('Hello');

		// MoveDialog omits owned folder `Work` both from the list and as a new-folder target.
		if (kind === 'desktop') {
			await list.getByText('Hello', { exact: true }).click({ button: 'right' });
			await page.getByRole('menuitem', { name: 'Move to…' }).click();
			const picker = page.getByRole('dialog', { name: /Move/ });
			await expect(picker).toBeVisible();
			await expect(picker.getByRole('option', { name: /Work/ })).toHaveCount(0);
			await picker.getByLabel('Find or create a folder').fill('Work');
			await expect(picker).toContainText('No folders match.');
			await picker.getByRole('button', { name: 'Cancel' }).click();
		}

		// Primary view mounts through `MountFn`, stays mounted while hidden.
		const views = page.getByRole('group', { name: 'Views' });
		await views.getByRole('button', { name: 'Mounted' }).click();
		await expect(page.locator('.primary-view[data-view="mounted"] .ext-mount')).toContainText(
			'mounted'
		);
		await views.getByRole('button', { name: 'Notes' }).click();
		await expect(page.locator('.primary-views')).toBeHidden();
		expect(
			await page.evaluate(
				() => (window as unknown as { __mountedDestroyed: number }).__mountedDestroyed
			)
		).toBe(0);

		// A throwing `mount` lands in the view's retry boundary and recovers on Try again.
		await views.getByRole('button', { name: 'Flaky' }).click();
		const flaky = page.locator('.primary-view[data-view="flaky"]');
		await expect(flaky.getByRole('alert')).toContainText('boom on mount');
		await flaky.getByRole('button', { name: 'Try again' }).click();
		await expect(flaky.locator('.ext-mount')).toContainText('recovered');

		// Mounted Settings section renders, runs destroy on switch, and General omits owned folders.
		if (kind === 'phone') {
			await page.getByRole('button', { name: 'More' }).click();
			await page.getByRole('menuitem', { name: 'Settings' }).click();
		} else {
			await views.getByRole('button', { name: 'Notes' }).click();
			await page.getByRole('button', { name: 'Settings' }).click();
		}
		const settings = page.locator('.view-overlay .settings');
		await expect(settings).toBeVisible();
		await openSection(page, 'Extensions');
		await settings.getByRole('button', { name: /Mounted section/ }).click();
		await expect(settings.locator('.ext-mount')).toContainText('mounted settings');
		// Back to the page it's listed on, and on a phone to the pages.
		const back = page.getByRole('button', { name: 'Back', exact: true });
		if (kind === 'phone') {
			await back.click();
			await back.click();
		} else await page.getByRole('button', { name: 'Back to Extensions' }).click();
		await openSection(page, 'Folders & storage');
		await expect(settings).not.toContainText('Work');
		expect(
			await page.evaluate(
				() =>
					(window as unknown as { __mountedSettingsDestroyed: number }).__mountedSettingsDestroyed
			)
		).toBe(1);
	});
}
