import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { desktopPage, installExtensionFile, layoutOf } from './extHelpers';
import { installFakeApi } from './fakeApi';

const moneyPkgPath = resolve(import.meta.dirname, '../out/ext/money.fr5ax');

function loadBuiltMoneyPkg(): unknown {
	return JSON.parse(readFileSync(moneyPkgPath, 'utf8'));
}

const SEEDED_LOG = [
	'<!-- fr5a-money: 1 -->',
	'# Money log · Seed',
	'',
	'- 2026-01-01T10:00:00.000Z book book {"currency":"USD"}',
	'- 2026-01-01T10:00:01.000Z account a-cash {"currency":"USD","kind":"asset","name":"Cash","opening":"100.00"}',
	'- 2026-01-01T10:00:02.000Z account a-bank {"currency":"USD","kind":"asset","name":"Bank","opening":"500.00"}',
	'- 2026-01-01T10:00:03.000Z account a-card {"currency":"USD","kind":"liability","name":"Credit card","opening":"0.00"}',
	'- 2026-01-01T10:00:04.000Z category c-groc {"kind":"expense","name":"Groceries"}',
	'- 2026-01-01T10:00:05.000Z category c-eat {"kind":"expense","name":"Eating out"}',
	'- 2026-01-01T10:00:06.000Z category c-sal {"kind":"income","name":"Salary"}',
	'- 2026-01-01T10:00:07.000Z preset p-coffee {"amount":"3.50","from":"a-cash","name":"Coffee","note":"Morning coffee","sign":"-","to":"c-eat"}',
	'- 2026-01-01T10:00:08.000Z preset p-lunch {"from":"a-cash","name":"Lunch","sign":"-","to":"c-eat"}',
	''
].join('\n');

async function bootWithSeededMoney(page: Page): Promise<void> {
	const pkg = loadBuiltMoneyPkg();
	await page.addInitScript(installFakeApi);
	await page.addInitScript(
		({ moneyPkg, logText }) => {
			(window as unknown as { __fakeInstalled: unknown[] }).__fakeInstalled = [moneyPkg];
			const api = (
				window as unknown as {
					api: {
						createNote(title: string, folder: string, content: string): Promise<unknown>;
					};
				}
			).api;
			void api.createNote('log-seed', 'Money/Personal', logText);
		},
		{ moneyPkg: pkg, logText: SEEDED_LOG }
	);
	await page.goto('/');
	const views = page.getByRole('group', { name: 'Views' });
	await expect(views.getByRole('button', { name: 'Money' })).toBeVisible();
	await views.getByRole('button', { name: 'Money' }).click();
	await expect(page.locator('.primary-view[data-view="ext.money.money"]')).toBeVisible();
}

async function readDeviceLogLines(page: Page): Promise<string[]> {
	return page.evaluate(async () => {
		const api = (
			window as unknown as {
				api: {
					listNotes(): Promise<{ id: string }[]>;
					readNote(id: string): Promise<string>;
				};
			}
		).api;
		const notes = await api.listNotes();
		const deviceLog = notes.find(
			(n) =>
				/^Money\/Personal\/log-[0-9a-z]{4}\.md$/.test(n.id) && n.id !== 'Money/Personal/log-seed.md'
		);
		if (!deviceLog) return [];
		const text = await api.readNote(deviceLog.id);
		return text.split('\n').filter((line) => line.startsWith('- '));
	});
}

