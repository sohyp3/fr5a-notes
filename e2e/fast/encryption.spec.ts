import { expect, test, type Page } from '@playwright/test';
import { bootFake, list, sidebar } from '../lib/helpers';
import { closeSettings, openSection } from '../lib/settings';

type Notes = {
	listNotes(): Promise<{ id: string }[]>;
	readNote(id: string): Promise<string>;
	writeNote(id: string, text: string): Promise<unknown>;
};

const noteIds = (page: Page) =>
	page.evaluate(async () =>
		(await (window as unknown as { api: Notes }).api.listNotes()).map((n) => n.id)
	);
const readNote = (page: Page, id: string) =>
	page.evaluate((id) => (window as unknown as { api: Notes }).api.readNote(id), id);

test('@notes @encryption "Encrypt all notes" encrypts every note now and every new one', async ({
	page
}) => {
	// Making a key and encrypting is slow on a cold start.
	test.setTimeout(40_000);
	await bootFake(page);
	const PGP = '-----BEGIN PGP MESSAGE-----';
	await page.evaluate(async () => {
		await (window as unknown as { api: Notes }).api.writeNote('Work/table.csv', 'a,b\n1,2\n');
	});
	await page.getByRole('button', { name: 'Settings', exact: true }).click();
	await openSection(page, 'Encryption');
	await page.getByRole('switch', { name: 'Encrypt notes' }).click();
	await page.getByLabel('Passphrase', { exact: true }).fill('correct horse');
	await page.getByLabel('Repeat passphrase').fill('correct horse');
	await page.getByRole('button', { name: 'Create key' }).click();
	await expect(page.getByText('Unlocked', { exact: true })).toBeVisible();

	// Nothing happens until it's confirmed.
	const all = page.getByRole('button', { name: 'Encrypt all…' });
	const dialog = page.getByRole('alertdialog');
	await all.click();
	await expect(dialog).toContainText('copy the key somewhere safe first');
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	expect(await readNote(page, 'hello.md')).toBe('# Hello\n\nworld');
	const fresh = page.getByRole('switch', { name: 'Encrypt new notes' });
	await expect(fresh).toHaveAttribute('aria-checked', 'false');

	await all.click();
	await dialog.getByRole('button', { name: 'Encrypt all' }).click();
	await expect(all).toHaveCount(0);
	await expect(fresh).toHaveAttribute('aria-checked', 'true');
	for (const id of await noteIds(page))
		if (id.endsWith('.csv')) expect(await readNote(page, id)).toContain('1,2');
		else expect(await readNote(page, id), id).toContain(PGP);
	await closeSettings(page);

	// Still readable here, and a new note outside any folder starts encrypted.
	await sidebar(page)
		.getByRole('button', { name: /^All Notes/ })
		.click();
	await list(page).getByText('Hello', { exact: true }).click();
	await expect(page.locator('.ProseMirror')).toContainText('world');
	await list(page).getByRole('button', { name: 'New note' }).click();
	await expect(page.locator('.editor-head')).toContainText('Encrypted');
	await expect(page.locator('.ProseMirror')).toBeFocused();
	await page.keyboard.type('Brand new');
	const newId = async () => (await noteIds(page)).find((id) => id.startsWith('Brand'));
	await expect.poll(newId).toBeTruthy();
	expect(await readNote(page, (await newId())!)).toContain(PGP);
});
