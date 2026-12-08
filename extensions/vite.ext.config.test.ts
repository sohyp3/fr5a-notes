import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';
import { detectPolyfills, EXT_TARGET, extBuild, rewriteRequireGuards } from './vite.ext.config';

describe('detectPolyfills', () => {
	it('returns an empty list when code uses only Chrome 92-safe APIs', () => {
		expect(detectPolyfills('const xs = [1, 2]; xs.map((x) => x + 1);')).toEqual([]);
	});

	it('detects findLast, structuredClone, Object.hasOwn and at() without duplicates', () => {
		const code = `
			const last = items.findLast((x) => x > 0);
			const idx = items.findLastIndex((x) => x > 0);
			const copy = structuredClone(obj);
			if (Object.hasOwn(copy, 'a')) copy.at(-1);
		`;
		expect(detectPolyfills(code)).toEqual([
			'core-js/actual/array/find-last',
			'core-js/actual/array/find-last-index',
			'core-js/actual/structured-clone',
			'core-js/actual/object/has-own',
			'core-js/actual/array/at',
			'core-js/actual/string/at',
			'core-js/actual/typed-array/at'
		]);
	});

	it('does not treat a property access `.at` without a call as `.at()`', () => {
		expect(detectPolyfills('const pos = menu.at.x;')).toEqual([]);
	});
});

describe('rewriteRequireGuards', () => {
	it('turns CommonJS require guards into true and leaves other code alone', () => {
		expect(
			rewriteRequireGuards("if (! x && typeof(require) === 'function') { x = require('x'); }")
		).toBe("if (! x && true) { x = require('x'); }");
		expect(rewriteRequireGuards('a = typeof require == "function";')).toBe('a = true;');
		expect(rewriteRequireGuards("typeof require === 'object'")).toBe("typeof require === 'object'");
		expect(rewriteRequireGuards('typeof requireX === "function"')).toBe(
			'typeof requireX === "function"'
		);
	});
});

describe('extBuild', () => {
	it('configures a single-file Chrome 92 IIFE build with injected Svelte CSS', () => {
		const cfg = extBuild('money', 'extensions/money/src/main.ts', 'tmp/main.js');
		expect(cfg.configFile).toBe(false);
		expect(cfg.build?.target).toBe(EXT_TARGET);
		expect(cfg.build?.minify).toBe(true);
		expect(cfg.build?.outDir).toBe(resolve('tmp'));
		expect(cfg.build?.emptyOutDir).toBe(false);
		expect(cfg.build?.cssCodeSplit).toBe(false);
		expect(cfg.build?.lib && cfg.build.lib.formats).toEqual(['iife']);
		expect(cfg.plugins).toHaveLength(2);
	});

	it('prepends a polyfill plugin when polyfills are requested', () => {
		const cfg = extBuild('money', 'extensions/money/src/main.ts', 'tmp/main.js', [
			'core-js/actual/object/has-own'
		]);
		expect(cfg.plugins).toHaveLength(3);
	});

	it('bundles detected Chrome 92 polyfills and ?inline CSS into a single IIFE', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'fr5a-ext-test-'));
		try {
			const css = join(dir, 'extra.css');
			const entry = join(dir, 'main.ts');
			const out = join(dir, 'main.js');
			writeFileSync(css, '.box { color: red; }');
			writeFileSync(
				entry,
				[
					`import styles from './extra.css?inline';`,
					`globalThis.__fr5a.define({`,
					`  styles,`,
					`  check: (x: Record<string, number>, xs: number[]) => Object.hasOwn(x, 'a') && xs.findLast((n) => n > 0)`,
					`});`
				].join('\n')
			);

			await build(extBuild('polytest', entry, out));
			const pass1 = readFileSync(out, 'utf8');
			expect(pass1).toContain('.box{color:red}');
			const needed = detectPolyfills(pass1);
			expect(needed).toEqual(['core-js/actual/array/find-last', 'core-js/actual/object/has-own']);

			await build(extBuild('polytest', entry, out, needed));
			const pass2 = readFileSync(out, 'utf8');
			expect(pass2.length).toBeGreaterThan(pass1.length);
			expect(pass2).toContain('.box{color:red}');
			expect(pass2.startsWith('(function(){')).toBe(true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
