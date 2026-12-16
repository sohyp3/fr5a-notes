import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { desktopPage, layoutOf } from './extHelpers';
import { installFakeApi } from './fakeApi';

function loadBuiltExt(name: string): Record<string, unknown> {
	return JSON.parse(
		readFileSync(resolve(import.meta.dirname, `../out/ext/${name}.fr5ax`), 'utf8')
	) as Record<string, unknown>;
}

test('desktop: side tab dock runs Pixel HQ (live agent reactions) and Focus Forge (real note tasks, anvil, camp) beside Notes', async ({
	browser
}, info) => {
	test.skip(info.project.name !== 'phone 390x844', 'one desktop run is enough');
	const pixelHqPkg = loadBuiltExt('pixel-hq');
	const focusForgePkg = loadBuiltExt('focus-forge');
	const page = await desktopPage(browser);
	await page.addInitScript(installFakeApi);
	await page.addInitScript(
		(pkgs) => {
			(window as unknown as { __fakeInstalled: unknown[] }).__fakeInstalled = pkgs;
		},
		[pixelHqPkg, focusForgePkg]
	);

	await page.goto('/');
	expect(await layoutOf(page)).toBe('desktop');

	// Seed a real workspace note with a Markdown task so Focus Forge picks it up.
	await page.evaluate(async () => {
		const api = (
			window as unknown as {
				api: {
					createNote(title: string, folder?: string): Promise<{ id: string }>;
					writeNote(id: string, content: string): Promise<void>;
				};
			}
		).api;
		const created = await api.createNote('Sprint', '');
		await api.writeNote(created.id, '# Sprint\n\n- [ ] Ship pixel side tabs\n');
	});

	// Right-side tab rail appears automatically when side-enabled extensions are installed.
	const rail = page.getByRole('navigation', { name: 'Extension side tabs' });
	await expect(rail.getByRole('button', { name: 'Pixel HQ' })).toBeVisible();
	await expect(rail.getByRole('button', { name: 'Focus Forge' })).toBeVisible();

	// Notes editor remains visible while Pixel HQ opens in the right-side dock.
	await rail.getByRole('button', { name: 'Pixel HQ' }).click();
	const dock = page.locator('.side-dock');
	await expect(dock).toBeVisible();
	await expect(page.locator('.editor-wrap')).toBeVisible();
	await expect(dock.locator('canvas[aria-label="Pixel HQ live agent office"]')).toBeVisible();

	// Emit live agent events through the host feed and confirm Pixel HQ reacts in real time.
	await page.evaluate(() => {
		const feed = (
			window as unknown as {
				__fr5aAgentFeed?: {
					setRoster(source: string, agents: unknown[]): void;
					emit(ev: unknown): void;
				};
			}
		).__fr5aAgentFeed;
		feed?.setRoster('local', [
			{ id: 'local:lead', name: 'Lead Bot', role: 'Lead', source: 'local' },
			{ id: 'local:dev', name: 'Dev Bot', role: 'Coder', source: 'local' }
		]);
		feed?.emit({
			kind: 'run.started',
			runId: 'e2e-1',
			agentId: 'local:lead',
			agentName: 'Lead Bot',
			text: 'Draft release checklist',
			at: Date.now()
		});
		feed?.emit({
			kind: 'tool.started',
			runId: 'e2e-1',
			agentId: 'local:lead',
			tool: 'search_notes',
			at: Date.now()
		});
	});

	await expect(dock).toContainText('1 working');
	await expect(dock).toContainText('Lead Bot');
	await expect(dock).toContainText('Using search_notes');

	await page.evaluate(() => {
		const feed = (window as unknown as { __fr5aAgentFeed?: { emit(ev: unknown): void } })
			.__fr5aAgentFeed;
		feed?.emit({
			kind: 'run.finished',
			runId: 'e2e-1',
			agentId: 'local:lead',
			status: 'done',
			text: 'Checklist done',
			at: Date.now()
		});
	});
	await expect(dock).toContainText('1 shipped');

	// Simulated Ship Party throws confetti without inflating persisted shipped count.
	await dock.getByRole('button', { name: 'Ship Party' }).click();
	await expect(dock).toContainText('1 shipped');

	// Studio: hire a custom pixel teammate.
	await dock.getByRole('button', { name: 'Company' }).click();
	await dock.getByPlaceholder('Name (e.g. Nova)').fill('Nova');
	await dock.getByRole('button', { name: 'Hire' }).click();
	await expect(dock).toContainText('Nova');

	// Expanding switches Pixel HQ to full-screen view and closes the side pane.
	await dock.getByRole('button', { name: 'Expand Pixel HQ' }).click();
	await expect(page.locator('.side-pane')).toBeHidden();
	const fullHq = page.locator('.primary-view[data-view="ext.pixel-hq.office"]');
	await expect(fullHq).toBeVisible();
	await expect(fullHq).toContainText('1 shipped');

	// Opening Settings over a full extension view must fill the entire stage width (no left gap).
	await page.getByRole('button', { name: 'Settings' }).click();
	const overlay = page.locator('.view-overlay');
	await expect(overlay).toBeVisible();
	const bodyBox = await page.locator('.body').boundingBox();
	const overlayBox = await overlay.boundingBox();
	expect(bodyBox).not.toBeNull();
	expect(overlayBox).not.toBeNull();
	// `.view-overlay` has a 10px inset inside `.content`, with no hidden-sidebar gap.
	expect(Math.abs(overlayBox!.x - bodyBox!.x - 10)).toBeLessThanOrEqual(2);
	await page.keyboard.press('Escape');

	// Return to Notes and dock Focus Forge on the side.
	await page.getByRole('group', { name: 'Views' }).getByRole('button', { name: 'Notes' }).click();
	await rail.getByRole('button', { name: 'Focus Forge' }).click();
	await expect(dock).toBeVisible();
	await expect(
		dock.locator('canvas[aria-label="Focus Forge pixel camp and boss battle"]')
	).toBeVisible();

	// Real Markdown note task appears and checking it off hits the boss.
	const noteQuestRow = dock.locator('.ff-quest', { hasText: 'Ship pixel side tabs' });
	await expect(noteQuestRow).toBeVisible();
	await noteQuestRow.locator('input[type="checkbox"]').check();
	await expect(dock).toContainText('Task done: "Ship pixel side tabs"');

	// Add a quick task and check it off to hit the boss and gain Sparks.
	await dock.getByPlaceholder('Add a quick task…').fill('Verify side dock E2E');
	await dock.getByRole('button', { name: 'Add', exact: true }).click();
	const questRow = dock.locator('.ff-quest', { hasText: 'Verify side dock E2E' });
	await expect(questRow).toBeVisible();
	await questRow.locator('input[type="checkbox"]').check();
	await expect(dock).toContainText('Task done:');

	// Start & finish a Focus session to earn Sparks & Ore.
	await dock.getByRole('button', { name: 'Start Focus' }).click();
	await expect(dock.getByRole('button', { name: 'Finish' })).toBeVisible();
	await dock.getByRole('button', { name: 'Finish' }).click();
	await expect(dock).toContainText('Session finished');

	// Unlock a visual camp upgrade in the Camp tab and check session summary.
	await dock.getByRole('tab', { name: /Camp/ }).click();
	await expect(dock).toContainText('1 sessions');
	const campfireRow = dock.locator('.ff-up-row', { hasText: 'Everflame Pit' });
	await campfireRow.getByRole('button').click();
	await expect(campfireRow).toContainText('Built');

	// Play the Forge mini-game using Space directly after starting!
	await dock.getByRole('tab', { name: /Forge/ }).click();
	await dock.getByRole('button', { name: /Forge Relic/ }).click();
	await expect(dock.getByRole('button', { name: /Strike \(3 left\)/ })).toBeVisible();
	await page.keyboard.press('Space');
	await expect(dock.getByRole('button', { name: /Strike \(2 left\)/ })).toBeVisible();
	await dock.getByRole('button', { name: /Strike/ }).click();
	await dock.getByRole('button', { name: /Strike/ }).click();
	await expect(dock).toContainText('Your Relics');
});
