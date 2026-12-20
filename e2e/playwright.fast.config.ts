import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = Number(process.env.FR5A_E2E_FAST_PORT ?? 5195);

/**
 * Tier 1 — Fast / Incremental E2E (agent & developer inner loop).
 * - Reuses a warm Vite dev server (no legacy plugin, no production build).
 * - Single clean desktop project (no 3x touch matrix duplication).
 * - `reducedMotion: 'reduce'` so CSS/spring transitions take 0 ms.
 * - Extensions are built lazily only when a spec needs them and sources changed.
 */
export default defineConfig({
	testDir: './fast',
	outputDir: '../test-results/e2e-fast',
	fullyParallel: true,
	timeout: 15_000,
	expect: { timeout: 5_000 },
	reporter: [['list']],
	use: {
		baseURL: `http://127.0.0.1:${PORT}`,
		reducedMotion: 'reduce',
		trace: 'retain-on-failure'
	},
	webServer: {
		command: `bunx vite -c e2e/vite.fast.config.ts --host 127.0.0.1 --port ${PORT} --strictPort`,
		cwd: ROOT,
		url: `http://127.0.0.1:${PORT}`,
		reuseExistingServer: true,
		timeout: 30_000,
		env: {
			FR5A_EXTENSIONS_URL: 'https://ext.example'
		}
	},
	projects: [
		{
			name: 'desktop',
			use: {
				browserName: 'chromium',
				viewport: { width: 1280, height: 800 },
				isMobile: false,
				hasTouch: false
			}
		}
	]
});
