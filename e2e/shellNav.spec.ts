import { expect, test, type Browser, type Page } from '@playwright/test';
import { installFakeApi } from './fakeApi';

type TestNav = HTMLElement & { placement(): string };

/**
 * Registers a test extension (two views) whose shell has its own navigation
 * bar, or none (`nav` false), through the dev-only `window.__fr5aTestExtensions`.
 */
async function install(page: Page, opts: { nav?: boolean; labs?: boolean } = {}): Promise<void> {
	await page.addInitScript(installFakeApi);
	await page.addInitScript(
		({ nav, labs }) => {
			const view = (id: string, label: string) => ({
				id,
				label,
				icon: 'ai',
				mount: (el: HTMLElement) => {
					el.innerHTML = `<h1>${label} screen</h1><input aria-label="${label} input" />`;
					return () => {};
				}
			});
			// The app's own store: the dev server serves the same module instance.
			const store = '/src/lib/stores/app.svelte.ts';
			const go = async (id: string) => {
				const app = (await import(store)).getAppState();
				if (id === 'settings') app.toggleSettings();
				else app.setPrimaryView(id);
			};
			// A hand-written Svelte 5 component: called with the anchor to insert before.
			const Nav = (anchor: Node, props: { placement: string }) => {
				const el = document.createElement('nav');
				el.className = 'test-nav';
				el.setAttribute('aria-label', 'App');
				el.style.cssText = 'min-width: 90px; min-height: 56px';
				Object.assign(el, { placement: () => props.placement });
				for (const id of ['notes', 'agent', 'tasks', 'settings']) {
					const b = document.createElement('button');
					b.textContent = `Go ${id}`;
					b.style.display = 'block';
					b.onclick = () => void go(id);
					el.append(b);
				}
				anchor.parentNode!.insertBefore(el, anchor);
			};
			(window as unknown as { __fr5aTestExtensions: unknown[] }).__fr5aTestExtensions = [
				{
					id: 'test-shell',
					views: [view('agent', 'Agent'), view('tasks', 'Tasks')],
					shell: {
						labs: () => labs,
						startView: () => (labs ? 'notes' : 'agent'),
						nav: nav ? Nav : undefined
					}
				}
			];
		},
		{ nav: opts.nav ?? true, labs: opts.labs ?? true }
	);
	await page.goto('/');
	await expect(page.locator('.body[data-layout]')).toBeVisible();
}

async function desktopPage(browser: Browser, width = 1440): Promise<Page> {
	const ctx = await browser.newContext({
		viewport: { width, height: 900 },
		isMobile: false,
		hasTouch: false
	});
	return ctx.newPage();
}

const navOf = (page: Page) => page.locator('.shell-nav');
const go = (page: Page, id: string) => page.getByRole('button', { name: `Go ${id}` }).click();
const box = async (page: Page, sel: string) => (await page.locator(sel).boundingBox())!;
const bar = (page: Page) => page.locator('.titlebar');
const barButton = (page: Page, name: string) =>
	bar(page).getByRole('button', { name, exact: true });
/** Menus, pane slides and overlays finished. */
const settled = (page: Page) =>
	page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));

/** The bar's and the body's boxes fill the area below the title bar. */
async function expectPlacement(page: Page, placement: 'side' | 'bottom'): Promise<void> {
	await expect(navOf(page)).toBeVisible();
	const { width, height } = page.viewportSize()!;
	const [title, nav, inner, body] = [
		await box(page, '.titlebar'),
		await box(page, '.shell-nav'),
		await box(page, '.test-nav'),
		await box(page, '.body')
	];
	expect(
		await page.locator('.test-nav').evaluate((el) => (el as unknown as TestNav).placement())
	).toBe(placement);
	if (placement === 'side') {
		expect(nav).toMatchObject({ x: 0, y: title.height, height: height - title.height });
		expect(inner.height).toBe(nav.height);
		expect(body.x).toBeCloseTo(nav.width, 0);
		expect(body.y).toBe(title.height);
		expect(body.x + body.width).toBeCloseTo(width, 0);
	} else {
		expect(nav).toMatchObject({ x: 0, width });
		expect(inner.width).toBe(width);
		expect(nav.y + nav.height).toBeCloseTo(height, 0);
		expect(body).toMatchObject({ x: 0, y: title.height, width });
		expect(body.y + body.height).toBeCloseTo(nav.y, 0);
	}
}

