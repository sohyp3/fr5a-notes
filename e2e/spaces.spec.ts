import { expect, test } from '@playwright/test';
import { installFakeApi } from './fakeApi';
import { openSection } from './settingsHelpers';

/** What the open app shows of spaces (docs/extensions.md); only extensions switch them. */

test.skip(({ viewport }) => viewport?.width !== 1280, 'the three-pane layout is enough');

interface Api {
	openSpace(id: string | null): Promise<void>;
	pickWorkspace(): Promise<string | null>;
}

test('another space shows none of the default one’s notes, and they come back', async ({
	page
}) => {
	await page.addInitScript(
		() => void ((window as unknown as { __fakeSpaces: boolean }).__fakeSpaces = true)
	);
	await page.addInitScript(installFakeApi);
	await page.goto('/');
	const list = page.locator('.list-wrap');
	await expect(list.getByText('Plan', { exact: true })).toBeVisible();
	const open = (id: string | null) =>
		page.evaluate(
			(id) => void (window as unknown as { api: Api }).api.openSpace(id).catch(() => {}),
			id
		);
	await Promise.all([page.waitForEvent('load'), open('a')]);
	await expect(list).toBeVisible();
	await expect(page.getByText('Plan', { exact: true })).toHaveCount(0);
	await Promise.all([page.waitForEvent('load'), open(null)]);
	await expect(list.getByText('Plan', { exact: true })).toBeVisible();
});

test('a folder another space uses: the reason shows and nothing closes', async ({ page }) => {
	await page.addInitScript(installFakeApi);
	await page.addInitScript(() => {
		(window as unknown as { api: Api }).api.pickWorkspace = async () => {
			throw new Error('Another account on this computer uses this folder. Pick a different one.');
		};
	});
	await page.goto('/');
	await page.keyboard.press('Control+,');
	await openSection(page, 'Folders & storage');
	await page.getByRole('button', { name: 'Change…' }).click();
	await expect(
		page.getByText('Another account on this computer uses this folder. Pick a different one.')
	).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(page.locator('.list-wrap').getByText('Plan', { exact: true })).toBeVisible();
});
