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

async function bootWithSeededMoney(page: Page, extraLines: string[] = []): Promise<void> {
	const pkg = loadBuiltMoneyPkg();
	const logText = extraLines.length ? `${SEEDED_LOG}${extraLines.join('\n')}\n` : SEEDED_LOG;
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
		{ moneyPkg: pkg, logText }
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

async function readMoneyNote(page: Page, re: RegExp): Promise<string> {
	return page.evaluate(async (source) => {
		const api = (
			window as unknown as {
				api: {
					listNotes(): Promise<{ id: string }[]>;
					readNote(id: string): Promise<string>;
				};
			}
		).api;
		const pattern = new RegExp(source);
		const notes = await api.listNotes();
		const hit = notes.find((n) => pattern.test(n.id));
		return hit ? api.readNote(hit.id) : '';
	}, re.source);
}

test('desktop: manage accounts, categories, presets and book encryption', async ({
	browser
}, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'desktop context runs once');
	const page = await desktopPage(browser);
	const pageErrors: string[] = [];
	page.on('pageerror', (err) => pageErrors.push(err.message));

	await bootWithSeededMoney(page);
	const view = page.locator('.primary-view[data-view="ext.money.money"]');
	const nav = view.getByRole('navigation', { name: 'Money sections' });
	await nav.getByRole('button', { name: 'Manage' }).click();
	await expect(nav.getByRole('button', { name: 'Manage' })).toHaveAttribute('aria-current', 'page');

	const sections = view.getByRole('group', { name: 'Manage sections' });
	const list = view.getByRole('region', { name: 'Accounts' });
	const rowNames = () => list.locator('.row-name').allTextContents();
	expect(await rowNames()).toEqual(['Cash', 'Bank', 'Credit card']);

	// Add a USD account (the book's currency is the default) and a EUR account.
	await list.getByRole('button', { name: 'New account' }).click();
	let form = view.getByRole('form', { name: 'New account' });
	await expect(form.getByLabel('Currency')).toHaveValue('USD');
	await form.getByLabel('Name').fill('Checking');
	await form.getByLabel('Opening balance').fill('250');
	await form.getByRole('button', { name: 'Add account' }).click();
	await expect(list).toContainText('$250.00');
	// The saved account stays open on wide screens.
	await expect(view.getByRole('form', { name: 'Edit account' })).toBeVisible();

	await list.getByRole('button', { name: 'New account' }).click();
	form = view.getByRole('form', { name: 'New account' });
	await form.getByLabel('Name').fill('Euro wallet');
	await form.getByLabel('Currency').fill('eur');
	await form.getByLabel('Opening balance').fill('40');
	// A credit card asks what you owe instead.
	await form.getByLabel('Kind').selectOption('liability');
	await expect(form.getByLabel('Currently owe')).toHaveValue('40');
	await form.getByLabel('Kind').selectOption('asset');
	await form.getByRole('button', { name: 'Add account' }).click();
	await expect(list).toContainText('€40.00');
	expect(await rowNames()).toEqual(['Cash', 'Bank', 'Credit card', 'Checking', 'Euro wallet']);

	// Up / down ordering.
	await list.getByRole('button', { name: 'Move Euro wallet up' }).click();
	await expect.poll(rowNames).toEqual(['Cash', 'Bank', 'Credit card', 'Euro wallet', 'Checking']);
	await expect(list.getByRole('button', { name: 'Move Cash up' })).toBeDisabled();

	// Archive Bank (unused, so Delete is offered too).
	await list.getByRole('button', { name: /^Bank/ }).click();
	form = view.getByRole('form', { name: 'Edit account' });
	await expect(form.getByRole('button', { name: 'Delete' })).toBeVisible();
	await form.getByRole('button', { name: 'Archive' }).click();
	await expect(list.getByRole('button', { name: /^Bank/ })).toContainText('Archived');
	await expect(form.getByRole('button', { name: 'Unarchive' })).toBeVisible();

	// Rename a category.
	await sections.getByRole('button', { name: 'Categories' }).click();
	const cats = view.getByRole('region', { name: 'Categories' });
	await cats.getByRole('button', { name: /^Eating out/ }).click();
	form = view.getByRole('form', { name: 'Edit category' });
	await form.getByLabel('Name').fill('Restaurants');
	await form.getByRole('button', { name: 'Save' }).click();
	await expect(cats).toContainText('Restaurants');
	await expect(cats).not.toContainText('Eating out');

	// Create a preset with the fuzzy pickers and check its preview line.
	await sections.getByRole('button', { name: 'Presets' }).click();
	const presets = view.getByRole('region', { name: 'Presets' });
	await expect(presets).toContainText('Coffee · −3.50 · Cash → Restaurants');
	await presets.getByRole('button', { name: 'New preset' }).click();
	form = view.getByRole('form', { name: 'New preset' });
	await form.getByLabel('Name').fill('Bus');
	await form.getByLabel('Amount (optional)').fill('2.75');
	const fromBox = form.getByLabel('From', { exact: true });
	await fromBox.click();
	await fromBox.fill('chec');
	await form.getByRole('option', { name: /Checking/ }).click();
	const toBox = form.getByLabel('To', { exact: true });
	await toBox.click();
	await toBox.fill('gro');
	await form.getByRole('option', { name: 'Groceries' }).click();
	await expect(form.getByLabel('Preview')).toHaveText('Bus · −2.75 · Checking → Groceries');
	await form.getByRole('button', { name: 'Add preset' }).click();
	await expect(presets).toContainText('Bus · −2.75 · Checking → Groceries');

	// Back home: the preset fills the add form, and the archived account is gone from the picker.
	await nav.getByRole('button', { name: 'Home' }).click();
	const accounts = view.getByRole('region', { name: 'Accounts' });
	await expect(accounts).not.toContainText('Bank');
	await view.getByRole('button', { name: /Bus/ }).click();
	await expect(view.getByLabel('Amount')).toHaveValue('2.75');
	await expect(view.getByLabel('From', { exact: true })).toHaveValue('Checking');
	await expect(view.getByLabel('To', { exact: true })).toHaveValue('Groceries');
	await view.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.locator('.notice')).toContainText('Added −$2.75 · Groceries');
	await expect(accounts).toContainText('$247.25');

	const homeFrom = view.getByLabel('From', { exact: true });
	await homeFrom.click();
	await homeFrom.fill('');
	await expect(view.getByRole('option', { name: /Checking/ })).toBeVisible();
	await expect(view.getByRole('option', { name: /^Bank/ })).toHaveCount(0);
	await page.keyboard.press('Escape');

	// Every change went into this device's log as ops.
	const lines = await readDeviceLogLines(page);
	expect(lines.some((l) => l.includes('"name":"Restaurants"'))).toBe(true);
	expect(lines.some((l) => l.includes('"archived":true') && l.includes('"name":"Bank"'))).toBe(
		true
	);
	expect(lines.some((l) => l.includes('"order":'))).toBe(true);
	expect(lines.some((l) => / preset p-/.test(l) && l.includes('"name":"Bus"'))).toBe(true);

	// Encrypt the book: set up a key in Settings, then toggle it in Manage → Book.
	await page.keyboard.press('Control+,');
	const settings = page.locator('.view-overlay .settings');
	await settings
		.getByRole('navigation', { name: 'Settings sections' })
		.getByRole('button', { name: /Advanced/ })
		.click();
	await page.getByRole('tab', { name: 'Encryption', exact: true }).click();
	await page.getByRole('switch', { name: 'Encrypt notes' }).click();
	await page.getByLabel('Passphrase', { exact: true }).fill('correct horse');
	await page.getByLabel('Repeat passphrase').fill('correct horse');
	await page.getByRole('button', { name: 'Create key' }).click();
	await expect(page.getByText('Unlocked', { exact: true })).toBeVisible();
	await settings.getByRole('button', { name: 'Close settings' }).click();
	await expect(settings).toHaveCount(0);

	await nav.getByRole('button', { name: 'Manage' }).click();
	// Used account (Checking has the Bus transaction) locks currency so existing txs stay valid.
	await list.getByRole('button', { name: /^Checking/ }).click();
	await expect(
		view.getByRole('form', { name: 'Edit account' }).getByLabel('Currency')
	).toBeDisabled();
	await sections.getByRole('button', { name: 'Book' }).click();
	await expect(view).toContainText('Money/Personal/');
	await expect(view).toContainText('Hiding from AI also encrypts the book.');
	const encrypt = view.getByRole('checkbox', { name: /Encrypt this book/ });
	await expect(encrypt).not.toBeChecked();
	await encrypt.click();
	const dialog = page.getByRole('alertdialog');
	await dialog.getByRole('button', { name: 'Encrypt all' }).click();
	await expect(encrypt).toBeChecked();
	await expect(view.locator('.pill', { hasText: 'Encrypted' })).toBeVisible();
	await expect
		.poll(() => readMoneyNote(page, /^Money\/Personal\/log-seed\.md$/))
		.toContain('-----BEGIN PGP MESSAGE-----');

	expect(pageErrors).toEqual([]);
	await page.context().close();
});

