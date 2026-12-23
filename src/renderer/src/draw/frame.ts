/**
 * The script inside `draw.html`: the locked frame that runs one drawing (a compiled Svelte
 * component). It is built by itself into a classic script (`draw-frame.ts`), with Svelte's
 * runtime in it, because a sandboxed page can't load module scripts from the app.
 */
import * as animate from 'svelte/animate';
import * as easing from 'svelte/easing';
// eslint-disable-next-line svelte/no-svelte-internal -- compiled components call it; same version
import * as client from 'svelte/internal/client';
import * as motion from 'svelte/motion';
import * as svelte from 'svelte';
import * as transition from 'svelte/transition';
import { ERROR_CHARS, readToFrame, type DrawTheme, type FromFrame } from './messages';

const MODULES = {
	svelte,
	'svelte/internal/client': client,
	'svelte/transition': transition,
	'svelte/motion': motion,
	'svelte/easing': easing,
	'svelte/animate': animate
};
type Modules = typeof MODULES;
type Drawing = Parameters<typeof svelte.mount>[0];

/** A loop that keeps the page busy this long is stopped. */
const LOOP_MS = 1500;
const PICTURE_SIDE = 4000;

/**
 * True only in the app's sandboxed frame. Opened any other way, this page has the app's origin,
 * and another site that embeds it could run code there: then it does nothing.
 */
function locked(): boolean {
	if (window.parent === window || self.origin !== 'null') return false;
	try {
		void window.localStorage;
		return false;
	} catch {
		return true;
	}
}

if (locked()) start();

function start(): void {
	const post = window.parent.postMessage.bind(window.parent);
	// The frame has no origin of its own, so '*' is the only address; the app checks the source.
	const tell = (msg: FromFrame, transfer: Transferable[] = []) => post(msg, '*', transfer);
	const root = document.getElementById('drawing')!;
	let ran = false;
	let shown = false;

	const fail = (err: unknown) => {
		if (shown) return;
		const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
		tell({ type: 'draw:error', message: message.slice(0, ERROR_CHARS) });
	};
	window.addEventListener('error', (e) => fail(e.error ?? e.message));
	window.addEventListener('unhandledrejection', (e) => fail(e.reason));

	// The page's rules (CSP) don't cover these, and they can reach the network.
	for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport'])
		Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false });

	// Every loop of a drawing calls this (the compile step puts it there).
	let turns = 0;
	let since = 0;
	Object.defineProperty(window, '__fr5aTick', {
		value: () => {
			if (++turns % 256) return;
			const now = Date.now();
			if (!since) {
				since = now;
				setTimeout(() => (since = 0));
			} else if (now - since > LOOP_MS) throw new Error('A loop in the drawing never ends.');
		}
	});

	function look(theme: DrawTheme): void {
		const { style } = document.documentElement;
		for (const [name, value] of Object.entries(theme.vars)) style.setProperty(name, value);
		style.colorScheme = theme.dark ? 'dark' : 'light';
		document.documentElement.dataset.theme = theme.dark ? 'dark' : 'light';
	}

	function run(code: string, data: unknown): void {
		Object.defineProperty(window, '__fr5aDraw', {
			value: (make: (modules: Modules) => Drawing) => {
				try {
					const component = make(MODULES);
					svelte.mount(component, { target: root, props: { data } });
					svelte.flushSync();
				} catch (err) {
					return fail(err);
				}
				// Errors of its first moments count as well.
				setTimeout(() => {
					if (!root.childNodes.length) return fail('The drawing is empty.');
					tell({ type: 'draw:shown' });
					shown = true;
				}, 60);
			}
		});
		const script = document.createElement('script');
		script.src = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
		script.onerror = () => fail('The drawing couldn’t be loaded.');
		script.onload = () => URL.revokeObjectURL(script.src);
		document.head.append(script);
	}

	new ResizeObserver(() =>
		tell({ type: 'draw:height', px: Math.ceil(root.getBoundingClientRect().height) })
	).observe(root);

	window.addEventListener('message', (e) => {
		if (e.source !== window.parent) return;
		const msg = readToFrame(e.data);
		if (!msg) return;
		if (msg.type === 'draw:ping') tell({ type: 'draw:pong', n: msg.n });
		else if (msg.type === 'draw:theme') look(msg.theme);
		else if (msg.type === 'draw:picture')
			void picture(root, msg.background)
				.catch(() => null)
				.then((png) => tell({ type: 'draw:picture', png }, png ? [png] : []));
		else if (!ran) {
			ran = true;
			look(msg.theme);
			run(msg.code, msg.data);
		}
	});
	tell({ type: 'draw:ready' });
}

/** The drawing as it looks now, as a PNG: its markup and styles drawn through an SVG. */
async function picture(root: HTMLElement, background: string): Promise<ArrayBuffer | null> {
	const box = root.getBoundingClientRect();
	const [width, height] = [Math.ceil(box.width), Math.ceil(box.height)];
	if (!width || !height) return null;
	const page = document.documentElement.cloneNode(true) as HTMLElement;
	page.querySelectorAll('script, meta').forEach((el) => el.remove());
	// What the markup doesn't hold: drawn canvases and typed values.
	const canvases = page.querySelectorAll('canvas');
	document.querySelectorAll('canvas').forEach((from, i) => {
		const img = document.createElement('img');
		img.src = from.toDataURL();
		img.setAttribute('style', `${from.style.cssText};width:${from.offsetWidth}px`);
		img.className = from.className;
		canvases[i].replaceWith(img);
	});
	const inputs = page.querySelectorAll('input');
	document.querySelectorAll('input').forEach((from, i) => {
		inputs[i].setAttribute('value', from.value);
		inputs[i].toggleAttribute('checked', from.checked);
	});
	const xml = new XMLSerializer().serializeToString(page);
	const svg =
		`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
		`<foreignObject width="100%" height="100%">${xml}</foreignObject></svg>`;
	const img = new Image();
	img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
	await img.decode();
	const scale = Math.min(2, PICTURE_SIDE / Math.max(width, height));
	const canvas = document.createElement('canvas');
	canvas.width = Math.round(width * scale);
	canvas.height = Math.round(height * scale);
	const ctx = canvas.getContext('2d')!;
	ctx.fillStyle = background;
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
	const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
	return blob && blob.arrayBuffer();
}
