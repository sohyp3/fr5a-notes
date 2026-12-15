/**
 * Accent color palette. Each accent carries a light- and dark-mode hex so the
 * color stays legible on the warm off-white and deep charcoal backgrounds.
 * The store picks light/dark by theme; applyPalette derives the rest.
 */
export interface Accent {
	id: string;
	label: string;
	light: string;
	dark: string;
}

export const ACCENTS: Accent[] = [
	{ id: 'yellow', label: 'Yellow', light: '#f0b400', dark: '#f0b429' },
	{ id: 'red', label: 'Red', light: '#ee5d50', dark: '#ff6a5c' },
	{ id: 'orange', label: 'Orange', light: '#e8720c', dark: '#ff8c42' },
	{ id: 'green', label: 'Green', light: '#2aa66a', dark: '#3ecf8e' },
	{ id: 'blue', label: 'Blue', light: '#2c76d5', dark: '#5b9dff' },
	{ id: 'purple', label: 'Purple', light: '#7b5cd6', dark: '#a68bff' },
	{ id: 'pink', label: 'Pink', light: '#e0559a', dark: '#ff77b7' },
	{ id: 'graphite', label: 'Graphite', light: '#6b6862', dark: '#a09c94' }
];

export const DEFAULT_ACCENT = 'yellow';

export function accentById(id: string): Accent {
	return ACCENTS.find((a) => a.id === id) ?? ACCENTS[0];
}

/** Untinted surface colors per theme — must mirror the bases in app.css. */
const SURFACES = {
	light: { primary: '#f2f1ef', secondary: '#ffffff', text: '#33312d' },
	dark: { primary: '#161617', secondary: '#202022', text: '#d7d4cf' }
} as const;

/**
 * Full theming: the accent colours the controls and leaves only a trace in the
 * surfaces (a stronger tint turns them muddy). Sets --accent plus accent-tinted --bg-primary (window backdrop),
 * --bg-secondary (panes) and --text-main as inline root variables, which
 * app.css feeds into every surface. Re-run on every theme flip (the tint bases
 * and accent hex differ per theme).
 */
export function applyPalette(accent: Accent, theme: 'light' | 'dark'): void {
	const hex = theme === 'dark' ? accent.dark : accent.light;
	const base = SURFACES[theme];
	const root = document.documentElement.style;
	root.setProperty('--accent', hex);
	const primary = mix(hex, base.primary, 0.02);
	const secondary = mix(hex, base.secondary, theme === 'dark' ? 0.01 : 0);
	root.setProperty('--bg-primary', primary);
	root.setProperty('--bg-secondary', secondary);
	root.setProperty('--bg-list', mix(primary, secondary, 0.4));
	root.setProperty('--text-main', mix(hex, base.text, 0.04));
	root.setProperty('--accent-soft', rgba(hex, theme === 'dark' ? 0.17 : 0.13));
	root.setProperty('--on-accent', onColor(hex));
	// Accent as *text* / icons: light accents (yellow on cream is 2.4:1) darken
	// toward ink until they read at 4.5:1 on an accent-soft pill over the backdrop.
	const pill = mix(hex, primary, theme === 'dark' ? 0.17 : 0.13);
	root.setProperty('--accent-ink', theme === 'dark' ? hex : inkFor(hex, pill, 4.5));
	root.setProperty('--focus-ring', theme === 'dark' ? hex : inkFor(hex, primary, 3));
	root.setProperty('--selection', rgba(hex, theme === 'dark' ? 0.32 : 0.26));
	// Menus / popovers: dark UIs show depth with a lighter surface, not shadow.
	root.setProperty('--bg-elevated', theme === 'dark' ? mix(hex, '#2c2c2f', 0.02) : secondary);
}

/** `hex` mixed toward ink just enough to reach `min` contrast on `bg`. */
function inkFor(hex: string, bg: string, min: number): string {
	for (let p = 0; p <= 1; p += 0.02) {
		const c = mix(ON_DARK, hex, p);
		if (contrast(c, bg) >= min) return c;
	}
	return ON_DARK;
}

const channel = (hex: string, i: number): number => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);

function rgba(hex: string, alpha: number): string {
	return `rgba(${channel(hex, 0)}, ${channel(hex, 1)}, ${channel(hex, 2)}, ${alpha})`;
}

/**
 * `color-mix(in srgb, a p, b)` computed in JS. Older Android WebViews (Chrome
 * < 111) don't support color-mix(), which left the vars invalid and every
 * surface using them transparent (e.g. the tablet folder drawer).
 */
function mix(a: string, b: string, p: number): string {
	let out = '#';
	for (let i = 0; i < 3; i++) {
		const v = Math.round(channel(a, i) * p + channel(b, i) * (1 - p));
		out += v.toString(16).padStart(2, '0');
	}
	return out;
}

/** WCAG relative luminance of a `#rrggbb` color. */
function luminance(hex: string): number {
	const [r, g, b] = [0, 1, 2].map((i) => {
		const c = channel(hex, i) / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}

const ON_LIGHT = '#ffffff';
const ON_DARK = '#1e1d1b';

/**
 * Text / icon color for a filled accent button. White is the incumbent look;
 * a dark ink is only chosen when it is clearly more legible (bright accents,
 * especially in the dark theme), so warm mid-tones keep their white type.
 */
export function onColor(hex: string): string {
	return contrast(hex, ON_DARK) > contrast(hex, ON_LIGHT) * 1.15 ? ON_DARK : ON_LIGHT;
}