test('phone: manage pushes and pops screens from the bottom tab bar', async ({ page }, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'phone layout only');
	const pageErrors: string[] = [];
	page.on('pageerror', (err) => pageErrors.push(err.message));

	await bootWithSeededMoney(page);
	expect(await layoutOf(page)).toBe('phone');
	const view = page.locator('.primary-view[data-view="ext.money.money"]');
	const nav = view.getByRole('navigation', { name: 'Money sections' });
	await nav.getByRole('button', { name: 'Manage' }).click();

	const list = view.getByRole('region', { name: 'Accounts' });
	await list.getByRole('button', { name: 'New account' }).click();
	await expect(list).toHaveCount(0);
	const form = view.getByRole('form', { name: 'New account' });
	await form.getByLabel('Name').fill('Savings');
	await form.getByLabel('Opening balance').fill('1000');
	await form.getByRole('button', { name: 'Add account' }).click();

	// Saving pops back to the list.
	await expect(list).toContainText('Savings');
	await expect(list).toContainText('$1,000.00');

	await list.getByRole('button', { name: /^Cash/ }).click();
	await expect(view.getByRole('form', { name: 'Edit account' })).toBeVisible();
	await view.getByRole('button', { name: 'Back', exact: true }).click();
	await expect(list).toBeVisible();

	await nav.getByRole('button', { name: 'Home' }).click();
	await expect(view.getByRole('region', { name: 'Accounts' })).toContainText('Savings');
	await expect(view.getByRole('button', { name: 'Add transaction' })).toBeVisible();
	expect(pageErrors).toEqual([]);
});

