import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { build, type Plugin } from 'vite';

/**
 * `draw.html`: the page of the locked frame that shows a drawing (`src/renderer/src/draw/`),
 * beside the app's own on every host. One file: its script sits inside, allowed by its hash, so
 * the same page works from https, the dev server and `file://`. The app loads it in an
 * `<iframe sandbox="allow-scripts">`; its own rules below allow no connection at all.
 */
export function drawFrame(): Plugin {
	let page: Promise<string> | undefined;
	const html = () => (page ??= framePage());
	return {
		name: 'fr5a-draw-frame',
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				if (req.url?.split('?')[0] !== '/draw.html') return next();
				html().then((text) => {
					res.setHeader('Content-Type', 'text/html; charset=utf-8');
					res.end(text);
				}, next);
			});
		},
		async generateBundle() {
			this.emitFile({ type: 'asset', fileName: 'draw.html', source: await html() });
		}
	};
}

async function framePage(): Promise<string> {
	const env = process.env.NODE_ENV;
	const result = await build({
		configFile: false,
		envFile: false,
		publicDir: false,
		logLevel: 'warn',
		mode: 'production',
		plugins: [
			{
				// Svelte's production runtime, also inside a dev server.
				name: 'fr5a-draw-env',
				enforce: 'pre',
				resolveId: (id) => (id === 'esm-env' ? '\0draw-env' : null),
				load: (id) =>
					id === '\0draw-env' ? 'export const BROWSER = true, DEV = false, NODE = false;' : null
			}
		],
		build: {
			write: false,
			// The oldest WebView the Android app runs in.
			target: 'chrome92',
			minify: true,
			lib: {
				entry: resolve('src/renderer/src/draw/frame.ts'),
				formats: ['iife'],
				name: 'fr5aDrawFrame'
			}
		}
	});
	if (env === undefined) delete process.env.NODE_ENV;
	else process.env.NODE_ENV = env;
	const [bundle] = Array.isArray(result) ? result : [result];
	const chunk = 'output' in bundle ? bundle.output[0] : null;
	if (!chunk || !('code' in chunk)) throw new Error('draw.html: its script wasn’t built');
	// Nothing in it may end the tag it sits in.
	const script = chunk.code.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
	const hash = createHash('sha256').update(script).digest('base64');
	const csp = [
		"default-src 'none'",
		`script-src 'sha256-${hash}' blob:`,
		"style-src 'unsafe-inline'",
		'img-src data: blob:',
		"base-uri 'none'",
		"form-action 'none'",
		"webrtc 'block'"
	].join('; ');
	return `<!doctype html>
<html lang="en">
	<head>
		<meta charset="UTF-8" />
		<meta http-equiv="Content-Security-Policy" content="${csp}" />
		<meta http-equiv="x-dns-prefetch-control" content="off" />
		<meta name="viewport" content="width=device-width, initial-scale=1.0" />
		<title>Drawing</title>
		<style>
			html, body { margin: 0; background: transparent; }
			body { font: 15px/1.5 var(--font-ui, system-ui, sans-serif); color: var(--text, CanvasText); }
			#drawing { display: flow-root; overflow-x: auto; }
			*, ::before, ::after { box-sizing: border-box; }
		</style>
	</head>
	<body>
		<div id="drawing" dir="auto"></div>
		<script>${script}</script>
	</body>
</html>
`;
}
