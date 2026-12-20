import { expect, test } from '@playwright/test';
import {
	bootFake,
	collectErrors,
	editorText,
	list,
	pm,
	settleFrames,
	sidebar
} from '../lib/helpers';

test.describe('@editor markdown, tasks, tags, highlights and find', () => {
	test('@editor @tasks checkboxes toggle and keyboard shortcuts work', async ({ page }) => {
		const errors = collectErrors(page);
		await bootFake(page, {
			files: { 'hello.md': '# Hello\n\n- [ ] milk\n- [x] eggs' }
		});
		await sidebar(page)
			.getByRole('button', { name: /^All Notes/ })
			.click();
		await list(page).getByText('Hello', { exact: true }).click();

		const boxes = page.locator('.md-task-box');
		await expect(boxes).toHaveCount(2);
		await expect(boxes.nth(0)).toHaveAttribute('aria-checked', 'false');
		await expect(boxes.nth(1)).toHaveAttribute('aria-checked', 'true');

		await boxes.nth(0).click();
		await expect.poll(() => editorText(page)).toContain('- [x] milk');
		await boxes.nth(0).click();
		await expect.poll(() => editorText(page)).toContain('- [ ] milk');

		await page.keyboard.press('Control+End');
		await page.keyboard.press('Enter');
		await page.keyboard.type('bread');
		await expect.poll(() => editorText(page)).toContain('- [x] eggs\n- [ ] bread');
		await page.keyboard.press('Control+Enter');
		await expect.poll(() => editorText(page)).toContain('- [x] bread');
		await page.keyboard.press('Enter');
		await page.keyboard.press('Enter');
		await page.keyboard.type('after');
		await expect.poll(() => editorText(page)).toContain('- [x] bread\nafter');

		await page.keyboard.press('Control+Shift+T');
		await expect.poll(() => editorText(page)).toContain('\n- [ ] after');
		await page.keyboard.press('End');
		for (let i = 0; i < 'after'.length; i++) await page.keyboard.press('ArrowLeft');
		await settleFrames(page);
		await page.keyboard.press('Backspace');
		await expect.poll(() => editorText(page)).toContain('\n- after');

		errors.check();
	});

	test('@editor @tags tag filter isolates tagged notes and survives narrow viewport', async ({
		page
	}) => {
		const errors = collectErrors(page);
		await bootFake(page, {
			files: { 'hello.md': '# Hello\n\nworld #focus' }
		});
		await sidebar(page)
			.locator('.tag-row')
			.getByRole('button', { name: /#\s*focus/ })
			.click();
		await expect(list(page)).toContainText('Hello');
		await expect(list(page)).not.toContainText('Plan');

		await page.setViewportSize({ width: 700, height: 800 });
		await expect(list(page)).toContainText('Hello');
		await page.getByRole('button', { name: 'Toggle sidebar' }).click();
		await expect(sidebar(page)).toBeVisible();
		await page.getByRole('button', { name: 'Toggle note list' }).click();
		await expect(list(page)).toContainText('#focus');

		errors.check();
	});

	test('@editor highlights and in-note find strip', async ({ page }) => {
		const errors = collectErrors(page);
		await bootFake(page, {
			files: { 'hello.md': '# Hello\n\nalpha beta alpha' }
		});
		await sidebar(page)
			.getByRole('button', { name: /^All Notes/ })
			.click();
		await list(page).getByText('Hello', { exact: true }).click();
		await pm(page).getByText('alpha beta alpha').click();

		// Highlight current line with Mod+Shift+H.
		await page.keyboard.press('Control+Shift+H');
		await expect(page.locator('.ProseMirror .md-mark').first()).toBeVisible();

		// In-note find highlights matches.
		await page.keyboard.press('Control+f');
		const findInput = page.getByLabel('Find text');
		await expect(findInput).toBeVisible();
		await findInput.fill('alpha');
		await expect(page.locator('.note-search-hit')).toHaveCount(2);
		await page.keyboard.press('Escape');

		errors.check();
	});
});