for (const kind of ['phone', 'desktop'] as const) {
	test(`${kind}: installing built money.fr5ax creates a book hidden from the sidebar`, async ({
		page: phonePage,
		browser
	}, info) => {
		test.skip(info.project.name !== 'phone 390x844', 'one run per layout is enough');
		const page = kind === 'phone' ? phonePage : await desktopPage(browser);
		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		await page.addInitScript(installFakeApi);
		await page.goto('/');
		expect(await layoutOf(page)).toBe(kind);

		await installExtensionFile(page, kind, moneyPkgPath, 'Money');

		const views = page.getByRole('group', { name: 'Views' });
		await expect(views.getByRole('button', { name: 'Money' })).toBeVisible();

		await views.getByRole('button', { name: 'Money' }).click();
		const view = page.locator('.primary-view[data-view="ext.money.money"]');
		await expect(view).toBeVisible();

		// Empty state shows the "Create your first book" form prefilled with "Personal" and USD.
		await expect(view.getByRole('heading', { name: 'Create your first book' })).toBeVisible();
		await expect(view.getByLabel('Book name')).toHaveValue('Personal');
		await expect(view.getByLabel('Currency')).toHaveValue('USD');
		await expect(view).toContainText('Hiding from AI also encrypts the book.');

		// Creating the book opens it with the default accounts.
		await view.getByRole('button', { name: 'Create book' }).click();
		await expect(view.getByRole('heading', { name: 'Personal' })).toBeVisible();
		await expect(view).toContainText('Cash');
		await expect(view).toContainText('Bank');
		await expect(view).toContainText('Credit card');

		// Creating a second book shows the book switcher and lets the user switch between books.
		await view.getByRole('button', { name: 'New book' }).click();
		await view.getByLabel('Book name').fill('Business');
		await view.getByLabel('Currency').selectOption('EUR');
		await view.getByRole('button', { name: 'Create book' }).click();
		const switcher = view.getByRole('combobox', { name: 'Book' });
		await expect(switcher).toHaveValue('Business');
		await expect(view).toContainText('EUR');
		await switcher.selectOption('Personal');
		await expect(switcher).toHaveValue('Personal');
		await expect(view).toContainText('USD');

		// The log notes `Money/Personal/log-*.md` and `Money/Business/log-*.md` exist in the fake host.
		const notes = await page.evaluate(() =>
			(window as unknown as { api: { listNotes(): Promise<{ id: string }[]> } }).api.listNotes()
		);
		const moneyLog = notes.find((n) => /^Money\/Personal\/log-[0-9a-z]{4}\.md$/.test(n.id));
		const businessLog = notes.find((n) => /^Money\/Business\/log-[0-9a-z]{4}\.md$/.test(n.id));
		expect(moneyLog).toBeDefined();
		expect(businessLog).toBeDefined();

		const logContent = await page.evaluate(
			(id) =>
				(window as unknown as { api: { readNote(p: string): Promise<string> } }).api.readNote(id),
			moneyLog!.id
		);
		expect(logContent).toContain('<!-- fr5a-money: 1 -->');
		expect(logContent).toContain('"currency":"USD"');
		expect(logContent).toContain('"name":"Groceries"');

		// Switching back to Notes confirms Money logs are absent from the sidebar and All Notes.
		await views.getByRole('button', { name: 'Notes' }).click();
		const sidebar = page.locator('.sidebar-wrap');
		await expect(sidebar.getByRole('button', { name: /^All Notes 2$/ })).toBeVisible();
		await expect(sidebar).not.toContainText('Money');
		await expect(sidebar).not.toContainText('Personal');
		await expect(sidebar).not.toContainText('Business');

		await sidebar.getByRole('button', { name: /^All Notes/ }).click();
		const list = page.locator('.list-wrap');
		await expect(list).toContainText('Hello');
		await expect(list).not.toContainText('Money log');
		expect(pageErrors).toEqual([]);
	});
}

