import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_GIT_PORT } from './lib/gitRemote';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = Number(process.env.FR5A_E2E_FULL_PORT ?? 5295);
const GIT_PORT = Number(process.env.FR5A_E2E_FULL_GIT_PORT ?? DEFAULT_GIT_PORT);
const SKIP_BUILD = process.env.FR5A_E2E_SKIP_BUILD === '1';

const previewCmd = `bunx vite preview -c vite.web.config.ts --outDir ../../out/web-e2e --host 127.0.0.1 --port ${PORT} --strictPort`;
const serverCmd = SKIP_BUILD
	? previewCmd
	: `bun run build:web --outDir ../../out/web-e2e && ${previewCmd}`;

/**
 * Tier 2 — Full / Pre-build E2E (before releases or after large feature pushes).
 * - Fresh production web build served over preview (`out/web-e2e`).
 * - Real Capacitor web host (IndexedDB) + real git HTTP remote with CORS + auth.
 * - Targeted multi-viewport projects: each spec runs only on the viewports it cares about
 *   (no wasted browser boots on skipped tests).
 */
export default defineConfig({
	testDir: './full',
	globalSetup: './full/global-setup.ts',
	outputDir: '../test-results/e2e-full',
	// Shared git remote across web-core tests; responsive tests run in parallel where safe.
	workers: 1,
	fullyParallel: false,
	timeout: 45_000,
	expect: { timeout: 10_000 },
	reporter: [['list']],
	use: {
		baseURL: `http://127.0.0.1:${PORT}`,
		trace: 'retain-on-failure'
	},
	webServer: {
		command: serverCmd,
		cwd: ROOT,
		url: `http://127.0.0.1:${PORT}`,
		reuseExistingServer: false,
		timeout: 180_000,
		env: {
			FR5A_CONNECT_SRC: `http://127.0.0.1:${GIT_PORT}`,
			VITE_FR5A_E2E: '1'
		}
	},
	projects: [
		{
			name: 'web-desktop',
			testMatch: /web-core\.spec\.ts/,
			use: {
				browserName: 'chromium',
				viewport: { width: 1280, height: 800 }
			}
		},
		{
			name: 'web-phone',
			testMatch: /web-core\.spec\.ts/,
			use: {
				browserName: 'chromium',
				viewport: { width: 390, height: 844 },
				isMobile: true,
				hasTouch: true,
				deviceScaleFactor: 3
			}
		},
		{
			name: 'responsive-phone',
			testMatch: /responsive-layout\.spec\.ts/,
			use: {
				browserName: 'chromium',
				viewport: { width: 390, height: 844 },
				isMobile: true,
				hasTouch: true,
				deviceScaleFactor: 3
			}
		},
		{
			name: 'responsive-tablet',
			testMatch: /responsive-layout\.spec\.ts/,
			use: {
				browserName: 'chromium',
				viewport: { width: 800, height: 1280 },
				isMobile: true,
				hasTouch: true,
				deviceScaleFactor: 2
			}
		},
		{
			name: 'responsive-wide-touch',
			testMatch: /responsive-layout\.spec\.ts/,
			use: {
				browserName: 'chromium',
				viewport: { width: 1280, height: 800 },
				isMobile: true,
				hasTouch: true,
				deviceScaleFactor: 2
			}
		}
	]
});
