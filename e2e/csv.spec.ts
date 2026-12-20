import { expect, test, type Page } from '@playwright/test';
import { installFakeApi } from './fakeApi';

type Meta = { id: string; title: string; snippet: string };
type FakeApi = {
	listNotes(): Promise<Meta[]>;
	readNote(id: string): Promise<string>;
	writeNote(id: string, content: string, expect?: string): Promise<unknown>;
};

const CSV = '1,Apples\n2,Pears\n=SUM(A1:A2),Total\n';

/** The fake store gets `data.csv` (its text lives on `window.__csv`). */
async function installCsvApi(page: Page): Promise<void> {
	await page.addInitScript(installFakeApi);
	await page.addInitScript((csv) => {
		const w = window as unknown as { api: FakeApi; __csv: string };
		w.__csv = csv;
		const { listNotes, readNote, writeNote } = w.api;
		w.api.listNotes = async () => [
			...(await listNotes.call(w.api)),
			{
				id: 'data.csv',
				absPath: '/notes/data.csv',
				title: 'data',
				snippet: '1 · Apples',
				mtime: 2,
				tags: [],
				pinned: false,
				locked: false,
				aiLocal: false,
				encrypted: false
			} as Meta
		];
		w.api.readNote = async (id) => (id === 'data.csv' ? w.__csv : readNote.call(w.api, id));
		w.api.writeNote = async (id, content, expect) => {
			if (id !== 'data.csv') return writeNote.call(w.api, id, content, expect);
			if (expect !== undefined && expect !== w.__csv && content !== w.__csv) return w.__csv;
			w.__csv = content;
			return null;
		};
	}, CSV);
	await page.goto('/');
}

const fileText = (page: Page) =>
	page.evaluate(() => (window as unknown as { __csv: string }).__csv);
const cell = (page: Page, x: number, y: number) =>
	page.locator(`.jss_worksheet td[data-x="${x}"][data-y="${y}"]`);

/** CSP reports (an eval would log one) collected from the page. */
function watchCsp(page: Page): string[] {
	const seen: string[] = [];
	const hit = (t: string) => /Content Security Policy|unsafe-eval/i.test(t) && seen.push(t);
	page.on('console', (m) => hit(m.text()));
	page.on('pageerror', (e) => hit(e.message));
	return seen;
}

/** Grid tab of data.csv: cells, a formula kept as text, an edit written back as CSV text. */
async function checkGrid(page: Page, csp: string[]): Promise<void> {
	const tab = page.getByRole('button', { name: 'Grid', exact: true });
	await expect(tab).toBeVisible();
	await tab.click();
	const grid = page.getByRole('region', { name: 'Grid' });
	await expect(cell(page, 1, 0)).toHaveText('Apples');
	await expect(cell(page, 0, 1)).toHaveText('2');
	// Formulas are never evaluated (no eval under the CSP): shown and kept as text.
	await expect(cell(page, 0, 2)).toHaveText('=SUM(A1:A2)');
	expect(await fileText(page)).toBe(CSV);

	// Edit a cell: the file text changes (the formula stays as is), after the debounced save.
	await cell(page, 1, 1).dblclick();
	const editor = grid.locator('.jss_worksheet .editor input, .jss_worksheet .editor textarea');
	await expect(editor).toBeVisible();
	await editor.fill('Plums');
	await editor.press('Enter');
	await expect(cell(page, 1, 1)).toHaveText('Plums');
	await expect.poll(() => fileText(page)).toBe('1,Apples\n2,Plums\n=SUM(A1:A2),Total\n');

	// Typing a formula keeps its text too.
	await cell(page, 1, 2).dblclick();
	await editor.fill('=A1*2');
	// Enter on the last row would add a row: commit by selecting another cell.
	await cell(page, 0, 0).click();
	await expect(cell(page, 1, 2)).toHaveText('=A1*2');
	await expect.poll(() => fileText(page)).toBe('1,Apples\n2,Plums\n=SUM(A1:A2),=A1*2\n');

	// Add a row (no selection after Enter moves on: after it, or at the end).
	await grid.getByRole('button', { name: 'Add row' }).click();
	await expect.poll(async () => (await fileText(page)).split('\n').length).toBe(5);
	expect(await fileText(page)).toContain('\n,\n');

	// Back to the note: the editor shows the same text.
	await page.getByRole('button', { name: 'Note', exact: true }).click();
	await expect(page.locator('.ProseMirror')).toContainText('2,Plums');
	expect(csp).toEqual([]);
}

test('desktop: a .csv note is listed and opens in a Grid tab', async ({ browser }, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'one desktop run is enough');
	const ctx = await browser.newContext({
		viewport: { width: 1440, height: 900 },
		isMobile: false,
		hasTouch: false
	});
	const page = await ctx.newPage();
	const csp = watchCsp(page);
	await installCsvApi(page);
	await expect(page.locator('.body[data-layout="desktop"]')).toBeVisible();
	await page.getByRole('button', { name: /^All Notes/ }).click();
	await page.getByText('data', { exact: true }).first().click();
	await expect(page.locator('.ProseMirror')).toContainText('=SUM(A1:A2),Total');
	await checkGrid(page, csp);
	await ctx.close();
});

test('desktop: a row added elsewhere shows in the grid, and the next edit keeps it', async ({
	browser
}, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'one desktop run is enough');
	const ctx = await browser.newContext({
		viewport: { width: 1440, height: 900 },
		isMobile: false,
		hasTouch: false
	});
	const page = await ctx.newPage();
	await installCsvApi(page);
	await page.getByRole('button', { name: /^All Notes/ }).click();
	await page.getByText('data', { exact: true }).first().click();
	await page.getByRole('button', { name: 'Grid', exact: true }).click();
	await expect(cell(page, 1, 0)).toHaveText('Apples');
	await page.evaluate(() => {
		const w = window as unknown as { __csv: string; __syncHarness: { done(): void } };
		w.__csv += '4,Figs\n';
		w.__syncHarness.done();
	});
	await expect(cell(page, 1, 3)).toHaveText('Figs');

	await cell(page, 1, 1).dblclick();
	const editor = page.locator('.jss_worksheet .editor input, .jss_worksheet .editor textarea');
	await editor.fill('Plums');
	await editor.press('Enter');
	await expect.poll(() => fileText(page)).toBe('1,Apples\n2,Plums\n=SUM(A1:A2),Total\n4,Figs\n');
	await ctx.close();
});

test('phone: the Grid tab shows and edits the CSV', async ({ page }, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'phone layout only');
	const csp = watchCsp(page);
	await installCsvApi(page);
	await expect(page.locator('.body[data-layout="phone"]')).toBeVisible();
	await page
		.locator('.sidebar-wrap')
		.getByRole('button', { name: /^All Notes/ })
		.tap();
	await page.locator('.list-wrap').getByText('data', { exact: true }).tap();
	await expect(page.locator('.ProseMirror')).toContainText('=SUM(A1:A2),Total');
	await checkGrid(page, csp);
});