// --- Transactions viewer -----------------------------------------------------

function localDay(d: Date): string {
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Three transactions this month (newest first: a, b, c) and one last month (d). */
function viewerLines(): string[] {
	const now = new Date();
	const day = (n: number) => localDay(new Date(now.getFullYear(), now.getMonth(), n));
	const lastMonth = localDay(new Date(now.getFullYear(), now.getMonth() - 1, 15));
	const tx = (id: string, ts: string, data: Record<string, string>) =>
		`- 2026-01-02T10:00:0${ts}.000Z tx ${id} ${JSON.stringify(data)}`;
	return [
		tx('t-a', '1', {
			amount: '12.50',
			date: day(3),
			from: 'a-cash',
			note: 'Weekly shop',
			to: 'c-groc'
		}),
		tx('t-b', '2', { amount: '7.50', date: day(2), from: 'a-bank', to: 'c-groc' }),
		tx('t-c', '3', { amount: '20.00', date: day(1), from: 'a-cash', to: 'c-eat' }),
		tx('t-d', '4', { amount: '30.00', date: lastMonth, from: 'a-cash', to: 'c-groc' })
	];
}

const extFileLoads = (page: Page) =>
	page.evaluate(() => (window as unknown as { __extFileLoads?: string[] }).__extFileLoads ?? []);

test('desktop: transactions grid filters, sums, edits and deletes', async ({ browser }, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'desktop context runs once');
	const page = await desktopPage(browser);
	const pageErrors: string[] = [];
	page.on('pageerror', (err) => pageErrors.push(err.message));

	await bootWithSeededMoney(page, viewerLines());
	const view = page.locator('.primary-view[data-view="ext.money.money"]');
	// Cash: 100 − 12.50 − 20 − 30 (last month).
	await expect(view.getByRole('region', { name: 'Accounts' })).toContainText('$37.50');

	// The grid's code isn't fetched until the Transactions tab opens.
	expect(await extFileLoads(page)).toContain('money/app.js');
	expect(await extFileLoads(page)).not.toContain('money/grid.js');

	const nav = view.getByRole('navigation', { name: 'Money sections' });
	await nav.getByRole('button', { name: 'Transactions' }).click();
	const grid = view.locator('.jss_worksheet');
	await expect(grid).toBeVisible();
	expect(await extFileLoads(page)).toContain('money/grid.js');

	const footer = view.locator('footer[aria-label="Summary"]');
	await expect(footer).toContainText('3 transactions');
	await expect(footer).toContainText('Out $40.00');

	// Filter by category, then by period.
	await view.getByLabel('Filter by account or category').selectOption('c-groc');
	await expect(view.getByRole('button', { name: 'Remove filter Groceries' })).toBeVisible();
	await expect(footer).toContainText('2 transactions');
	await expect(footer).toContainText('Out $20.00');
	await view.getByLabel('Period').selectOption('last-month');
	await expect(footer).toContainText('1 transaction');
	await expect(footer).toContainText('Out $30.00');
	await view.getByLabel('Period').selectOption('month');
	await expect(footer).toContainText('2 transactions');

	// Rows are newest first: t-a, then t-b. Columns: Date, Amount, Currency, From, To, Note.
	const cell = (x: number, y: number) => grid.locator(`td[data-x="${x}"][data-y="${y}"]`);
	await expect(cell(1, 0)).toHaveText('-12.50');
	await expect(cell(4, 0)).toHaveText('Groceries');

	// Editing the amount commits a tx op and the home balance follows.
	await cell(1, 0).dblclick();
	await page.keyboard.press('Control+A');
	await page.keyboard.type('15');
	await page.keyboard.press('Enter');
	await expect(cell(1, 0)).toHaveText('-15.00');
	await expect(footer).toContainText('Out $22.50');
	await expect
		.poll(async () =>
			(await readDeviceLogLines(page)).some(
				(l) => / tx t-a /.test(l) && l.includes('"amount":"15.00"')
			)
		)
		.toBe(true);

	// Text that doesn't match exactly one account / category reverts the cell.
	await cell(4, 0).dblclick();
	await page.keyboard.press('Control+A');
	await page.keyboard.type('zzz');
	await page.keyboard.press('Enter');
	await expect(cell(4, 0)).toHaveText('Groceries');
	await expect(page.getByText('No single match for “zzz”')).toBeVisible();

	// A bad date reverts too.
	await cell(0, 1).dblclick();
	await page.keyboard.press('Control+A');
	await page.keyboard.type('31/12/2026');
	await page.keyboard.press('Enter');
	await expect(cell(0, 1)).not.toHaveText('31/12/2026');

	// Selecting a row then narrowing the filter drops the stale selection (cannot delete hidden rows).
	await cell(5, 1).click();
	await expect(view.getByRole('button', { name: 'Delete', exact: true })).toBeEnabled();
	await view.getByLabel('Search transactions').fill('Weekly shop');
	await expect(footer).toContainText('1 transaction');
	await expect(view.getByRole('button', { name: 'Delete', exact: true })).toBeDisabled();
	await view.getByLabel('Search transactions').fill('');
	await expect(footer).toContainText('2 transactions');

	// Delete the selected row (t-b) after one confirmation.
	await cell(5, 1).click();
	await view.getByRole('button', { name: 'Delete', exact: true }).click();
	const confirmDialog = page.getByRole('alertdialog');
	await confirmDialog.getByRole('button', { name: 'Delete', exact: true }).click();
	await expect(confirmDialog).toHaveCount(0);
	await expect(footer).toContainText('1 transaction');
	await expect(footer).toContainText('Out $15.00');
	await expect
		.poll(async () => (await readDeviceLogLines(page)).some((l) => / del t-b /.test(l)))
		.toBe(true);

	await nav.getByRole('button', { name: 'Home' }).click();
	// Cash: 100 − 15 − 20 − 30; Bank: 500 (t-b deleted).
	const accounts = view.getByRole('region', { name: 'Accounts' });
	await expect(accounts).toContainText('$35.00');
	await expect(accounts).toContainText('$500.00');

	expect(pageErrors).toEqual([]);
	await page.context().close();
});

