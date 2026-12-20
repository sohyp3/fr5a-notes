import { defineConfig } from '@playwright/test';

// The web build end to end: the real Capacitor host on Capacitor's web
// platform (notes in IndexedDB), no fake API, against a real git remote over
// HTTP with CORS and a token (`e2e-web/gitServer.ts`, started by global setup).
// The build goes to its own folder (`out/web-deep`; `--outDir` is relative to the
// Vite root, src/renderer): its CSP lets the page reach the test remote.
export default defineConfig({
	testDir: 'e2e-web',
	globalSetup: './e2e-web/global-setup.ts',
	// One shared remote: tests push and pull it in turn.
	workers: 1,
	fullyParallel: false,
	reporter: 'list',
	use: { baseURL: 'http://127.0.0.1:5298' },
	webServer: {
		command:
			'bun run build:web --outDir ../../out/web-deep && bunx vite preview -c vite.web.config.ts --outDir ../../out/web-deep --host 127.0.0.1 --port 5298 --strictPort',
		url: 'http://127.0.0.1:5298',
		env: { FR5A_CONNECT_SRC: 'http://127.0.0.1:5398', VITE_FR5A_E2E: '1' },
		timeout: 180_000,
		reuseExistingServer: false
	},
	projects: [
		{
			name: 'desktop 1280x800',
			use: {
				browserName: 'chromium',
				viewport: { width: 1280, height: 800 }
			}
		},
		{
			name: 'phone 390x844',
			use: {
				browserName: 'chromium',
				viewport: { width: 390, height: 844 },
				isMobile: true,
				hasTouch: true,
				deviceScaleFactor: 3
			}
		}
	]
});
