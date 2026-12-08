import { createRequire } from 'node:module';
import { basename, dirname, resolve } from 'node:path';
import { svelte, vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import type { InlineConfig, Plugin } from 'vite';

const require = createRequire(import.meta.url);

/** Oldest WebView target, matching `vite.android.config.ts`. */
export const EXT_TARGET = 'chrome92';

/**
 * Post-Chromium-92 ES/web APIs to auto-polyfill with `core-js` only when they
 * actually appear in the built bundle (same baseline as `vite.android.config.ts`).
 */
const POLYFILL_RULES: readonly { pattern: RegExp; imports: readonly string[] }[] = [
	{
		pattern: /\.\s*findLast\s*\(/,
		imports: ['core-js/actual/array/find-last']
	},
	{
		pattern: /\.\s*findLastIndex\s*\(/,
		imports: ['core-js/actual/array/find-last-index']
	},
	{
		pattern: /\bstructuredClone\b/,
		imports: ['core-js/actual/structured-clone']
	},
	{
		pattern: /\bObject\.hasOwn\b/,
		imports: ['core-js/actual/object/has-own']
	},
	{
		pattern: /\.\s*at\s*\(/,
		imports: [
			'core-js/actual/array/at',
			'core-js/actual/string/at',
			'core-js/actual/typed-array/at'
		]
	},
	{
		pattern: /\.\s*toSorted\s*\(/,
		imports: ['core-js/actual/array/to-sorted']
	},
	{
		pattern: /\.\s*toReversed\s*\(/,
		imports: ['core-js/actual/array/to-reversed']
	},
	{
		pattern: /\.\s*toSpliced\s*\(/,
		imports: ['core-js/actual/array/to-spliced']
	},
	{
		pattern: /\bObject\.groupBy\b/,
		imports: ['core-js/actual/object/group-by']
	},
	{
		pattern: /\bPromise\.withResolvers\b/,
		imports: ['core-js/actual/promise/with-resolvers']
	}
];

/** Inspect compiled JS output and return the `core-js` imports needed for Chromium 92. */
export function detectPolyfills(code: string): string[] {
	const needed: string[] = [];
	const seen = new Set<string>();
	for (const rule of POLYFILL_RULES) {
		if (!rule.pattern.test(code)) continue;
		for (const imp of rule.imports) {
			if (seen.has(imp)) continue;
			seen.add(imp);
			needed.push(imp);
		}
	}
	return needed;
}

/** Four base-36 chars of a stable 32-bit FNV-1a hash of `text`. */
export function shortHash(text: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return (h % 36 ** 4).toString(36).padStart(4, '0');
}

/** `typeof require === 'function'` (or `typeof(require) == "function"`) in a dependency. */
const REQUIRE_GUARD_RE = /typeof\s*\(?\s*require\s*\)?\s*===?\s*(['"`])function\1/g;

/** Replace CommonJS `typeof require === 'function'` guards with `true`. */
export function rewriteRequireGuards(code: string): string {
	return code.replace(REQUIRE_GUARD_RE, 'true');
}

/**
 * In an IIFE bundle `require` is a free global, so a dependency guarding its own
 * `require('x')` with `typeof require === 'function'` would skip it at runtime even though
 * the bundler already inlined `x` (Jspreadsheet CE loads jSuites this way). The app's ESM
 * builds pass the guard through Rolldown's `__require` shim; this gives extensions the same.
 */
function cjsRequireGuards(): Plugin {
	return {
		name: 'fr5a-ext-cjs-require-guards',
		enforce: 'pre',
		transform(code, id) {
			if (!id.includes('/node_modules/') || !code.includes('require')) return null;
			const next = rewriteRequireGuards(code);
			return next === code ? null : { code: next, map: null };
		}
	};
}

/**
 * Shared Vite library build config for one extension JS entry.
 * Outputs a single classic IIFE file with Svelte CSS injected by JS, targeting Chromium 92.
 * `alias` maps module ids to absolute replacement files (the manifest's build-only `alias`),
 * e.g. to stub a dependency's optional parts the extension never uses.
 */
export function extBuild(
	name: string,
	entry: string,
	outFile: string,
	polyfills: readonly string[] = [],
	alias: Readonly<Record<string, string>> = {}
): InlineConfig {
	const resolvedEntry = resolve(entry);
	const resolvedOut = resolve(outFile);
	const safeName = `__fr5a_ext_${name.replace(/[^a-zA-Z0-9_$]/g, '_')}`;
	const cssPrefix = name.replace(/[^a-z0-9]/g, '');
	const plugins: NonNullable<InlineConfig['plugins']> = [
		svelte({
			configFile: false,
			preprocess: vitePreprocess(),
			compilerOptions: {
				runes: true,
				css: 'injected',
				// Short scoped class names (`<ext>` + 4 base-36 chars of the component's path inside `extensions/`) instead
				// of `svelte-<7 chars>`: they repeat on every styled element and CSS rule, so this
				// trims several KB from a package, and the extension prefix keeps them apart from
				// the host's and other extensions' classes.
				cssHash: ({ filename }) =>
					`${cssPrefix}${shortHash((filename ?? '').replace(/^.*?\/extensions\//, ''))}`
			}
		})
	];

	plugins.push(cjsRequireGuards());

	if (polyfills.length > 0) {
		const header = polyfills
			.map((imp) => `import ${JSON.stringify(require.resolve(imp))};`)
			.join('\n');
		const injectPolyfills: Plugin = {
			name: 'fr5a-ext-polyfills',
			enforce: 'pre',
			transform(code, id) {
				if (resolve(id.split('?')[0]) !== resolvedEntry) return null;
				return `${header}\n${code}`;
			}
		};
		plugins.unshift(injectPolyfills);
	}

	return {
		configFile: false,
		logLevel: 'warn',
		define: {
			'process.env.NODE_ENV': '"production"'
		},
		plugins,
		resolve: { alias: { ...alias } },
		build: {
			outDir: dirname(resolvedOut),
			emptyOutDir: false,
			target: EXT_TARGET,
			minify: true,
			cssCodeSplit: false,
			sourcemap: false,
			lib: {
				entry: resolvedEntry,
				name: safeName,
				formats: ['iife'],
				fileName: () => basename(resolvedOut)
			},
			rolldownOptions: {
				output: {
					codeSplitting: false
				}
			}
		}
	};
}