test('phone: transactions list groups by day and a tap opens the edit sheet', async ({
	page
}, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'phone layout only');
	const pageErrors: string[] = [];
	page.on('pageerror', (err) => pageErrors.push(err.message));

	await bootWithSeededMoney(page, viewerLines());
	expect(await layoutOf(page)).toBe('phone');
	const view = page.locator('.primary-view[data-view="ext.money.money"]');
	await view
		.getByRole('navigation', { name: 'Money sections' })
		.getByRole('button', { name: 'Transactions' })
		.click();

	const list = view.getByRole('list', { name: 'Transactions' });
	await expect(list.getByRole('listitem')).toHaveCount(3);
	await expect(list.locator('h3.day')).toHaveCount(3);
	await expect(view.locator('footer[aria-label="Summary"]')).toContainText('3 transactions');
	// Phones never load the grid.
	expect(await extFileLoads(page)).not.toContain('money/grid.js');

	await list.getByRole('button', { name: /Weekly shop/ }).click();
	const sheet = view.getByRole('dialog', { name: 'Edit transaction' });
	await expect(sheet).toBeVisible();
	await expect(sheet.getByLabel('Amount')).toHaveValue('12.50');
	await sheet.getByLabel('Amount').fill('13');
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(list.getByRole('button', { name: /Weekly shop/ })).toContainText('−$13.00');
	expect(pageErrors).toEqual([]);
});

test('tablet portrait: compact grid shows From in the selected row detail', async ({
	browser
}, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'own contexts, runs once');
	for (const viewport of [
		{ width: 640, height: 1024 },
		{ width: 800, height: 1280 }
	]) {
		const ctx = await browser.newContext({ viewport, isMobile: true, hasTouch: true });
		const page = await ctx.newPage();
		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		await bootWithSeededMoney(page, viewerLines());
		expect(await layoutOf(page)).toBe('tablet');
		const view = page.locator('.primary-view[data-view="ext.money.money"]');
		await view
			.getByRole('navigation', { name: 'Money sections' })
			.getByRole('button', { name: 'Transactions' })
			.click();
		const grid = view.locator('.jss_worksheet');
		await expect(grid).toBeVisible();
		const headers = grid.locator('thead td');
		await expect(headers.filter({ hasText: /^Date$/ })).toHaveCount(1);
		await expect(headers.filter({ hasText: /^To$/ })).toHaveCount(1);
		await expect(headers.filter({ hasText: /^From$/ })).toHaveCount(0);

		// The grid fits the width: no sideways page scroll.
		const overflow = await view.evaluate((el) => el.scrollWidth - el.clientWidth);
		expect(overflow).toBeLessThanOrEqual(1);

		await grid.locator('td[data-x="3"][data-y="0"]').click();
		const detail = view.getByLabel('Selected transaction');
		await expect(detail).toContainText('Cash');
		await expect(detail).toContainText('Groceries');
		await detail.getByRole('button', { name: 'Edit' }).click();
		await expect(view.getByRole('dialog', { name: 'Edit transaction' })).toBeVisible();

		expect(pageErrors).toEqual([]);
		await ctx.close();
	}
});

