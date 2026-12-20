import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureExtensions } from '../lib/extCache';
import { bootFake, collectErrors, list, sidebar } from '../lib/helpers';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

const SEEDED_MONEY_LOG = [
	'<!-- fr5a-money: 1 -->',
	'# Money log · Seed',
	'',
	'- 2026-01-01T10:00:00.000Z book book {"currency":"USD"}',
	'- 2026-01-01T10:00:01.000Z account a-cash {"currency":"USD","kind":"asset","name":"Cash","opening":"100.00"}',
	'- 2026-01-01T10:00:02.000Z category c-eat {"kind":"expense","name":"Eating out"}',
	''
].join('\n');

test.describe('@ext @spaces installable extensions and spaces', () => {
	test('@ext built money extension loads its primary view and hides owned folders', async ({
		page
	}) => {
		ensureExtensions(REPO_ROOT, ['money']);
		const moneyPkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'out/ext/money.fr5ax'), 'utf8'));
		const errors = collectErrors(page);

		await bootFake(page, {
			installedExtensions: [moneyPkg],
			files: { 'Money/Personal/log-seed.md': SEEDED_MONEY_LOG }
		});

		// Owned Money folder stays hidden from the notes sidebar.
		await expect(sidebar(page).getByText('Money', { exact: true })).toHaveCount(0);

		const moneyBtn = page
			.getByRole('group', { name: 'Views' })
			.or(page.getByRole('navigation', { name: 'Main' }))
			.getByRole('button', { name: 'Money', exact: true });
		await expect(moneyBtn).toBeVisible();
		await moneyBtn.click();
		await expect(page.locator('.primary-view[data-view="ext.money.money"]')).toBeVisible();
		await expect(page.locator('.primary-view[data-view="ext.money.money"]')).toContainText('Cash');

		errors.check();
	});

	test('@spaces switching space isolates notes and restores default space on return', async ({
		page
	}) => {
		const errors = collectErrors(page);
		await bootFake(page, { spaces: true });
		// Shells with a Main navigation own spaces per account (covered by account tests).
		test.skip(
			(await page.getByRole('navigation', { name: 'Main' }).count()) > 0,
			'shell owns account spaces'
		);
		await expect(list(page).getByText('Plan', { exact: true })).toBeVisible();

		const openSpace = (id: string | null) =>
			page.evaluate(
				(next) =>
					void (window as unknown as { api: { openSpace(x: string | null): Promise<void> } }).api
						.openSpace(next)
						.catch(() => {}),
				id
			);

		await Promise.all([page.waitForEvent('load'), openSpace('work2')]);
		await expect(list(page)).toBeVisible();
		await expect(page.getByText('Plan', { exact: true })).toHaveCount(0);

		await Promise.all([page.waitForEvent('load'), openSpace(null)]);
		await expect(list(page).getByText('Plan', { exact: true })).toBeVisible();

		errors.check();
	});
});
