import { expect, test } from '@playwright/test';
import { bootFake, collectErrors } from '../lib/helpers';

test.describe('@maps mind maps and graph', () => {
	test('@maps enable mind maps, create a map, add a concept node and persist canvas', async ({
		page
	}) => {
		const errors = collectErrors(page);
		await bootFake(page, {
			files: {
				'Work/spec.md': '# Spec\n\nAbout #atlas',
				'Work/design.md': '# Design\n\nScreens #atlas/ui'
			}
		});

		// Enable Mind maps via Settings -> Advanced -> Links & maps.
		await page.keyboard.press('Control+,');
		await page
			.getByRole('navigation', { name: 'Settings sections' })
			.getByRole('button', { name: /^Advanced/ })
			.click();
		await page.getByRole('button', { name: /Links & maps/ }).click();
		const mapsToggle = page.getByRole('switch', { name: 'Mind maps' });
		await mapsToggle.click();
		await expect(mapsToggle).toHaveAttribute('aria-checked', 'true');
		await page.keyboard.press('Escape');

		// Open Mind maps chooser with Mod+G and create a map.
		await page.keyboard.press('Control+g');
		await expect(page.getByRole('button', { name: 'New map' })).toBeVisible();
		await page.getByRole('button', { name: 'New map' }).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByRole('textbox').fill('Atlas');
		await dialog.getByRole('button', { name: 'Create' }).click();

		// Add an idea node and confirm it writes to .fr5a/maps/Atlas.canvas.
		await expect(page.getByRole('button', { name: 'Add an idea' })).toBeVisible();
		await page.getByRole('button', { name: 'Add an idea' }).click();
		await expect
			.poll(() =>
				page.evaluate(() => {
					const meta = (window as unknown as { __meta: Record<string, string> }).__meta;
					return meta['maps/Atlas.canvas'] ?? null;
				})
			)
			.toContain('"nodes"');

		errors.check();
	});
});