test('desktop: reconcile an account, undo, and a matching reconcile adds no transaction', async ({
	browser
}, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'desktop context runs once');
	const page = await desktopPage(browser);
	const pageErrors: string[] = [];
	page.on('pageerror', (err) => pageErrors.push(err.message));

	await bootWithSeededMoney(page);
	const view = page.locator('.primary-view[data-view="ext.money.money"]');
	const accounts = view.getByRole('region', { name: 'Accounts' });
	await expect(accounts).toContainText('$100.00');
	await expect(accounts).not.toContainText('Reconciled');

	const openRecon = async () => {
		await accounts.getByRole('button', { name: 'Cash menu' }).click();
		await view.getByRole('menuitem', { name: 'Reconcile…' }).click();
		const dialog = page.getByRole('dialog', { name: 'Reconcile Cash' });
		await expect(dialog).toBeVisible();
		return dialog;
	};

	let dialog = await openRecon();
	await expect(dialog).toContainText('$100.00');
	await expect(dialog).toContainText('Never reconciled');
	await dialog.getByLabel('Real balance').fill('87.60');
	await expect(dialog.getByRole('status')).toContainText(/Difference: [-−]\$12\.40/);
	await dialog.getByRole('button', { name: 'Reconcile', exact: true }).click();
	await expect(dialog).toHaveCount(0);

	await expect(accounts).toContainText('$87.60');
	await expect(accounts).toContainText('Reconciled today');
	const recent = view.getByRole('region', { name: 'Recent transactions' });
	await expect(recent.getByRole('button', { name: /Adjustment/ })).toContainText('−$12.40');
	await expect(recent).toContainText('Adjustments');

	await expect
		.poll(async () => {
			const lines = await readDeviceLogLines(page);
			return {
				adj: lines.filter((l) => / tx /.test(l) && l.includes('"recon"')).length,
				recon: lines.filter((l) => / recon /.test(l)).length
			};
		})
		.toEqual({ adj: 1, recon: 1 });

	// Undo right after takes back both the adjustment and the record.
	await accounts.getByRole('button', { name: 'Undo' }).click();
	await expect(accounts).toContainText('$100.00');
	await expect(accounts).not.toContainText('Reconciled');
	await expect(recent).not.toContainText('Adjustment');

	// Again, then a matching reconcile: a record only, no new transaction.
	dialog = await openRecon();
	await dialog.getByLabel('Real balance').fill('87.60');
	await dialog.getByRole('button', { name: 'Reconcile', exact: true }).click();
	await expect(accounts).toContainText('$87.60');

	dialog = await openRecon();
	await expect(dialog).toContainText(/Last reconciled \d{4}-\d{2}-\d{2} at \$87\.60/);
	await dialog.getByLabel('Real balance').fill('87.60');
	await expect(dialog.getByRole('status')).toContainText('Matches');
	await dialog.getByRole('button', { name: 'Reconcile', exact: true }).click();
	await expect(dialog).toHaveCount(0);
	await expect(accounts).toContainText('Cash matches');
	await expect(recent.getByRole('button', { name: /Adjustment/ })).toHaveCount(1);

	// Escape closes without committing.
	dialog = await openRecon();
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);

	await expect
		.poll(async () => {
			const lines = await readDeviceLogLines(page);
			const adjIds = new Set(
				lines.filter((l) => / tx /.test(l) && l.includes('"recon"')).map((l) => l.split(' ')[3])
			);
			const live = [...adjIds].filter(
				(id) => !lines.some((l) => / del /.test(l) && l.split(' ')[3] === id)
			);
			return { recon: lines.filter((l) => / recon /.test(l)).length, adjustments: live.length };
		})
		.toEqual({ recon: 3, adjustments: 1 });

	expect(pageErrors).toEqual([]);
	await page.context().close();
});

test('phone: reconcile a credit card in a sheet by the amount owed', async ({ page }, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'phone layout only');
	const pageErrors: string[] = [];
	page.on('pageerror', (err) => pageErrors.push(err.message));

	await bootWithSeededMoney(page);
	const view = page.locator('.primary-view[data-view="ext.money.money"]');
	const accounts = view.getByRole('region', { name: 'Accounts' });
	await accounts.getByRole('button', { name: 'Credit card menu' }).click();
	await view.getByRole('menuitem', { name: 'Reconcile…' }).click();
	const sheet = view.getByRole('dialog', { name: 'Reconcile Credit card' });
	await expect(sheet).toBeVisible();
	await sheet.getByLabel('Real amount owed').fill('20');
	await expect(sheet.getByRole('status')).toContainText(/Difference: [-−]\$20\.00/);
	await sheet.getByRole('button', { name: 'Reconcile', exact: true }).click();
	await expect(sheet).toHaveCount(0);
	await expect(accounts).toContainText(/[-−]\$20\.00/);
	await expect(accounts).toContainText('Reconciled today');
	expect(pageErrors).toEqual([]);
});

