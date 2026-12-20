import { expect, type Page } from '@playwright/test';
import { installFakeHost } from './fakeHost';

export interface FakeSeed {
	files?: Record<string, string>;
	state?: Record<string, unknown>;
	secrets?: Record<string, string>;
	platform?: string;
	spaces?: boolean;
	installedExtensions?: unknown[];
}

/** Boot the app against the in-memory fake host with optional initial seed. */
export async function bootFake(page: Page, seed: FakeSeed = {}): Promise<void> {
	if (
		seed.spaces ||
		seed.files ||
		seed.state ||
		seed.secrets ||
		seed.platform ||
		seed.installedExtensions
	) {
		await page.addInitScript((s: FakeSeed) => {
			const w = window as unknown as Record<string, unknown>;
			if (s.spaces) w.__fakeSpaces = true;
			if (s.installedExtensions) w.__fakeInstalled = s.installedExtensions;
			w.__fakeSeed = {
				files: s.files,
				state: s.state,
				secrets: s.secrets,
				platform: s.platform
			};
		}, seed);
	}
	await page.addInitScript(installFakeHost);
	await page.goto('/');
	await expect(page.locator('.body[data-layout]')).toBeVisible();
}

/** Collects uncaught page errors, console errors, and CSP violations. */
export function collectErrors(page: Page, allow: RegExp[] = []): { check(): void } {
	const errors: string[] = [];
	const push = (msg: string) => {
		if (!allow.some((re) => re.test(msg))) errors.push(msg);
	};
	page.on('pageerror', (err) => push(`pageerror: ${err.message}`));
	page.on('console', (msg) => {
		if (msg.type() !== 'error') return;
		const txt = msg.text();
		if (txt.includes('https://models.dev/')) return;
		push(`console: ${txt}`);
	});
	return { check: () => expect(errors).toEqual([]) };
}

/** Editor content as newline-joined Markdown lines. */
export const editorText = (page: Page) =>
	page.evaluate(() =>
		[...document.querySelectorAll('.ProseMirror p')].map((p) => p.textContent ?? '').join('\n')
	);

/** Two animation frames so ProseMirror selectionchange tasks settle. */
export const settleFrames = (page: Page) =>
	page.evaluate(
		() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
	);

export const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Notes' });
export const list = (page: Page) => page.locator('.list-wrap');
export const editorPane = (page: Page) => page.locator('.editor-pane');
export const pm = (page: Page) => page.locator('.ProseMirror');
export const layoutOf = (page: Page) => page.locator('.body').getAttribute('data-layout');
