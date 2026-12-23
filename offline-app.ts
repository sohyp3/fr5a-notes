import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

/** Too big to load ahead for everyone (kept once used), or never needed by a browser with `sw.js`. */
const LATER = /\.(?:wasm|woff|map)$/;
const ICONS = [192, 512];

const icon = (size: number) => readFileSync(resolve(`resources/web-${size}.png`));

/**
 * The web build as an installable app that opens without a connection: its manifest and icons,
 * and `sw.js` (`src/renderer/sw.js`) with the list of files this build is made of.
 */
export function offlineApp(name: string): Plugin {
	return {
		name: 'fr5a-offline-app',
		apply: 'build',
		enforce: 'post',
		transformIndexHtml: () => [
			{ tag: 'link', attrs: { rel: 'manifest', href: './manifest.webmanifest' }, injectTo: 'head' },
			{ tag: 'link', attrs: { rel: 'apple-touch-icon', href: './icon-192.png' }, injectTo: 'head' }
		],
		generateBundle(_options, bundle) {
			const add = (fileName: string, source: string | Uint8Array) =>
				this.emitFile({ type: 'asset', fileName, source });
			for (const size of ICONS) add(`icon-${size}.png`, icon(size));
			add(
				'manifest.webmanifest',
				JSON.stringify({
					id: './',
					name,
					short_name: name,
					start_url: './',
					scope: './',
					display: 'standalone',
					background_color: '#ffffff',
					theme_color: '#ffffff',
					icons: ICONS.flatMap((size) =>
						['any', 'maskable'].map((purpose) => ({
							src: `./icon-${size}.png`,
							sizes: `${size}x${size}`,
							type: 'image/png',
							purpose
						}))
					)
				})
			);
			const entry = Object.values(bundle).find((f) => f.type === 'chunk' && f.isEntry);
			if (!entry) throw new Error('sw.js: the build has no entry');
			const files = Object.keys(bundle)
				.filter((f) => f.startsWith('assets/') && !LATER.test(f))
				.sort();
			const code = readFileSync(resolve('src/renderer/sw.js'), 'utf8');
			const id = createHash('sha256')
				.update(code + files.join('\n'))
				.digest('hex')
				.slice(0, 12);
			const build = JSON.stringify({ id, entry: entry.fileName, files });
			const source = code.replace(/\/\* BUILD \*\/ \{.*\}/, () => build);
			if (source === code) throw new Error('sw.js: no place for the list of files');
			add('sw.js', source);
		}
	};
}