test('desktop: CSV export with a filter, bank CSV import, and re-import marks duplicates', async ({
	browser
}, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'desktop context runs once');
	const page = await desktopPage(browser);
	const pageErrors: string[] = [];
	page.on('pageerror', (err) => pageErrors.push(err.message));

	await bootWithSeededMoney(page, viewerLines());
	const view = page.locator('.primary-view[data-view="ext.money.money"]');
	const nav = view.getByRole('navigation', { name: 'Money sections' });
	await nav.getByRole('button', { name: 'Transactions' }).click();
	const footer = view.locator('footer[aria-label="Summary"]');
	await expect(footer).toContainText('3 transactions');

	// Export what the filters show (this month's groceries: t-b, t-a).
	await view.getByLabel('Filter by account or category').selectOption('c-groc');
	await expect(footer).toContainText('2 transactions');
	await view.getByRole('button', { name: 'Export CSV' }).click();
	const exportDialog = page.getByRole('dialog', { name: 'Export CSV' });
	await expect(exportDialog).toContainText(/Current filters\s+2 transactions/);
	await exportDialog.getByRole('button', { name: 'Export', exact: true }).click();
	await expect(exportDialog).toHaveCount(0);
	const saved = await page.evaluate(
		() =>
			(window as unknown as { __savedFiles: { name: string; text: string; mime: string }[] })
				.__savedFiles
	);
	expect(saved.length).toBeGreaterThanOrEqual(1);
	expect(saved[0].name).toMatch(/^money-Personal-\d{4}-\d{2}-\d{2}\.csv$/);
	expect(saved[0].mime).toBe('text/csv');
	const lines = saved[0].text.trim().split('\r\n');
	expect(lines[0]).toBe('date,type,amount,currency,from,to,note,id,to_amount');
	expect(lines.slice(1).map((l) => l.split(',').slice(1, 8).join(','))).toEqual([
		'expense,7.50,USD,Bank,Groceries,,t-b',
		'expense,12.50,USD,Cash,Groceries,Weekly shop,t-a'
	]);
	await expect(page.getByText(/Saved money-Personal-/)).toBeVisible();

	// Android 10 and older: the host saved to the app's files folder, and the notice says so.
	await page.evaluate(() => {
		(window as unknown as { __saveFileResult?: string }).__saveFileResult = 'saved-app';
	});
	await view.getByRole('button', { name: 'Export CSV' }).click();
	await exportDialog.getByRole('button', { name: 'Export', exact: true }).click();
	await expect(
		page.getByText(/Saved to Android\/data\/…\/files\/fr5a\/money-Personal-/)
	).toBeVisible();

	// A bank file with separate debit / credit columns and European numbers.
	const bankCsv = [
		'Booking date;Description;Debit;Credit',
		'05.01.2026;Rewe Markt;12,50;',
		'06.01.2026;Employer;;1.000,00',
		''
	].join('\n');
	const importFile = async () => {
		const chooser = page.waitForEvent('filechooser');
		await view.getByRole('button', { name: 'Import CSV' }).click();
		await (
			await chooser
		).setFiles({
			name: 'bank.csv',
			mimeType: 'text/csv',
			buffer: Buffer.from(bankCsv)
		});
		const dialog = page.getByRole('dialog', { name: 'Import CSV' });
		await expect(dialog.getByRole('list', { name: 'Preview' })).toBeVisible();
		await dialog.getByLabel('Into account').selectOption('a-bank');
		return dialog;
	};

	let dialog = await importFile();
	expect(await extFileLoads(page)).toContain('money/csv.js');
	await expect(dialog.getByLabel('Date format')).toHaveValue('DD.MM.YYYY');
	const preview = dialog.getByRole('list', { name: 'Preview' });
	await expect(preview.getByRole('listitem')).toHaveCount(2);
	await expect(preview).toContainText('Rewe Markt');
	await expect(preview).toContainText('Other income');
	await dialog.getByRole('button', { name: 'Import 2' }).click();
	await expect(dialog).toContainText('Imported 2 transactions.');
	await dialog.getByRole('button', { name: 'Done' }).click();
	await expect(dialog).toHaveCount(0);

	await expect
		.poll(async () => {
			const log = await readDeviceLogLines(page);
			return [
				log.some((l) => / category /.test(l) && l.includes('"name":"Other"')),
				log.some((l) => / category /.test(l) && l.includes('"name":"Other income"')),
				log.some(
					(l) => / tx /.test(l) && l.includes('"amount":"12.50"') && l.includes('Rewe Markt')
				),
				log.some(
					(l) => / tx /.test(l) && l.includes('"amount":"1000.00"') && l.includes('"to":"a-bank"')
				)
			];
		})
		.toEqual([true, true, true, true]);

	await nav.getByRole('button', { name: 'Home' }).click();
	// Bank: 500 − 12.50 + 1000 (t-b is this month: − 7.50).
	await expect(view.getByRole('region', { name: 'Accounts' })).toContainText('$1,480.00');

	// The same file again: every row is already in the book.
	await nav.getByRole('button', { name: 'Transactions' }).click();
	dialog = await importFile();
	await expect(dialog.getByText('Already in the book')).toHaveCount(2);
	await expect(dialog.getByRole('checkbox', { name: /Import line/ }).first()).not.toBeChecked();
	await expect(dialog.getByRole('button', { name: 'Import 0' })).toBeDisabled();
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(dialog).toHaveCount(0);

	expect(pageErrors).toEqual([]);
	await page.context().close();
});

// --- Home-screen widget (fake host) ------------------------------------------

type FakeWidget = {
	title: string;
	lines: { label: string; value: string }[];
	button: { label: string; action: string };
} | null;
const widgetOf = (page: Page) =>
	page.evaluate(() => (window as unknown as { __widget: FakeWidget }).__widget);

test('phone: widget Quick add, balances with a starred account, and Add opens the form', async ({
	page
}, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'phone layout only');
	const pageErrors: string[] = [];
	page.on('pageerror', (err) => pageErrors.push(err.message));

	await bootWithSeededMoney(page);
	const view = page.locator('.primary-view[data-view="ext.money.money"]');
	const nav = view.getByRole('navigation', { name: 'Money sections' });
	await nav.getByRole('button', { name: 'Manage' }).click();
	await view
		.getByRole('group', { name: 'Manage sections' })
		.getByRole('button', { name: 'Book' })
		.click();

	const section = view.getByRole('region', { name: 'Home-screen widget' });
	const mode = section.getByLabel('Widget');
	await expect(mode).toHaveValue('off');
	expect(await widgetOf(page)).toBeNull();

	await mode.selectOption('add');
	await expect
		.poll(() => widgetOf(page))
		.toEqual({ title: 'Personal', lines: [], button: { label: 'Add', action: 'add' } });

	await mode.selectOption('balances');
	await expect
		.poll(() => widgetOf(page).then((w) => w?.lines))
		.toEqual([{ label: 'USD', value: '$600.00' }]);
	await section.getByRole('checkbox', { name: 'Cash' }).check();
	// The tab bar stays at the bottom while the page scrolls.
	expect((await nav.boundingBox())!.y).toBeGreaterThan(700);
	await expect
		.poll(() => widgetOf(page).then((w) => w?.lines))
		.toEqual([
			{ label: 'USD', value: '$600.00' },
			{ label: 'Cash', value: '$100.00' }
		]);

	// The widget's Add button opens the add form with the amount focused.
	await page.evaluate(() =>
		(window as unknown as { __widgetAction(a: string): void }).__widgetAction('add')
	);
	const sheet = view.getByRole('dialog', { name: 'Add transaction' });
	await expect(sheet).toBeVisible();
	await expect(sheet.getByLabel('Amount')).toBeFocused();

	// A new transaction updates the balances (debounced): Coffee is −$3.50 from Cash.
	await sheet.getByRole('button', { name: /Coffee/ }).click();
	await sheet.getByRole('button', { name: 'Add', exact: true }).click();
	await expect
		.poll(() => widgetOf(page).then((w) => w?.lines[0]), { timeout: 5000 })
		.toEqual({ label: 'USD', value: '$596.50' });

	// Off empties the widget.
	await page.keyboard.press('Escape');
	await nav.getByRole('button', { name: 'Manage' }).click();
	await view
		.getByRole('group', { name: 'Manage sections' })
		.getByRole('button', { name: 'Book' })
		.click();
	await view
		.getByRole('region', { name: 'Home-screen widget' })
		.getByLabel('Widget')
		.selectOption('off');
	await expect.poll(() => widgetOf(page)).toBeNull();
	expect(pageErrors).toEqual([]);
});

