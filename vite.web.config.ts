import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { buildInfo, cspConnect } from './build-info';
import { drawFrame } from './draw-frame';
import { offlineApp } from './offline-app';

// Browser build: the Capacitor host on Capacitor's web platform (notes in
// IndexedDB, state in localStorage, git sync over fetch), output to `out/web`
// as a static folder to host anywhere. Modern browsers only: no legacy plugin.
export default defineConfig({
	root: 'src/renderer',
	// Tidy loads dagre on demand; prebundle it to avoid a first-use dev-server reload.
	optimizeDeps: { include: ['@dagrejs/dagre'] },
	base: './',
	define: {
		...buildInfo(),
		'import.meta.env.VITE_FR5A_WEB': '"1"'
	},
	resolve: {
		alias: {
			$lib: resolve('src/renderer/src/lib')
		}
	},
	build: {
		outDir: resolve('out/web'),
		emptyOutDir: true,
		target: 'es2022'
	},
	plugins: [
		svelte({
			compilerOptions: { runes: true }
		}),
		cspConnect(),
		drawFrame(),
		offlineApp('fr5a'),
		{
			// An open page compares itself with this one (lib/platform/updates.ts).
			name: 'version-json',
			generateBundle() {
				this.emitFile({
					type: 'asset',
					fileName: 'version.json',
					source: `{"version":${buildInfo().__APP_VERSION__}}\n`
				});
			}
		}
	]
});
