import { expect, test, type Page } from '@playwright/test';
import { desktopPage, helloPackage, officialFolder } from './extHelpers';
import { installFakeApi } from './fakeApi';

type Win = {
	__update: {
		check: object;
		installs?: number;
		finish(result: object): void;
		progress(done: number): void;
	};
	__extensions: Record<string, { manifest: { version: string } }>;
};

const NEW = { ok: true, found: { version: '9.1.0', notes: 'Sync by itself.' } };

/** The app on a host that can update itself; `check` is what it finds. */
async function open(page: Page, check: object = NEW) {
	await page.addInitScript((c) => void Object.assign(window, { __update: { check: c } }), check);
	await page.addInitScript(installFakeApi);
	await page.goto('/');
}
const strip = (page: Page) => page.locator('.strip');

test('a new version shows a strip that covers nothing; one press installs it', async ({ page }) => {
	await open(page);
	await expect(strip(page)).toContainText('fr5a 9.1.0 is ready', { timeout: 10_000 });
	// Under the title bar, above the rest, in every layout.
	const at = (await strip(page).boundingBox())!;
	const body = (await page.locator('.stage').boundingBox())!;
	expect(body.y).toBeGreaterThanOrEqual(at.y + at.height - 1);
	expect(body.y + body.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);

	await strip(page).getByRole('button', { name: 'Update' }).click();
	await expect(strip(page)).toContainText('Getting fr5a 9.1.0…');
	await page.evaluate(() => (window as unknown as Win).__update.progress(0.43));
	await expect(strip(page)).toContainText('Getting fr5a 9.1.0… 43%');
	await page.evaluate(() => (window as unknown as Win).__update.progress(1));
	await expect(strip(page)).toContainText('Installing fr5a 9.1.0…');
	// The password dialog was closed: no error, and it can be pressed again.
	await page.evaluate(() => (window as unknown as Win).__update.finish({ ok: false, error: null }));
	await expect(strip(page).getByRole('button', { name: 'Update' })).toBeVisible();
	await expect(page.locator('.notice')).toHaveCount(0);

	await strip(page).getByRole('button', { name: 'Update' }).click();
	await page.evaluate(() =>
		(window as unknown as Win).__update.finish({ ok: false, error: 'The download broke off.' })
	);
	await expect(page.locator('.notice.error')).toContainText('The download broke off.');
	expect(await page.evaluate(() => (window as unknown as Win).__update.installs)).toBe(2);
});

test.describe('once is enough', () => {
	test.skip(({ viewport }) => viewport?.width !== 1280, 'once is enough');

	test('a closed strip stays closed; Settings still offers the version', async ({ browser }) => {
		const page = await desktopPage(browser);
		await open(page);
		await strip(page).getByRole('button', { name: 'Not now' }).click({ timeout: 10_000 });
		await expect(strip(page)).toHaveCount(0);

		await page.keyboard.press('Control+,');
		const group = page.getByRole('region', { name: 'Updates' });
		await expect(group).toContainText('fr5a 9.1.0 is ready');
		await expect(group).toContainText('Sync by itself.');
		await group.getByRole('button', { name: 'Update' }).click();
		await expect(group).toContainText('Getting fr5a 9.1.0…');
		// Asked for again, so the strip says how far it is.
		await expect(strip(page)).toContainText('Getting fr5a 9.1.0…');
	});

	test('Check now says it is up to date, or why it could not tell', async ({ browser }) => {
		const page = await desktopPage(browser);
		await open(page, { ok: false, error: 'Can’t reach the updates.' });
		await page.keyboard.press('Control+,');
		const group = page.getByRole('region', { name: 'Updates' });
		await group.getByRole('button', { name: 'Check now' }).click();
		await expect(group).toContainText('Can’t reach the updates.');
		await expect(page.locator('.notice')).toHaveCount(0);
		await page.evaluate(
			() => ((window as unknown as Win).__update.check = { ok: true, found: null })
		);
		await group.getByRole('button', { name: 'Check now' }).click();
		await expect(group).toContainText('Up to date.');
	});

	test('switched off, it never looks by itself', async ({ browser }) => {
		const page = await desktopPage(browser);
		await open(page);
		await page.keyboard.press('Control+,');
		await page.getByRole('switch', { name: 'Look for updates by itself' }).click();
		await page.waitForTimeout(5_000);
		await expect(strip(page)).toHaveCount(0);
	});

	const helloTab = (page: Page) =>
		page.getByRole('group', { name: 'Views' }).getByRole('button', { name: 'Hello' });
	/** Hello 1.0.0 installed, and `folder` on the web. */
	async function withHello(page: Page, folder: Record<string, string>) {
		await page.addInitScript(
			([pkg, files]) => void Object.assign(window, { __fakeInstalled: [pkg], __official: files }),
			[helloPackage(), folder] as const
		);
		await page.addInitScript(installFakeApi);
		await page.goto('/');
		await expect(helloTab(page)).toBeVisible();
	}
	const version = (page: Page) =>
		page.evaluate(() => (window as unknown as Win).__extensions.hello.manifest.version);

	test('an extension updates by itself, without a word', async ({ browser }) => {
		const page = await desktopPage(browser);
		await withHello(page, await officialFolder('1.1.0'));
		await expect.poll(() => version(page), { timeout: 10_000 }).toBe('1.1.0');
		await expect(page.locator('.notice')).toHaveCount(0);
		await expect(helloTab(page)).toBeVisible();
	});

	test('an extension on screen, or one that wants more permissions, waits', async ({ browser }) => {
		const [open, asks] = await Promise.all([desktopPage(browser), desktopPage(browser)]);
		await withHello(open, await officialFolder('1.1.0'));
		await open.getByRole('group', { name: 'Views' }).getByRole('button', { name: 'Hello' }).click();
		const more = { manifest: { permissions: ['network'] } };
		await withHello(asks, await officialFolder('1.1.0', more));
		await asks.waitForTimeout(6_000);
		expect(await version(open)).toBe('1.0.0');
		expect(await version(asks)).toBe('1.0.0');
	});

	test('an update that does not load is put back', async ({ browser }) => {
		const page = await desktopPage(browser);
		const main = helloPackage().manifest.main as string;
		await withHello(
			page,
			await officialFolder('1.1.0', { files: { [main]: 'throw Error("no")' } })
		);
		await expect
			.poll(
				() =>
					page.evaluate(() =>
						(window as unknown as { api: { getState(k: string): Promise<unknown> } }).api.getState(
							'ext'
						)
					),
				{ timeout: 10_000 }
			)
			.toMatchObject({ '.failedUpdates': { hello: '1.1.0' } });
		expect(await version(page)).toBe('1.0.0');
		await expect(helloTab(page)).toBeVisible();
	});
});