test('desktop: widget Add from the notes view opens Money on the focused add form', async ({
	browser
}, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'desktop context runs once');
	const page = await desktopPage(browser);
	const pageErrors: string[] = [];
	page.on('pageerror', (err) => pageErrors.push(err.message));

	await bootWithSeededMoney(page);
	const view = page.locator('.primary-view[data-view="ext.money.money"]');
	const nav = view.getByRole('navigation', { name: 'Money sections' });
	await nav.getByRole('button', { name: 'Manage' }).click();
	await view
		.getByRole('group', { name: 'Manage sections' })
		.getByRole('button', { name: 'Book' })
		.click();
	await view
		.getByRole('region', { name: 'Home-screen widget' })
		.getByLabel('Widget')
		.selectOption('add');
	await expect.poll(() => widgetOf(page).then((w) => w?.title)).toBe('Personal');

	await page.getByRole('group', { name: 'Views' }).getByRole('button', { name: 'Notes' }).click();
	await expect(view).toBeHidden();
	await page.evaluate(() =>
		(window as unknown as { __widgetAction(a: string): void }).__widgetAction('add')
	);
	await expect(view).toBeVisible();
	await expect(
		view.getByRole('region', { name: 'Add transaction' }).getByLabel('Amount')
	).toBeFocused();

	// Widget Add also closes a host overlay (Settings) even when Money was already the active view.
	await page.keyboard.press('Control+,');
	await expect(page.locator('.view-overlay .settings')).toBeVisible();
	await page.evaluate(() =>
		(window as unknown as { __widgetAction(a: string): void }).__widgetAction('add')
	);
	await expect(page.locator('.view-overlay .settings')).toHaveCount(0);
	await expect(
		view.getByRole('region', { name: 'Add transaction' }).getByLabel('Amount')
	).toBeFocused();
	expect(pageErrors).toEqual([]);
	await page.context().close();
});

// --- Budgets -----------------------------------------------------------------

test('desktop: budgets show this month, pace, not-budgeted spending and jump to transactions', async ({
	browser
}, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'desktop context runs once');
	const page = await desktopPage(browser);
	const pageErrors: string[] = [];
	page.on('pageerror', (err) => pageErrors.push(err.message));

	await bootWithSeededMoney(page, viewerLines());
	const view = page.locator('.primary-view[data-view="ext.money.money"]');
	const nav = view.getByRole('navigation', { name: 'Money sections' });
	await nav.getByRole('button', { name: 'Budgets' }).click();
	const budgets = view.getByRole('region', { name: 'Budgets' });
	await expect(budgets).toContainText('No budgets yet');
	// This month: Groceries 20.00, Eating out 20.00, nothing budgeted yet.
	await expect(budgets).toContainText('Not budgeted');

	await budgets.getByRole('button', { name: 'New budget' }).click();
	const dialog = view.getByRole('dialog', { name: 'New budget' });
	await dialog.getByLabel('Name').fill('Food');
	await dialog.getByLabel('Amount each month').fill('100');
	await dialog.getByRole('button', { name: 'Add budget' }).click();
	await expect(dialog.getByRole('alert')).toHaveText('Pick at least one category');
	await dialog.getByLabel('Groceries').check();
	await dialog.getByRole('button', { name: 'Add budget' }).click();
	await expect(dialog).toHaveCount(0);

	const row = budgets.getByRole('button', { name: 'Edit Food' });
	await expect(row).toContainText('$20.00');
	await expect(row).toContainText('$80.00 left');
	await expect(budgets).toContainText('of $100.00 budgeted');
	const lines = await readDeviceLogLines(page);
	expect(lines.some((l) => / budget b-\S+ .*"categories":\["c-groc"\]/.test(l))).toBe(true);

	// Eating out is still not budgeted: budget it from there, as a lump sum.
	await budgets.getByRole('button', { name: 'Budget it' }).click();
	const second = view.getByRole('dialog', { name: 'New budget' });
	await expect(second.getByLabel('Name')).toHaveValue('Eating out');
	await expect(second.getByLabel('Eating out')).toBeChecked();
	await second.getByLabel('Amount each month').fill('10');
	await second.getByLabel('Spread across the month').uncheck();
	await second.getByRole('button', { name: 'Add budget' }).click();
	const eat = budgets.getByRole('button', { name: 'Edit Eating out' });
	await expect(eat).toContainText('$10.00 over');
	await expect(eat).toContainText('once a month');
	await expect(budgets).not.toContainText('Not budgeted');

	// Last month: Food used 30.00 of 100.
	await budgets.getByRole('button', { name: 'Previous month' }).click();
	await expect(row).toContainText('$30.00');
	await budgets.getByRole('button', { name: 'This month' }).click();

	// Edit, then jump to the budget's transactions for the month.
	await row.click();
	const edit = view.getByRole('dialog', { name: 'Edit budget' });
	await edit.getByLabel('Amount each month').fill('25');
	await edit.getByRole('button', { name: 'Save' }).click();
	await expect(row).toContainText('$5.00 left');
	await budgets.getByRole('button', { name: 'Transactions for Food' }).click();
	const footer = view.locator('footer[aria-label="Summary"]');
	await expect(footer).toContainText('2 transactions');
	await expect(footer).toContainText('Out $20.00');

	// Delete from the editor.
	await nav.getByRole('button', { name: 'Budgets' }).click();
	await budgets.getByRole('button', { name: 'Edit Eating out' }).click();
	await view
		.getByRole('dialog', { name: 'Edit budget' })
		.getByRole('button', { name: 'Delete' })
		.click();
	await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click();
	await expect(budgets.getByRole('button', { name: 'Edit Eating out' })).toHaveCount(0);
	expect(pageErrors).toEqual([]);
});

