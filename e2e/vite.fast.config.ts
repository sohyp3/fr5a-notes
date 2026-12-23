import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { buildInfo, cspConnect } from '../build-info';
import { drawFrame } from '../draw-frame';

/**
 * Lightweight Vite dev config for Tier 1 fast E2E:
 * - Prebundles all lazy-loaded libraries up front so parallel Playwright workers
 *   never trigger mid-test `504 (Outdated Optimize Dep)` reloads.
 * - Uses an isolated `cacheDir` so it never collides with regular dev or legacy E2E.
 */
export default defineConfig({
	root: 'src/renderer',
	cacheDir: resolve('node_modules/.vite-e2e'),
	optimizeDeps: {
		include: [
			'@dagrejs/dagre',
			'@xyflow/svelte',
			'jspreadsheet-ce',
			'papaparse',
			'@marp-team/marp-core',
			'd3-force'
		]
	},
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
	plugins: [
		svelte({
			compilerOptions: { runes: true }
		}),
		cspConnect(),
		drawFrame()
	]
});