test('desktop: keyboard-only add, one-match blur, presets, edit (same id), and delete', async ({
	browser
}, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'desktop context runs once');
	const page = await desktopPage(browser);
	const pageErrors: string[] = [];
	page.on('pageerror', (err) => pageErrors.push(err.message));

	await bootWithSeededMoney(page);
	const view = page.locator('.primary-view[data-view="ext.money.money"]');
	const accounts = view.getByRole('region', { name: 'Accounts' });
	const recent = view.getByRole('region', { name: 'Recent transactions' });

	await expect(view.getByRole('region', { name: 'Totals' })).toContainText('$600.00');
	await expect(accounts).toContainText('$100.00');

	// 1) Validation: Add button stays enabled and focuses first invalid field on empty submit.
	const amountInput = view.getByLabel('Amount');
	const toInput = view.getByLabel('To', { exact: true });
	const noteInput = view.getByLabel('Note');

	await view.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(amountInput).toBeFocused();
	await expect(view).toContainText('Amount must be greater than zero');

	// First-char '+' and '-' flip direction without entering text into Amount.
	await page.keyboard.type('+');
	await expect(view.getByRole('button', { name: 'Money in' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(amountInput).toHaveValue('');
	await page.keyboard.type('-');
	await expect(view.getByRole('button', { name: 'Money out' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(amountInput).toHaveValue('');

	// 2) Keyboard-only expense entry: type 12.5, Enter (jumps to To), gro + Tab (auto-selects Groceries),
	// Tab through Date to Note, Enter on Note -> submits and keeps form ready.
	await expect(amountInput).toBeFocused();
	await page.keyboard.type('12.5');
	await page.keyboard.press('Enter');
	await expect(toInput).toBeFocused();

	await page.keyboard.type('gro');
	await page.keyboard.press('Tab');
	await expect(toInput).toHaveValue('Groceries');

	// Walk visual tab order (Today -> Yesterday -> Date -> Note) and submit with Enter on Note.
	for (let i = 0; i < 6; i++) {
		if (await noteInput.evaluate((el) => el === document.activeElement)) break;
		await page.keyboard.press('Tab');
	}
	await expect(noteInput).toBeFocused();
	await page.keyboard.press('Enter');

	await expect(page.locator('.notice')).toContainText('Added −$12.50 · Groceries');
	await expect(accounts).toContainText('$87.50');
	await expect(view.getByRole('region', { name: 'Totals' })).toContainText('$587.50');
	await expect(recent).toContainText('Groceries');
	await expect(recent).toContainText('−$12.50');

	// Form stayed open, cleared amount/to/note, kept Cash in From, focused Amount, and offered Undo.
	await expect(amountInput).toBeFocused();
	await expect(amountInput).toHaveValue('');
	await expect(view.getByLabel('From', { exact: true })).toHaveValue('Cash');
	await expect(toInput).toHaveValue('');
	await expect(view.getByRole('button', { name: 'Undo' })).toBeVisible();

	// Log file got exactly 1 op line for the new expense.
	await expect.poll(async () => (await readDeviceLogLines(page)).length).toBe(1);
	const linesAfterAdd = await readDeviceLogLines(page);
	expect(linesAfterAdd[0]).toContain('"amount":"12.50"');
	expect(linesAfterAdd[0]).toContain('"to":"c-groc"');

	// 3) Multiple matches + blur keeps text and marks invalid; one-match-blur by clicking outside selects it.
	await amountInput.fill('3+2');
	await toInput.click();
	await toInput.fill('e');
	await view.getByRole('heading', { name: 'Personal' }).click();
	await expect(toInput).toHaveValue('e');
	await expect(toInput).toHaveAttribute('aria-invalid', 'true');

	await toInput.click();
	await toInput.fill('eat');
	await view.getByRole('heading', { name: 'Personal' }).click();
	await expect(toInput).toHaveValue('Eating out');
	await view.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(accounts).toContainText('$82.50');

	// Create '<text>' row creates a new expense category on Enter and Undo reverts the added tx.
	await amountInput.fill('2.00');
	await toInput.click();
	await toInput.fill('Parking');
	await expect(view.getByRole('option', { name: "Create 'Parking'" })).toBeVisible();
	await page.keyboard.press('Enter');
	await expect(toInput).toHaveValue('Parking');
	await view.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(accounts).toContainText('$80.50');
	await view.getByRole('button', { name: 'Undo' }).click();
	await expect(accounts).toContainText('$82.50');

	// 4) Preset tap fills fields and focuses the first empty field.
	await view.getByRole('button', { name: /Lunch/ }).click();
	await expect(amountInput).toBeFocused();
	await expect(toInput).toHaveValue('Eating out');

	await view.getByRole('button', { name: /Coffee/ }).click();
	await expect(amountInput).toHaveValue('3.50');
	await expect(view.getByLabel('From', { exact: true })).toHaveValue('Cash');
	await expect(toInput).toHaveValue('Eating out');
	await expect(noteInput).toHaveValue('Morning coffee');
	await view.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(accounts).toContainText('$79.00');
	await expect(recent).toContainText('Morning coffee');

	// Capture the added coffee tx id from the log.
	await expect
		.poll(async () => (await readDeviceLogLines(page)).some((l) => l.includes('Morning coffee')))
		.toBe(true);
	const linesAfterCoffee = await readDeviceLogLines(page);
	const coffeeAddLine = linesAfterCoffee.find((l) => l.includes('Morning coffee'))!;
	const coffeeId = coffeeAddLine.split(' ')[3];
	expect(coffeeId).toMatch(/^t-/);

	// 5) Edit changes the amount and appends an op with the SAME id; Escape cancels edit mode.
	await recent.getByRole('button', { name: /Morning coffee/ }).click();
	await expect(view.getByRole('heading', { name: 'Edit transaction' })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(view.getByRole('heading', { name: 'Edit transaction' })).toHaveCount(0);

	await recent.getByRole('button', { name: /Morning coffee/ }).click();
	await expect(amountInput).toHaveValue('3.50');
	await amountInput.fill('4.50');
	await view.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(accounts).toContainText('$78.00');
	await expect(recent.getByRole('button', { name: /Morning coffee/ })).toContainText('−$4.50');

	await expect
		.poll(
			async () =>
				(await readDeviceLogLines(page)).filter((l) => l.split(' ')[3] === coffeeId).length
		)
		.toBe(2);
	const linesAfterEdit = await readDeviceLogLines(page);
	const sameIdOps = linesAfterEdit.filter((l) => l.split(' ')[3] === coffeeId);
	expect(sameIdOps).toHaveLength(2);
	expect(sameIdOps[1]).toContain('"amount":"4.50"');

	// 6) Delete removes the transaction and appends a `del` op with the same id.
	await recent.getByRole('button', { name: /Morning coffee/ }).click();
	await view.getByRole('button', { name: 'Delete', exact: true }).click();
	const confirmDialog = page.getByRole('alertdialog');
	await expect(confirmDialog).toBeVisible();
	await confirmDialog.getByRole('button', { name: 'Delete', exact: true }).click();
	await expect(confirmDialog).toHaveCount(0);

	await expect(accounts).toContainText('$82.50');
	await expect(recent).not.toContainText('Morning coffee');
	await expect
		.poll(async () =>
			(await readDeviceLogLines(page)).some((l) => l.includes(` del ${coffeeId} {}`))
		)
		.toBe(true);

	expect(pageErrors).toEqual([]);
	await page.context().close();
});

test('phone & tablet: layout, sheet entry, preset tap, edit, and delete', async ({ page }) => {
	const pageErrors: string[] = [];
	page.on('pageerror', (err) => pageErrors.push(err.message));

	await bootWithSeededMoney(page);
	const layout = await layoutOf(page);
	const view = page.locator('.primary-view[data-view="ext.money.money"]');
	const accounts = view.getByRole('region', { name: 'Accounts' });
	const recent = view.getByRole('region', { name: 'Recent transactions' });

	const usesSheet = layout === 'phone' || layout === 'tablet';
	if (usesSheet) {
		await expect(view.getByRole('button', { name: 'Add transaction' })).toBeVisible();
		await view.getByRole('button', { name: 'Add transaction' }).click();
		await expect(view.getByRole('dialog', { name: 'Add transaction' })).toBeVisible();
	} else {
		await expect(view.getByRole('button', { name: 'Add transaction' })).toHaveCount(0);
	}

	const formScope = usesSheet
		? view.getByRole('dialog', { name: 'Add transaction' })
		: view.getByRole('region', { name: 'Add transaction' });

	// Add an expense ($14.25 Cash -> Groceries).
	await formScope.getByLabel('Amount').fill('14.25');
	if (layout === 'phone') {
		await formScope.getByRole('combobox', { name: 'To' }).click();
		const pickerDialog = view.getByRole('dialog', { name: 'To' });
		await expect(pickerDialog).toBeVisible();
		await pickerDialog.getByRole('searchbox', { name: 'Search To' }).fill('gro');
		await pickerDialog.getByRole('option', { name: 'Groceries' }).click();
		await expect(pickerDialog).toHaveCount(0);
		await expect(formScope.getByRole('combobox', { name: 'To' })).toContainText('Groceries');
	} else {
		const toBox = formScope.getByLabel('To', { exact: true });
		await toBox.click();
		await toBox.fill('gro');
		await formScope.getByRole('option', { name: 'Groceries' }).click();
		await expect(toBox).toHaveValue('Groceries');
	}

	await formScope.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.locator('.notice')).toContainText('Added −$14.25 · Groceries');

	// Form stays open for a rapid second entry via preset tap.
	await formScope.getByRole('button', { name: /Coffee/ }).click();
	await expect(formScope.getByLabel('Amount')).toHaveValue('3.50');
	await formScope.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.locator('.notice')).toContainText('Added −$3.50 · Eating out');

	if (usesSheet) {
		await formScope.getByRole('button', { name: 'Close Add transaction' }).click();
		await expect(view.getByRole('dialog', { name: 'Add transaction' })).toHaveCount(0);
	}

	// Cash: $100 - $14.25 - $3.50 = $82.25; Total: $582.25.
	await expect(accounts).toContainText('$82.25');
	await expect(view.getByRole('region', { name: 'Totals' })).toContainText('$582.25');

	// Tap a recent row to edit its amount, then save.
	await recent.getByRole('button', { name: /Morning coffee/ }).click();
	const editScope = usesSheet
		? view.getByRole('dialog', { name: 'Edit transaction' })
		: view.getByRole('region', { name: 'Edit transaction' });
	await expect(editScope).toBeVisible();
	await editScope.getByLabel('Amount').fill('5.00');
	await editScope.getByRole('button', { name: 'Save', exact: true }).click();

	if (usesSheet) {
		await expect(view.getByRole('dialog', { name: 'Edit transaction' })).toHaveCount(0);
	}
	await expect(accounts).toContainText('$80.75');
	await expect(recent.getByRole('button', { name: /Morning coffee/ })).toContainText('−$5.00');
	expect(pageErrors).toEqual([]);
});
