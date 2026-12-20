import { expect, test } from '@playwright/test';
import { bootFake, collectErrors, editorText, list, pm, sidebar } from '../lib/helpers';

test.describe('@notes core note workflows', () => {
	test('@notes create, edit, filter by folder, search, trash and restore', async ({ page }) => {
		const errors = collectErrors(page);
		await bootFake(page);
		await expect(page.locator('.body')).toHaveAttribute('data-layout', 'desktop');

		// Filter to Work folder and open seeded note.
		await sidebar(page)
			.getByRole('button', { name: /^Work \d+$/ })
			.click();
		await expect(list(page).getByText('Plan', { exact: true })).toBeVisible();
		await expect(list(page).getByText('Hello', { exact: true })).toHaveCount(0);
		await list(page).getByText('Plan', { exact: true }).click();
		await expect(pm(page)).toContainText('first line');

		// Create a new note: draft materializes as a file without remounting the editor.
		await list(page).getByRole('button', { name: 'New note' }).click();
		await expect(pm(page)).toHaveAttribute('contenteditable', 'true');
		await page.keyboard.type('Sprint notes');
		await page.keyboard.press('Enter');
		await page.keyboard.type('Ship fast e2e');
		await expect(list(page).getByText('Sprint notes', { exact: true })).toBeVisible();
		await expect.poll(() => editorText(page)).toContain('Ship fast e2e');

		// Search finds the new note under All Notes.
		await sidebar(page)
			.getByRole('button', { name: /^All Notes/ })
			.click();
		const search = list(page).getByLabel('Search notes');
		await search.fill('Sprint');
		await expect(list(page).getByText('Sprint notes', { exact: true })).toBeVisible();
		await expect(list(page).getByText('Hello', { exact: true })).toHaveCount(0);
		await search.fill('');

		// Trash view shows seeded trashed note and can restore it via context menu.
		await sidebar(page)
			.getByRole('button', { name: /^Trash/ })
			.click();
		await expect(list(page).getByText('Old', { exact: true })).toBeVisible();
		await list(page).getByText('Old', { exact: true }).click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Restore', exact: true }).click();
		await sidebar(page)
			.getByRole('button', { name: /^All Notes/ })
			.click();
		await expect(list(page).getByText('Old', { exact: true })).toBeVisible();

		errors.check();
	});
});
