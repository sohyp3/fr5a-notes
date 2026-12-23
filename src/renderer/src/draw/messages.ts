/**
 * What the app and the locked drawing frame (`draw.html`) say to each other. Both sides check who
 * a message is from and every field of it: a drawing's code runs in the frame's own realm, so
 * whatever comes out of there may be made up.
 */

/** How the app looks, for the drawing: `--name` tokens and the colour scheme. */
export interface DrawTheme {
	vars: Record<string, string>;
	dark: boolean;
}

export type ToFrame =
	/** `code`: a classic script calling `__fr5aDraw(modules => Component)`. Taken once per frame. */
	| { type: 'draw:run'; code: string; data: unknown; theme: DrawTheme }
	| { type: 'draw:theme'; theme: DrawTheme }
	| { type: 'draw:ping'; n: number }
	| { type: 'draw:picture'; background: string };

export type FromFrame =
	| { type: 'draw:ready' }
	| { type: 'draw:shown' }
	| { type: 'draw:error'; message: string }
	| { type: 'draw:height'; px: number }
	| { type: 'draw:pong'; n: number }
	| { type: 'draw:picture'; png: ArrayBuffer | null };

/** What a drawing's compiled code may import; the frame holds these and nothing else. */
export const DRAW_MODULES = [
	'svelte',
	'svelte/transition',
	'svelte/motion',
	'svelte/easing',
	'svelte/animate'
] as const;

export const CODE_CHARS = 1_000_000;
export const ERROR_CHARS = 1000;
export const PICTURE_BYTES = 12_000_000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export function readTheme(v: unknown): DrawTheme | null {
	if (!isObject(v) || !isObject(v.vars) || typeof v.dark !== 'boolean') return null;
	const vars: Record<string, string> = {};
	for (const [name, value] of Object.entries(v.vars).slice(0, 100))
		if (/^--[a-z][a-z0-9-]{0,40}$/.test(name) && typeof value === 'string' && value.length < 300)
			vars[name] = value;
	return { vars, dark: v.dark };
}

/** A message for the frame, or null for anything else. */
export function readToFrame(v: unknown): ToFrame | null {
	if (!isObject(v)) return null;
	switch (v.type) {
		case 'draw:run': {
			const theme = readTheme(v.theme);
			if (!theme || typeof v.code !== 'string' || v.code.length > CODE_CHARS) return null;
			return { type: v.type, code: v.code, data: v.data, theme };
		}
		case 'draw:theme': {
			const theme = readTheme(v.theme);
			return theme && { type: v.type, theme };
		}
		case 'draw:ping':
			return typeof v.n === 'number' ? { type: v.type, n: v.n } : null;
		case 'draw:picture':
			return typeof v.background === 'string' && v.background.length < 100
				? { type: v.type, background: v.background }
				: null;
	}
	return null;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A message from the frame, or null for anything else. */
export function readFromFrame(v: unknown): FromFrame | null {
	if (!isObject(v)) return null;
	switch (v.type) {
		case 'draw:ready':
		case 'draw:shown':
			return { type: v.type };
		case 'draw:error':
			return typeof v.message === 'string'
				? { type: v.type, message: v.message.slice(0, ERROR_CHARS) }
				: null;
		case 'draw:height':
			return typeof v.px === 'number' && Number.isFinite(v.px) ? { type: v.type, px: v.px } : null;
		case 'draw:pong':
			return typeof v.n === 'number' ? { type: v.type, n: v.n } : null;
		case 'draw:picture': {
			if (!(v.png instanceof ArrayBuffer) || v.png.byteLength > PICTURE_BYTES)
				return { type: v.type, png: null };
			const head = new Uint8Array(v.png, 0, Math.min(8, v.png.byteLength));
			return { type: v.type, png: PNG.every((b, i) => head[i] === b) ? v.png : null };
		}
	}
	return null;
}