test('placement follows the layout, switches views and stays visible beside Settings', async ({
	page
}, info) => {
	await install(page);
	const phone = info.project.name.startsWith('phone');
	const placement = phone ? 'bottom' : 'side';
	await expectPlacement(page, placement);

	await go(page, 'agent');
	await expect(page.getByText('Agent screen')).toBeVisible();
	await page.getByLabel('Agent input').fill('kept');
	await go(page, 'tasks');
	await expect(page.getByText('Tasks screen')).toBeVisible();
	await expect(page.getByText('Agent screen')).toBeHidden();
	await go(page, 'agent');
	await expect(page.getByLabel('Agent input')).toHaveValue('kept');

	// Settings covers the body only; a nav entry leaves it.
	await go(page, 'settings');
	await expect(page.locator('.view-overlay .settings')).toBeVisible();
	await settled(page);
	await expectPlacement(page, placement);
	const body = await box(page, '.body');
	const over = await box(page, '.view-overlay');
	expect(over.x).toBeGreaterThanOrEqual(body.x);
	expect(over.y + over.height).toBeLessThanOrEqual(body.y + body.height + 0.5);
	await go(page, 'notes');
	await expect(page.locator('.view-overlay')).toHaveCount(0);
	await expect(page.locator('.primary-views')).toBeHidden();
});

test('rotating a phone moves the same bar to the side', async ({ page }, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'phones only');
	await install(page);
	await expectPlacement(page, 'bottom');
	await page.locator('.test-nav').evaluate((el) => el.setAttribute('data-kept', ''));
	await page.setViewportSize({ width: 844, height: 390 });
	await expectPlacement(page, 'side');
	await expect(page.locator('.test-nav[data-kept]')).toHaveCount(1);
});

test('desktop: placement, title bar contents, and Labs off', async ({ browser }, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'one run is enough');
	const page = await desktopPage(browser);
	await install(page);
	await expectPlacement(page, 'side');
	await expect(page.getByRole('group', { name: 'Views' })).toHaveCount(0);
	await expect(barButton(page, 'Settings')).toHaveCount(0);
	for (const name of ['Pull', 'Push', 'Changes']) await expect(barButton(page, name)).toBeVisible();
	const centre = bar(page).locator('.workspace');
	const folder = await centre.innerText();

	await go(page, 'agent');
	await expect(centre).toHaveText('Agent');
	for (const name of ['Pull', 'Push', 'Changes', 'Settings'])
		await expect(barButton(page, name)).toHaveCount(0);
	await expect(barButton(page, 'Toggle theme')).toBeVisible();

	await go(page, 'notes');
	await expect(centre).toHaveText(folder);
	// Changes opens beside the bar too.
	await barButton(page, 'Changes').click();
	await expect(page.locator('.view-overlay')).toBeVisible();
	await expect(navOf(page)).toBeVisible();

	const off = await desktopPage(browser);
	await install(off, { labs: false });
	await expect(off.getByText('Agent screen')).toBeVisible();
	await expect(off.locator('.sidebar-wrap')).toHaveCount(0);
	await expectPlacement(off, 'side');
	await expect(bar(off).locator('.workspace')).toHaveText('Agent');
	await expect(barButton(off, 'Settings')).toHaveCount(0);
});

