import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { desktopPage } from './extHelpers';
import { installFakeApi } from './fakeApi';

test('2du: connect, add a goal, run the focus timer, undo a change, message the agent', async ({
	browser
}, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'one desktop run is enough');
	const page = await desktopPage(browser);
	await page.addInitScript(installFakeApi);
	await page.addInitScript(
		(pkg) => {
			type Req = { url: string; headers: Record<string, string>; body: string };
			const w = window as unknown as {
				__fakeInstalled: unknown[];
				__calls: string[];
				api: { httpFetch(r: Req): Promise<unknown> };
			};
			w.__fakeInstalled = [pkg];
			w.__calls = [];
			const goals = [{ id: 'g1', name: 'Run 10k', status: 'active', importance: 8 }] as {
				[k: string]: unknown;
			}[];
			let focus: object = { active: false };
			const tools: Record<string, (a: Record<string, unknown>) => unknown> = {
				list_goals: () => goals,
				add_goal: (a) => goals.push({ id: 'g2', status: 'active', ...a }),
				get_agenda: () => ({
					items: [
						{ kind: 'task', id: 't1', name: 'Report', when: '2026-12-17 09:00', status: 'pending' }
					]
				}),
				get_focus: () => focus,
				start_focus: () =>
					(focus = {
						active: true,
						task_id: 't1',
						task: 'Report',
						minutes: 25,
						ends_at: new Date(Date.now() + 25 * 60_000).toISOString()
					}),
				list_calendars: () => [],
				list_changes: () => [
					{
						id: 7,
						entity: 'goals',
						record_id: 'g1',
						name: 'Run 10k',
						action: 'updated',
						by: 'Claude',
						at: new Date().toISOString(),
						fields: [{ field: 'importance', before: 5, after: 8 }]
					}
				],
				undo_change: () => ({})
			};
			const other = w.api.httpFetch;
			w.api.httpFetch = async (req) => {
				if (!req.url.startsWith('https://2du.test/mcp')) return other(req);
				if (req.headers.Authorization !== 'Bearer good')
					return { status: 401, headers: {}, body: '{}' };
				const { method, params } = JSON.parse(req.body);
				const result =
					method === 'tools/list'
						? { tools: [{ name: 'update_task' }, { name: 'start_focus' }] }
						: { content: [{ text: JSON.stringify(tools[params.name](params.arguments)) }] };
				if (params.name) w.__calls.push(`${params.name} ${JSON.stringify(params.arguments)}`);
				return { status: 200, headers: {}, body: JSON.stringify({ result }) };
			};
		},
		JSON.parse(readFileSync(resolve(import.meta.dirname, '../out/ext/twodu.fr5ax'), 'utf8'))
	);
	const calls = () => page.evaluate(() => (window as unknown as { __calls: string[] }).__calls);

	await page.goto('/');
	await page
		.getByRole('navigation', { name: 'Extension side tabs' })
		.getByRole('button', { name: '2du' })
		.click();
	const dock = page.locator('.side-dock');
	await dock.getByLabel('Address').fill('https://2du.test');
	await dock.getByLabel('Key').fill('bad');
	await dock.getByRole('button', { name: 'Connect' }).click();
	await expect(dock.getByRole('alert')).toContainText('doesn’t know this key');
	await dock.getByLabel('Key').fill('good');
	await dock.getByRole('button', { name: 'Connect' }).click();

	await expect(dock.getByText('Run 10k')).toBeVisible();
	await dock.getByRole('button', { name: 'New goal' }).click();
	await dock.getByLabel('Goal', { exact: true }).fill('Read more');
	await dock.getByRole('button', { name: 'Add goal' }).click();
	await expect(dock.getByText('Read more')).toBeVisible();

	await dock.getByRole('tab', { name: 'Focus' }).click();
	await dock.getByRole('button', { name: 'Focus on Report' }).click();
	await expect(dock.getByRole('timer')).toContainText(/^2[45]:/);

	await dock.getByRole('tab', { name: 'Changes' }).click();
	await expect(dock.getByText('Goal updated by Claude')).toBeVisible();
	await dock.getByRole('button', { name: 'Undo: Run 10k updated' }).click();
	await expect.poll(calls).toContain('undo_change {"id":7}');

	await dock.getByRole('tab', { name: 'Agent' }).click();
	await dock.getByLabel('Message your agent').fill('Hello agent');
	await dock.getByRole('button', { name: 'Send' }).click();
	await expect(page.locator('section.harness')).toContainText('Hello agent');
	await expect(dock.getByRole('tab', { name: 'Agent' })).toBeVisible();
});
