import { expect, test } from '@playwright/test';
import { bootFake, collectErrors, list, pm, sidebar } from '../lib/helpers';

test.describe('@csv @marp office formats', () => {
	test('@csv grid opens, keeps formula as text, edits cell, adds row with zero CSP errors', async ({
		page
	}) => {
		const errors = collectErrors(page);
		const csp: string[] = [];
		page.on('console', (m) => {
			if (/Content Security Policy|unsafe-eval/i.test(m.text())) csp.push(m.text());
		});

		await bootFake(page, {
			files: {
				'data.csv': '1,Apples\n2,Pears\n=SUM(A1:A2),Total\n'
			}
		});
		await sidebar(page)
			.getByRole('button', { name: /^All Notes/ })
			.click();
		await list(page).getByText('data', { exact: true }).click();
		await expect(pm(page)).toContainText('=SUM(A1:A2),Total');

		await page.getByRole('button', { name: 'Grid', exact: true }).click();
		const grid = page.getByRole('region', { name: 'Grid' });
		const cell = (x: number, y: number) =>
			grid.locator(`.jss_worksheet td[data-x="${x}"][data-y="${y}"]`);
		await expect(cell(1, 0)).toHaveText('Apples');
		await expect(cell(0, 2)).toHaveText('=SUM(A1:A2)');

		await cell(1, 1).dblclick();
		const editor = page.locator('.jss_worksheet .editor input, .jss_worksheet .editor textarea');
		await editor.fill('Plums');
		await editor.press('Enter');
		await expect(cell(1, 1)).toHaveText('Plums');

		await grid.getByRole('button', { name: 'Add row' }).click();
		await page.getByRole('button', { name: 'Note', exact: true }).click();
		await expect(pm(page)).toContainText('2,Plums');
		expect(csp).toEqual([]);
		errors.check();
	});

	test('@marp slides tab renders one slide at a time and navigates with keyboard', async ({
		page
	}) => {
		const errors = collectErrors(page);
		await bootFake(page, {
			files: {
				'hello.md': '---\nmarp: true\n---\n# One\n\n---\n\n# Two'
			}
		});
		await sidebar(page)
			.getByRole('button', { name: /^All Notes/ })
			.click();

		// Plain note has no Note views switcher.
		await list(page).getByText('Plan', { exact: true }).click();
		await expect(page.getByRole('navigation', { name: 'Note views' })).toHaveCount(0);

		await list(page).getByText('One', { exact: true }).click();
		await page.getByRole('button', { name: 'Slides', exact: true }).click();

		const deck = page.getByRole('region', { name: 'Slides' });
		await expect(deck.locator('.count')).toHaveText('1 / 2');
		const svgs = deck.locator('.stage svg[data-marpit-svg]');
		await expect(svgs).toHaveCount(2);
		await expect(svgs.nth(0)).toContainText('One');
		await expect(svgs.nth(1)).toBeHidden();

		await deck.getByRole('button', { name: 'Next slide' }).click();
		await expect(deck.locator('.count')).toHaveText('2 / 2');
		await expect(svgs.nth(1)).toContainText('Two');

		await page.keyboard.press('ArrowLeft');
		await expect(deck.locator('.count')).toHaveText('1 / 2');

		await page.getByRole('button', { name: 'Note', exact: true }).click();
		await expect(pm(page)).toContainText('# Two');
		errors.check();
	});
});