test('phone: budgets from the bottom tab bar, edited in a sheet', async ({ page }, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'phone layout only');
	const pageErrors: string[] = [];
	page.on('pageerror', (err) => pageErrors.push(err.message));

	await bootWithSeededMoney(page, viewerLines());
	const view = page.locator('.primary-view[data-view="ext.money.money"]');
	await view
		.getByRole('navigation', { name: 'Money sections' })
		.getByRole('button', { name: 'Budgets' })
		.click();
	const budgets = view.getByRole('region', { name: 'Budgets' });
	await budgets.getByRole('button', { name: 'New budget' }).click();
	const sheet = view.getByRole('dialog', { name: 'New budget' });
	await sheet.getByLabel('Name').fill('Groceries');
	await sheet.getByLabel('Amount each month').fill('200');
	await sheet.getByLabel('Groceries').check();
	await sheet.getByRole('button', { name: 'Add budget' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(budgets.getByRole('button', { name: 'Edit Groceries' })).toContainText(
		'$180.00 left'
	);
	const box = await budgets.boundingBox();
	expect(box!.width).toBeLessThanOrEqual(390);
	expect(pageErrors).toEqual([]);
});

test('desktop: the AI reads Money docs and draws a chart in the chat; access setting limits tools', async ({
	browser
}, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'desktop context runs once');
	const page = await desktopPage(browser);
	const pageErrors: string[] = [];
	page.on('pageerror', (err) => pageErrors.push(err.message));
	await bootWithSeededMoney(page, viewerLines());
	await page.getByRole('group', { name: 'Views' }).getByRole('button', { name: 'Notes' }).click();

	await page.keyboard.press('Control+j');
	const harness = page.getByRole('region', { name: 'AI harness' });
	const input = harness.locator('textarea');
	await input.fill('@Money/ money chart?');
	await input.press('Enter');
	const chart = harness.locator('.chat-view[data-kind="ext.money.bars"]');
	await expect(chart).toBeVisible();
	await expect(chart).toContainText('Personal · spending');
	await expect(chart.getByRole('img', { name: /Groceries: 20\.00 USD/ })).toBeVisible();
	// The model got the numbers as text, not the drawing.
	await expect(harness).toContainText('Done: Drew the spending chart');

	await input.fill('@Money/ money docs?');
	await input.press('Enter');
	await expect(harness).toContainText('Done: # Money: how it works');

	// Settings → Extensions: read only drops the tools that change data, Nothing drops them all.
	const toolNames = () =>
		page.evaluate(() => {
			const reqs = (window as unknown as { __llm: { body: string }[] }).__llm;
			const body = JSON.parse(reqs[reqs.length - 1].body) as {
				tools?: { function: { name: string } }[];
			};
			return (body.tools ?? []).map((t) => t.function.name).filter((n) => n.startsWith('money_'));
		});
	expect(await toolNames()).toEqual(
		expect.arrayContaining(['money_docs', 'money_chart', 'money_add_transactions'])
	);
	await page.keyboard.press('Control+,');
	await page
		.getByRole('navigation', { name: 'Settings sections' })
		.getByRole('button', { name: /Extensions/ })
		.click();
	const access = page.getByRole('combobox', { name: 'What AI can do with Money' });
	await access.selectOption('read');
	await page.keyboard.press('Escape');
	await input.fill('@Money/ money chart?');
	await input.press('Enter');
	await expect(harness.locator('.chat-view')).toHaveCount(2);
	const readOnly = await toolNames();
	expect(readOnly).toContain('money_chart');
	expect(readOnly).not.toContain('money_add_transactions');
	expect(pageErrors).toEqual([]);
	await page.close();
});