test('desktop: the panes fit and resize within the body; zen hides the bar', async ({
	browser
}, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'one run is enough');
	const page = await desktopPage(browser, 1100);
	await install(page);
	const width = async (sel: string) => (await box(page, sel)).width;
	const resizer = page.getByRole('separator', { name: 'Resize note list' });
	const before = await width('.list-wrap');
	expect(await width('.editor-wrap')).toBeGreaterThan(340);
	const at = (await resizer.boundingBox())!;
	const y = at.y + at.height / 2;
	await page.mouse.move(at.x + at.width / 2, y);
	await page.mouse.down();
	await page.mouse.move(at.x + 30, y);
	await expect.poll(() => width('.list-wrap')).toBeGreaterThan(before + 10);
	// Dragged far past the room there is, the editor keeps its minimum.
	await page.mouse.move(1090, y, { steps: 4 });
	await page.mouse.up();
	await expect.poll(() => width('.editor-wrap')).toBeGreaterThanOrEqual(320);

	// A window the panes fit only without the bar: one steps aside.
	await page.setViewportSize({ width: 760, height: 900 });
	await expect(page.locator('.sidebar-wrap')).toHaveAttribute('aria-hidden', 'true');
	await expect.poll(() => width('.editor-wrap')).toBeGreaterThanOrEqual(320);
	await page.setViewportSize({ width: 1440, height: 900 });

	await page.keyboard.press('Control+\\');
	await expect(navOf(page)).toBeHidden();
	await expect.poll(() => width('.body')).toBe(1440);
	await page.keyboard.press('Escape');
	await expectPlacement(page, 'side');
});

test('phone: hidden in the note editor and under the keyboard; More follows the view', async ({
	page
}, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'phones only');
	await install(page);
	const more = async () => {
		await page.getByRole('button', { name: 'More', exact: true }).click();
		const items = page.getByRole('menuitem');
		await expect(items.filter({ hasText: 'Settings' })).toBeVisible();
		const names = (await items.allInnerTexts()).join(' ');
		await page.keyboard.press('Escape');
		await expect(items).toHaveCount(0);
		return names;
	};
	expect(await more()).toMatch(/Pull.*Push.*Changes.*Settings/s);
	await expect(page.getByRole('group', { name: 'Views' })).toHaveCount(0);

	await page.getByRole('button', { name: /^All Notes/ }).click();
	await expect(navOf(page)).toBeVisible();
	await page.getByText('Hello', { exact: true }).first().click();
	await expect(page.locator('.ProseMirror')).toBeVisible();
	await expect(navOf(page)).toBeHidden();
	expect((await box(page, '.body')).height).toBe(844 - (await box(page, '.titlebar')).height);
	// Settings over the editor brings it back.
	await page.getByRole('button', { name: 'More', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Settings' }).click();
	await expect(navOf(page)).toBeVisible();

	await go(page, 'agent');
	await expect(bar(page).locator('.screen-title')).toHaveText('Agent');
	const names = await more();
	expect(names).not.toMatch(/Pull|Push|Changes/);

	// The keyboard shrinks a WebView that resizes for it.
	await page.getByLabel('Agent input').focus();
	await page.setViewportSize({ width: 390, height: 500 });
	await expect(navOf(page)).toBeHidden();
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(navOf(page)).toBeVisible();
	// Shrunk with nothing to type in (split screen) is just a smaller window.
	await page.getByLabel('Agent input').blur();
	await page.setViewportSize({ width: 390, height: 500 });
	await expect.poll(async () => (await box(page, '.shell-nav')).y).toBeLessThan(500);
	await expect(navOf(page)).toBeVisible();
});

test('without a nav the title bar is the usual one; Settings shows over a view', async ({
	browser
}, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'one run is enough');
	const page = await desktopPage(browser);
	await install(page, { nav: false });
	await expect(navOf(page)).toHaveCount(0);
	expect(await box(page, '.body')).toMatchObject({ x: 0, width: 1440 });
	const views = page.getByRole('group', { name: 'Views' });
	await expect(views.getByRole('button')).toHaveCount(3);
	await expect(barButton(page, 'Settings')).toHaveCount(0);
	const folder = await bar(page).locator('.workspace').innerText();

	await views.getByRole('button', { name: 'Agent' }).click();
	await expect(bar(page).locator('.workspace')).toHaveText(folder);
	for (const name of ['Pull', 'Push', 'Changes']) await expect(barButton(page, name)).toBeVisible();
	await barButton(page, 'Settings').click();
	await expect(page.locator('.view-overlay .settings')).toBeVisible();
});
