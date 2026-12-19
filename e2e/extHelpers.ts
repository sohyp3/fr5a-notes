import { closeSettings } from './settingsHelpers';
import { expect, type Browser, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as pgp from 'openpgp';

const fixture = (name: string) =>
	readFileSync(resolve(import.meta.dirname, 'fixtures', name), 'utf8');

interface Pkg {
	manifest: Record<string, unknown>;
	files: Record<string, string>;
}
export const helloPackage = (): Pkg => JSON.parse(fixture('hello.fr5ax')) as Pkg;

/** The official extensions' web folder with one version of Hello in it, signed with the test key. */
export async function officialFolder(
	version: string,
	change: { manifest?: object; files?: Record<string, string> } = {}
): Promise<Record<string, string>> {
	const hello = helloPackage();
	const pkg = JSON.stringify({
		...hello,
		manifest: { ...hello.manifest, version, ...change.manifest },
		files: { ...hello.files, ...change.files }
	});
	const url = `hello-${version}.fr5ax`;
	const sha256 = createHash('sha256').update(pkg).digest('hex');
	const entry = { id: 'hello', name: 'Hello', version, api: 1, description: 'Says hello', url };
	const index = JSON.stringify({ schema: 1, extensions: [{ ...entry, sha256 }] });
	// Made for these tests; nothing real is signed with it.
	const armoredKey = fixture('update-key.test-private.asc');
	const signature = await pgp.sign({
		message: await pgp.createMessage({ binary: new TextEncoder().encode(index) }),
		signingKeys: await pgp.readPrivateKey({ armoredKey }),
		detached: true
	});
	return { 'index.json': index, 'index.json.asc': signature as string, [url]: pkg };
}

export async function desktopPage(browser: Browser): Promise<Page> {
	const ctx = await browser.newContext({
		viewport: { width: 1440, height: 900 },
		isMobile: false,
		hasTouch: false
	});
	return ctx.newPage();
}

export const layoutOf = (page: Page) => page.locator('.body').getAttribute('data-layout');

export async function openExtensionsSettings(page: Page, kind: 'phone' | 'desktop'): Promise<void> {
	if (kind === 'phone') {
		await page.getByRole('button', { name: 'More' }).click();
		await page.getByRole('menuitem', { name: 'Settings' }).click();
	} else {
		await page.keyboard.press('Control+,');
	}
	const settings = page.locator('.view-overlay .settings');
	await expect(settings).toBeVisible();
	const nav = settings.getByRole('navigation', { name: 'Settings sections' });
	if (await nav.isVisible()) {
		await nav.getByRole('button', { name: /Extensions/ }).click();
	}
	await expect(settings.getByRole('button', { name: 'Install from file…' })).toBeVisible();
}

export async function installExtensionFile(
	page: Page,
	kind: 'phone' | 'desktop',
	filePath: string,
	name: string
): Promise<void> {
	await openExtensionsSettings(page, kind);
	const settings = page.locator('.view-overlay .settings');
	await settings.locator('input[type="file"]').setInputFiles(filePath);
	const dialog = page.getByRole('alertdialog');
	await expect(dialog).toBeVisible();
	await dialog.getByRole('button', { name: 'Install', exact: true }).click();
	await expect(dialog).toHaveCount(0);
	await expect(settings).toContainText(name);
	await closeSettings(page);
	await expect(settings).toHaveCount(0);
}
