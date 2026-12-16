import {
	BELL_SPOT,
	CAT_SPOT,
	COFFEE_SPOT,
	COOLER_SPOT,
	DESKS,
	OfficeEngine,
	SCENE_H,
	SCENE_W,
	WHITEBOARD_RECT
} from './engine';
import type { OfficeTheme, PixelAgent, ToolCategory } from './types';

/** 2× backing scale: pixel art stays crisp 2×2 blocks while text renders sharp at native resolution. */
export const RENDER_SCALE = 2;

export type SceneHit =
	| { kind: 'agent'; agent: PixelAgent }
	| { kind: 'coffee' }
	| { kind: 'bell' }
	| { kind: 'whiteboard' }
	| { kind: 'cat' };

interface ThemePalette {
	wallTop: string;
	wallBot: string;
	trim: string;
	floorA: string;
	floorB: string;
	rug: string;
	rugBorder: string;
	deskTop: string;
	deskFront: string;
	deskLeg: string;
	chair: string;
	monitorFrame: string;
	monitorIdle: string;
	rackBody: string;
	signBg: string;
	signText: string;
	skyDay: string;
	skyNight: string;
	nightMode: boolean;
}

const PALETTES: Record<OfficeTheme, ThemePalette> = {
	loft: {
		wallTop: '#d7c8b6',
		wallBot: '#c5b19b',
		trim: '#8d6e53',
		floorA: '#e8d7be',
		floorB: '#dfcaa9',
		rug: '#4b7b8c',
		rugBorder: '#355c6b',
		deskTop: '#b77b47',
		deskFront: '#8c5930',
		deskLeg: '#5b3a20',
		chair: '#3d4c5c',
		monitorFrame: '#2a2e38',
		monitorIdle: '#3a5169',
		rackBody: '#2b323e',
		signBg: '#2e2723',
		signText: '#f5d27a',
		skyDay: '#7cc6fe',
		skyNight: '#1d2948',
		nightMode: false
	},
	studio: {
		wallTop: '#ebe3d5',
		wallBot: '#ded2bf',
		trim: '#a4937e',
		floorA: '#f2eadc',
		floorB: '#e8ddca',
		rug: '#d98c7a',
		rugBorder: '#b86858',
		deskTop: '#d4a373',
		deskFront: '#b38152',
		deskLeg: '#7c5838',
		chair: '#606c5d',
		monitorFrame: '#33363f',
		monitorIdle: '#506478',
		rackBody: '#3f4552',
		signBg: '#463f3a',
		signText: '#f7ede2',
		skyDay: '#a9def9',
		skyNight: '#28304d',
		nightMode: false
	},
	cyber: {
		wallTop: '#191d32',
		wallBot: '#121526',
		trim: '#2f3761',
		floorA: '#1e2238',
		floorB: '#181c30',
		rug: '#2d1e4a',
		rugBorder: '#9b4dff',
		deskTop: '#2c3554',
		deskFront: '#1e243b',
		deskLeg: '#111424',
		chair: '#4a2b6b',
		monitorFrame: '#0c0e1a',
		monitorIdle: '#16384d',
		rackBody: '#101424',
		signBg: '#0b0d17',
		signText: '#5cf2ff',
		skyDay: '#1c1f40',
		skyNight: '#0c0f24',
		nightMode: true
	},
	bunker: {
		wallTop: '#252629',
		wallBot: '#1c1d20',
		trim: '#3a3c42',
		floorA: '#2a2b2f',
		floorB: '#232428',
		rug: '#3d3428',
		rugBorder: '#d99b26',
		deskTop: '#594433',
		deskFront: '#3f2f22',
		deskLeg: '#261c14',
		chair: '#3a3d45',
		monitorFrame: '#121316',
		monitorIdle: '#1e382b',
		rackBody: '#16171a',
		signBg: '#121316',
		signText: '#f0b429',
		skyDay: '#202638',
		skyNight: '#11141f',
		nightMode: true
	}
};

let cachedHour = new Date().getHours();
let cachedHourAt = Date.now();

function currentHour(): number {
	const now = Date.now();
	if (now - cachedHourAt > 60_000) {
		cachedHour = new Date(now).getHours();
		cachedHourAt = now;
	}
	return cachedHour;
}

function px(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	w: number,
	h: number,
	color: string
): void {
	ctx.fillStyle = color;
	ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function drawWindow(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	w: number,
	h: number,
	pal: ThemePalette,
	clock: number,
	isNight: boolean
): void {
	px(ctx, x - 2, y - 2, w + 4, h + 4, pal.trim);
	px(ctx, x, y, w, h, isNight ? pal.skyNight : pal.skyDay);

	if (isNight) {
		const stars = [
			[6, 5],
			[15, 11],
			[26, 6],
			[38, 12],
			[47, 5],
			[21, 18],
			[43, 19]
		];
		for (let i = 0; i < stars.length; i++) {
			const [sx, sy] = stars[i];
			if (sx < w - 2 && sy < h - 2) {
				const bright = Math.sin(clock * 0.004 + i * 1.7) > -0.2;
				px(ctx, x + sx, y + sy, 1, 1, bright ? '#fff5c0' : '#7a8ab8');
			}
		}
		px(ctx, x + w - 12, y + 4, 5, 5, '#ffe899');
		px(ctx, x + w - 10, y + 4, 3, 4, pal.skyNight);
	} else {
		const shift = Math.floor((clock * 0.005) % (w + 18)) - 14;
		const drawCloud = (cx: number, cy: number) => {
			if (cx + 12 < 0 || cx > w) return;
			const c1Start = Math.max(0, cx + 2);
			const c1W = Math.min(cx + 10, w) - c1Start;
			if (c1W > 0) px(ctx, x + c1Start, y + cy, c1W, 2, '#ffffff');
			const c2Start = Math.max(0, cx);
			const c2W = Math.min(cx + 12, w) - c2Start;
			if (c2W > 0) px(ctx, x + c2Start, y + cy + 2, c2W, 2, '#f0f7ff');
		};
		drawCloud(shift, 6);
		drawCloud(((shift + 30) % (w + 18)) - 14, 15);
	}

	const bldColor = isNight ? '#0e1326' : '#5889b8';
	px(ctx, x, y + h - 7, 10, 7, bldColor);
	px(ctx, x + 12, y + h - 10, 8, 10, bldColor);
	px(ctx, x + 22, y + h - 6, 12, 6, bldColor);
	px(ctx, x + 36, y + h - 9, 10, 9, bldColor);
	if (isNight) {
		px(ctx, x + 14, y + h - 8, 2, 2, '#ffd966');
		px(ctx, x + 38, y + h - 7, 2, 2, '#69db7c');
		px(ctx, x + 4, y + h - 5, 2, 2, '#74c0fc');
	}

	px(ctx, x + Math.floor(w / 2), y, 2, h, pal.trim);
	px(ctx, x, y + Math.floor(h / 2), w, 2, pal.trim);
}

function drawPlant(ctx: CanvasRenderingContext2D, x: number, y: number): void {
	px(ctx, x + 2, y + 10, 8, 6, '#b8643c');
	px(ctx, x + 1, y + 9, 10, 2, '#cf774c');
	px(ctx, x + 4, y + 4, 4, 5, '#2f8f5b');
	px(ctx, x + 1, y + 5, 4, 4, '#3fb271');
	px(ctx, x + 7, y + 5, 4, 4, '#3fb271');
	px(ctx, x + 3, y + 1, 6, 4, '#56c785');
}

function drawCoffeeBar(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	pal: ThemePalette
): void {
	px(ctx, x, y, 28, 16, pal.deskTop);
	px(ctx, x, y + 16, 28, 7, pal.deskFront);
	px(ctx, x + 5, y - 8, 12, 11, '#393e46');
	px(ctx, x + 7, y - 6, 8, 4, '#525965');
	px(ctx, x + 10, y - 1, 2, 3, '#22262c');
	px(ctx, x + 14, y - 5, 2, 2, '#ff6b6b');
	px(ctx, x + 9, y + 1, 4, 4, '#f8f9fa');
	px(ctx, x + 13, y + 2, 1, 2, '#f8f9fa');
	const cx = COOLER_SPOT.x - 24;
	const cy = COOLER_SPOT.y - 18;
	px(ctx, cx, cy + 7, 10, 14, '#e9ecef');
	px(ctx, cx + 1, cy + 12, 8, 2, '#adb5bd');
	px(ctx, cx + 2, cy, 6, 7, '#74c0fc');
	px(ctx, cx + 3, cy + 1, 2, 4, '#a5d8ff');
}

function drawServerRack(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	pal: ThemePalette,
	clock: number,
	pulse: number
): void {
	px(ctx, x, y, 22, 46, pal.rackBody);
	px(ctx, x + 2, y + 2, 18, 42, '#181c24');
	const rate = pulse > 0.1 ? 0.02 : 0.004;
	for (let row = 0; row < 6; row++) {
		const ry = y + 4 + row * 6;
		px(ctx, x + 3, ry, 16, 4, '#252b38');
		const blinkA = Math.sin(clock * rate + row * 1.4) > 0;
		const blinkB = Math.cos(clock * rate * 1.3 + row * 2.1) > 0.15;
		px(ctx, x + 5, ry + 1, 2, 2, blinkA ? '#51cf66' : '#24472d');
		px(ctx, x + 9, ry + 1, 2, 2, blinkB ? (pulse > 0.2 ? '#4dabf7' : '#fcc419') : '#383020');
		px(ctx, x + 14, ry + 1, 3, 2, '#3a4254');
	}
}

function drawApprovalBell(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	pal: ThemePalette,
	pulse: number
): void {
	px(ctx, x - 9, y - 4, 18, 12, pal.deskFront);
	px(ctx, x - 10, y - 6, 20, 4, pal.deskTop);
	const hop = pulse > 0.2 ? Math.round(Math.sin(pulse * 14) * 1.5) : 0;
	px(ctx, x - 4, y - 10 + hop, 8, 4, pulse > 0.2 ? '#ffd43b' : '#c9a227');
	px(ctx, x - 2, y - 12 + hop, 4, 2, '#ffe066');
	px(ctx, x - 5, y - 6, 10, 2, '#5c4b18');
	if (pulse > 0.2) {
		ctx.strokeStyle = 'rgba(255, 212, 59, 0.75)';
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.arc(x, y - 9, 8 + pulse * 4, 0, Math.PI * 2);
		ctx.stroke();
	}
}

function drawOfficeCat(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	clock: number,
	purring: boolean
): void {
	// Cozy cushion + curled ginger cat.
	px(ctx, x - 8, y - 2, 16, 7, '#6b4c3b');
	px(ctx, x - 7, y - 1, 14, 5, '#8c634d');
	const bob = purring ? Math.round(Math.sin(clock * 0.025) * 1) : 0;
	px(ctx, x - 5, y - 5 + bob, 10, 5, '#f08c00');
	px(ctx, x - 6, y - 9 + bob, 6, 5, '#ffa94d');
	px(ctx, x - 6, y - 11 + bob, 2, 2, '#f08c00');
	px(ctx, x - 2, y - 11 + bob, 2, 2, '#f08c00');
	if (purring) {
		// Happy squinted eyes (^ ^).
		px(ctx, x - 5, y - 7 + bob, 2, 1, '#2b211c');
		px(ctx, x - 2, y - 7 + bob, 2, 1, '#2b211c');
	} else {
		const blink = Math.floor(clock / 320) % 14 === 0;
		px(ctx, x - 5, y - 7, 1, blink ? 1 : 2, '#2b211c');
		px(ctx, x - 2, y - 7, 1, blink ? 1 : 2, '#2b211c');
	}
	const tail = Math.round(Math.sin(clock * (purring ? 0.018 : 0.005)) * 2);
	px(ctx, x + 4, y - 5 + tail, 4, 2, '#f08c00');
}

function drawRoleDeskProp(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	occupant: PixelAgent | undefined,
	clock: number
): void {
	if (!occupant) return;
	if (occupant.role === 'coder') {
		// Secondary mini terminal screen on left corner.
		px(ctx, x + 2, y - 6, 9, 7, '#212529');
		px(ctx, x + 3, y - 5, 7, 5, '#0f2e1e');
		const blink = Math.floor(clock / 240) % 2 === 0;
		px(ctx, x + 4, y - 4, 4, 1, '#69db7c');
		px(ctx, x + 4, y - 2, blink ? 5 : 3, 1, '#51cf66');
	} else if (occupant.role === 'designer') {
		// Color swatch pad on desk left.
		px(ctx, x + 3, y + 2, 8, 5, '#f8f9fa');
		px(ctx, x + 4, y + 3, 2, 3, '#ff6b6b');
		px(ctx, x + 6, y + 3, 2, 3, '#ffd43b');
		px(ctx, x + 8, y + 3, 2, 3, '#4dabf7');
	} else if (occupant.role === 'researcher') {
		// Mini stacked books on desk left.
		px(ctx, x + 3, y + 1, 8, 3, '#339af0');
		px(ctx, x + 4, y - 1, 7, 2, '#ae3ec9');
	} else if (occupant.role === 'writer') {
		// Yellow notepad + pencil.
		px(ctx, x + 3, y + 2, 7, 5, '#fff3bf');
		px(ctx, x + 4, y + 4, 5, 1, '#adb5bd');
		px(ctx, x + 9, y + 1, 2, 5, '#fcc419');
	} else if (occupant.role === 'lead') {
		// Golden trophy mug on right edge.
		px(ctx, x + 33, y + 1, 5, 4, '#ffd43b');
		px(ctx, x + 38, y + 2, 1, 2, '#f59f00');
	} else {
		// Ops status pod with blinking LED.
		px(ctx, x + 3, y + 1, 7, 5, '#343a40');
		const on = Math.floor(clock / 400) % 2 === 0;
		px(ctx, x + 5, y + 3, 2, 2, on ? '#51cf66' : '#4dabf7');
	}
}

function drawDesk(
	ctx: CanvasRenderingContext2D,
	desk: { x: number; y: number },
	pal: ThemePalette,
	occupant: PixelAgent | undefined,
	clock: number,
	isNight: boolean
): void {
	const { x, y } = desk;
	px(ctx, x - 2, y + 16, 46, 5, 'rgba(0,0,0,0.14)');
	px(ctx, x + 1, y + 12, 4, 9, pal.deskLeg);
	px(ctx, x + 37, y + 12, 4, 9, pal.deskLeg);
	px(ctx, x, y + 10, 42, 6, pal.deskFront);
	px(ctx, x, y, 42, 11, pal.deskTop);

	const mx = x + 13;
	const my = y - 10;
	px(ctx, mx + 6, my + 11, 4, 3, '#3c424f');
	px(ctx, mx + 4, my + 13, 8, 2, '#2a2e38');
	px(ctx, mx, my, 16, 11, pal.monitorFrame);

	const active =
		occupant &&
		occupant.seated &&
		(occupant.mood === 'thinking' ||
			occupant.mood === 'typing' ||
			occupant.mood === 'tool' ||
			occupant.mood === 'error');

	let screenBg = pal.monitorIdle;
	if (occupant?.mood === 'error') screenBg = '#5c1e24';
	else if (occupant?.mood === 'tool' && occupant.toolKind === 'code') screenBg = '#0f2e1e';
	else if (occupant?.mood === 'tool' && occupant.toolKind === 'web') screenBg = '#142c4c';
	else if (active) screenBg = '#1a3652';

	px(ctx, mx + 1, my + 1, 14, 9, screenBg);

	if (active && occupant) {
		const scroll = Math.floor(clock / 140);
		const lineColor =
			occupant.mood === 'error'
				? '#ff8787'
				: occupant.mood === 'tool' && occupant.toolKind === 'code'
					? '#69db7c'
					: occupant.mood === 'tool' && occupant.toolKind === 'web'
						? '#74c0fc'
						: '#a5f3fc';
		for (let r = 0; r < 3; r++) {
			const w = 4 + ((scroll + r * 3 + Math.max(0, occupant.deskIndex)) % 8);
			px(ctx, mx + 2, my + 2 + r * 2, w, 1, lineColor);
		}
		px(
			ctx,
			mx + 1,
			y + 2,
			14,
			5,
			isNight ? 'rgba(116, 192, 252, 0.24)' : 'rgba(116, 192, 252, 0.14)'
		);
	} else if (isNight && occupant) {
		// Soft warm ambient desk lamp tint at night.
		px(ctx, x + 2, y + 1, 38, 8, 'rgba(255, 212, 102, 0.08)');
	}

	drawRoleDeskProp(ctx, x, y, occupant, clock);

	// Keyboard & mouse.
	px(ctx, x + 15, y + 6, 11, 3, '#3c424f');
	px(ctx, x + 29, y + 6, 3, 3, '#525965');

	// Desk chair.
	px(ctx, x + 16, y + 18, 10, 7, pal.chair);
}

function drawBubble(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	agent: PixelAgent,
	clock: number
): void {
	if (agent.mood === 'idle') return;
	const bob = Math.round(Math.sin(clock * 0.008) * 1);
	const bx = Math.round(x);
	const by = Math.round(y - 28 + bob);

	let bg = '#ffffff';
	let border = '#343a40';
	let glyphColor = '#212529';
	if (agent.mood === 'waiting') {
		bg = '#fff3bf';
		border = '#e67700';
		glyphColor = '#d9480f';
	} else if (agent.mood === 'error') {
		bg = '#ffe3e3';
		border = '#c92a2a';
		glyphColor = '#c92a2a';
	} else if (agent.mood === 'celebrate') {
		bg = '#d3f9d8';
		border = '#2b8a3e';
		glyphColor = '#2b8a3e';
	} else if (agent.mood === 'tool') {
		bg = '#e7f5ff';
		border = '#1971c2';
		glyphColor = '#1864ab';
	}

	const w = 18;
	const h = 11;
	const left = bx - Math.floor(w / 2);
	px(ctx, left - 1, by, w + 2, h, border);
	px(ctx, left, by - 1, w, h + 2, border);
	px(ctx, left, by, w, h, bg);
	px(ctx, bx - 1, by + h, 3, 2, border);
	px(ctx, bx, by + h, 1, 1, bg);

	if (agent.mood === 'thinking') {
		const step = Math.floor(clock / 260) % 3;
		for (let i = 0; i < 3; i++) {
			px(ctx, left + 4 + i * 4, by + 4 + (i === step ? -1 : 0), 2, 2, glyphColor);
		}
	} else if (agent.mood === 'typing') {
		const wave = Math.floor(clock / 150) % 3;
		px(ctx, left + 3, by + 3, 6 + wave * 2, 1, glyphColor);
		px(ctx, left + 3, by + 6, 10 - wave * 2, 1, glyphColor);
		px(ctx, left + 3, by + 8, 7, 1, glyphColor);
	} else if (agent.mood === 'waiting') {
		px(ctx, bx - 1, by + 2, 2, 4, glyphColor);
		px(ctx, bx - 1, by + 7, 2, 2, glyphColor);
	} else if (agent.mood === 'error') {
		px(ctx, bx - 3, by + 3, 2, 2, glyphColor);
		px(ctx, bx + 1, by + 3, 2, 2, glyphColor);
		px(ctx, bx - 1, by + 5, 2, 2, glyphColor);
		px(ctx, bx - 3, by + 7, 2, 2, glyphColor);
		px(ctx, bx + 1, by + 7, 2, 2, glyphColor);
	} else if (agent.mood === 'celebrate') {
		px(ctx, bx - 3, by + 5, 2, 2, glyphColor);
		px(ctx, bx - 1, by + 7, 2, 2, glyphColor);
		px(ctx, bx + 1, by + 5, 2, 2, glyphColor);
		px(ctx, bx + 3, by + 3, 2, 2, glyphColor);
	} else if (agent.mood === 'coffee') {
		px(ctx, bx - 3, by + 4, 5, 5, '#8c5930');
		px(ctx, bx + 2, by + 5, 2, 3, '#8c5930');
		px(ctx, bx - 2, by + 2, 1, 2, '#adb5bd');
		px(ctx, bx, by + 1, 1, 2, '#adb5bd');
	} else if (agent.mood === 'tool') {
		drawToolGlyph(ctx, bx, by + 5, agent.toolKind, glyphColor);
	}
}

function drawToolGlyph(
	ctx: CanvasRenderingContext2D,
	cx: number,
	cy: number,
	kind: ToolCategory,
	color: string
): void {
	if (kind === 'code') {
		px(ctx, cx - 4, cy, 2, 2, color);
		px(ctx, cx - 2, cy - 2, 2, 2, color);
		px(ctx, cx - 2, cy + 2, 2, 2, color);
		px(ctx, cx + 2, cy, 2, 2, color);
		px(ctx, cx, cy - 2, 2, 2, color);
		px(ctx, cx, cy + 2, 2, 2, color);
	} else if (kind === 'web') {
		px(ctx, cx - 3, cy - 2, 6, 5, color);
		px(ctx, cx - 2, cy - 1, 4, 3, '#e7f5ff');
		px(ctx, cx - 3, cy, 6, 1, color);
		px(ctx, cx, cy - 2, 1, 5, color);
	} else if (kind === 'notes') {
		px(ctx, cx - 3, cy - 3, 6, 7, color);
		px(ctx, cx - 2, cy - 2, 4, 5, '#ffffff');
		px(ctx, cx - 1, cy - 1, 3, 1, color);
		px(ctx, cx - 1, cy + 1, 2, 1, color);
	} else {
		px(ctx, cx - 1, cy - 3, 2, 7, color);
		px(ctx, cx - 3, cy - 1, 6, 2, color);
	}
}

function drawAgent(
	ctx: CanvasRenderingContext2D,
	a: PixelAgent,
	selected: boolean,
	hovered: boolean,
	clock: number
): void {
	const hop =
		a.mood === 'celebrate'
			? -Math.abs(Math.round(Math.sin(clock * 0.015) * 4))
			: a.mood === 'waiting'
				? -Math.abs(Math.round(Math.sin(clock * 0.01) * 2))
				: a.seated
					? 0
					: Math.round(Math.sin(a.walkPhase) * 1.2);
	const shake = a.mood === 'error' ? Math.round(Math.sin(clock * 0.04) * 1.5) : 0;
	const x = Math.round(a.x) + shake;
	const y = Math.round(a.y) + hop;

	if (selected || hovered) {
		ctx.strokeStyle = selected ? '#ffd43b' : 'rgba(255, 255, 255, 0.72)';
		ctx.lineWidth = selected ? 1.5 : 1;
		ctx.beginPath();
		ctx.ellipse(a.x, a.y + 4, 9, 4, 0, 0, Math.PI * 2);
		ctx.stroke();
	}

	px(ctx, x - 5, Math.round(a.y) + 2, 10, 3, 'rgba(0,0,0,0.22)');

	const step = a.seated ? 0 : Math.round(Math.sin(a.walkPhase) * 2);
	px(ctx, x - 3, y - 1, 2, 4 + Math.max(0, step), '#2c3140');
	px(ctx, x + 1, y - 1, 2, 4 + Math.max(0, -step), '#2c3140');

	// Torso / shirt.
	px(ctx, x - 5, y - 9, 10, 8, a.shirt);
	px(ctx, x - 4, y - 8, 8, 2, 'rgba(255,255,255,0.16)');

	// Arms (reach forward when typing at desk, wave when waiting/celebrating, swing when walking).
	const typingOff =
		a.mood === 'typing' || a.mood === 'tool' ? Math.round(Math.sin(clock * 0.03) * 1.5) : 0;
	const walkSwing = a.seated ? 0 : Math.round(Math.cos(a.walkPhase) * 1.5);
	if (a.mood === 'waiting' || a.mood === 'celebrate') {
		px(ctx, x - 7, y - 13, 2, 6, a.shirt);
		px(ctx, x + 5, y - 13, 2, 6, a.shirt);
		px(ctx, x - 7, y - 14, 2, 2, a.skin);
		px(ctx, x + 5, y - 14, 2, 2, a.skin);
	} else {
		const lOff = typingOff + walkSwing;
		const rOff = -typingOff - walkSwing;
		px(ctx, x - 7, y - 8 + lOff, 2, 5, a.shirt);
		px(ctx, x + 5, y - 8 + rOff, 2, 5, a.shirt);
		px(ctx, x - 7, y - 3 + lOff, 2, 2, a.skin);
		px(ctx, x + 5, y - 3 + rOff, 2, 2, a.skin);
		if (a.hasMug) {
			px(ctx, x + 6, y - 4, 4, 4, '#ffffff');
			px(ctx, x + 7, y - 3, 2, 2, '#7c4a21');
		}
	}

	// Head.
	px(ctx, x - 4, y - 17, 8, 8, a.skin);

	// Hair / headwear.
	const hairColor = a.hair === 3 ? '#d9480f' : a.hair === 4 ? '#1971c2' : '#2b211c';
	if (a.hair === 0) {
		px(ctx, x - 5, y - 19, 10, 3, hairColor);
		px(ctx, x - 4, y - 20, 2, 2, hairColor);
		px(ctx, x, y - 20, 3, 2, hairColor);
	} else if (a.hair === 1) {
		px(ctx, x - 5, y - 19, 10, 4, hairColor);
		px(ctx, x - 5, y - 15, 2, 4, hairColor);
		px(ctx, x + 3, y - 15, 2, 4, hairColor);
	} else if (a.hair === 2) {
		px(ctx, x - 4, y - 19, 8, 3, hairColor);
		px(ctx, x - 2, y - 22, 4, 3, hairColor);
	} else if (a.hair === 3) {
		px(ctx, x - 5, y - 20, 10, 4, hairColor);
		px(ctx, x - 5, y - 17, 10, 1, '#ffd8a8');
	} else if (a.hair === 4) {
		px(ctx, x - 5, y - 19, 10, 3, hairColor);
		const brimX = a.facing === 'left' ? x - 6 : x - 4;
		px(ctx, brimX, y - 17, 10, 1, '#1864ab');
	} else {
		px(ctx, x - 4, y - 19, 8, 2, '#2b211c');
		px(ctx, x - 5, y - 18, 10, 1, '#495057');
		px(ctx, x - 6, y - 16, 2, 4, '#ffd43b');
		px(ctx, x + 4, y - 16, 2, 4, '#ffd43b');
	}

	// Directional face & eyes!
	const faceShift = a.facing === 'left' ? -1 : a.facing === 'right' ? 1 : 0;
	const lookingUp =
		a.seated &&
		a.facing === 'up' &&
		(a.mood === 'typing' || a.mood === 'tool' || a.mood === 'thinking');
	const eyeY = lookingUp ? y - 14 : y - 13;
	const blinking = Math.floor(clock / 180 + Math.max(0, a.deskIndex) * 7) % 23 === 0;

	if (!blinking) {
		px(ctx, x - 2 + faceShift, eyeY, 1, 2, '#1a1a1d');
		px(ctx, x + 1 + faceShift, eyeY, 1, 2, '#1a1a1d');
	} else {
		px(ctx, x - 2 + faceShift, eyeY + 1, 1, 1, '#1a1a1d');
		px(ctx, x + 1 + faceShift, eyeY + 1, 1, 1, '#1a1a1d');
	}
	if (a.glasses) {
		px(ctx, x - 3 + faceShift, eyeY - 1, 3, 1, '#212529');
		px(ctx, x + 1 + faceShift, eyeY - 1, 3, 1, '#212529');
		px(ctx, x + faceShift, eyeY, 1, 1, '#212529');
	}

	drawBubble(ctx, x, y, a, clock);
}

function drawCrispPill(
	ctx: CanvasRenderingContext2D,
	cx: number,
	cy: number,
	text: string,
	fg: string,
	bg: string,
	font: string,
	border?: string
): void {
	ctx.font = font;
	const tw = Math.ceil(ctx.measureText(text).width);
	const padX = 6;
	const h = 15;
	const w = tw + padX * 2;
	const left = Math.max(4, Math.min(SCENE_W * RENDER_SCALE - w - 4, Math.round(cx - w / 2)));
	const top = Math.max(4, Math.round(cy - h / 2));

	ctx.fillStyle = bg;
	ctx.fillRect(left, top, w, h);
	if (border) {
		ctx.strokeStyle = border;
		ctx.lineWidth = 1;
		ctx.strokeRect(left + 0.5, top + 0.5, w - 1, h - 1);
	}
	ctx.fillStyle = fg;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(text, left + w / 2, top + h / 2 + 0.5);
}

/** Render the crisp 2× pixel-art office frame to a `640×400` canvas context. */
export function renderOffice(
	ctx: CanvasRenderingContext2D,
	engine: OfficeEngine,
	selectedAgentId: string | null,
	darkHost: boolean,
	hoveredAgentId: string | null = null
): void {
	const pal = PALETTES[engine.config.theme] ?? PALETTES.loft;
	const sky = engine.config.skyMode;
	const hour = currentHour();
	const isNight =
		sky === 'night'
			? true
			: sky === 'day'
				? false
				: pal.nightMode || hour < 6 || hour >= 19 || (darkHost && hour >= 17);

	ctx.save();
	ctx.scale(RENDER_SCALE, RENDER_SCALE);
	ctx.imageSmoothingEnabled = false;

	// 1. Back wall + baseboard.
	px(ctx, 0, 0, SCENE_W, 34, pal.wallTop);
	px(ctx, 0, 34, SCENE_W, 18, pal.wallBot);
	px(ctx, 0, 50, SCENE_W, 3, pal.trim);

	// 2. Panoramic windows.
	drawWindow(ctx, 18, 8, 56, 30, pal, engine.clock, isNight);
	drawWindow(ctx, 166, 8, 56, 30, pal, engine.clock, isNight);

	// 3. Company sign plaque frame on wall (crisp text drawn in pass 2).
	const signW = 76;
	const signX = 82;
	px(ctx, signX - 1, 10, signW + 2, 18, pal.trim);
	px(ctx, signX, 11, signW, 16, pal.signBg);

	// 4. Whiteboard with shipped sticky notes.
	px(ctx, WHITEBOARD_RECT.x, WHITEBOARD_RECT.y, WHITEBOARD_RECT.w, WHITEBOARD_RECT.h, pal.trim);
	px(
		ctx,
		WHITEBOARD_RECT.x + 2,
		WHITEBOARD_RECT.y + 2,
		WHITEBOARD_RECT.w - 4,
		WHITEBOARD_RECT.h - 4,
		'#f8f9fa'
	);
	px(ctx, 237, 16, 16, 2, '#adb5bd');
	px(ctx, 237, 20, 24, 1, '#ced4da');
	for (const st of engine.stickyNotes) {
		px(ctx, st.x, st.y, 6, 5, st.color);
	}

	// 5. Checkered tile/wood floor.
	for (let y = 53; y < SCENE_H; y += 16) {
		for (let x = 0; x < SCENE_W; x += 16) {
			const alt = ((x >> 4) + (y >> 4)) % 2 === 0;
			px(ctx, x, y, 16, 16, alt ? pal.floorA : pal.floorB);
		}
	}

	// 6. Center area rug.
	px(ctx, 76, 62, 192, 114, pal.rugBorder);
	px(ctx, 79, 65, 186, 108, pal.rug);

	// 7. Side furniture: coffee bar, server rack, plants, approval bell, cozy office cat.
	drawCoffeeBar(ctx, COFFEE_SPOT.x - 24, COFFEE_SPOT.y - 10, pal);
	drawServerRack(ctx, 286, 58, pal, engine.clock, engine.serverPulse);
	drawPlant(ctx, 286, 124);
	drawPlant(ctx, 10, 56);
	drawApprovalBell(ctx, BELL_SPOT.x, BELL_SPOT.y, pal, engine.bellPulse);
	drawOfficeCat(ctx, CAT_SPOT.x, CAT_SPOT.y, engine.clock, engine.clock < engine.catPurrUntil);

	// 8. Desks + Y-sorted pixel agents for clean depth overlap.
	const deskMap = new Map(
		engine.agents.filter((a) => a.deskIndex >= 0).map((a) => [a.deskIndex, a])
	);
	const drawables: { y: number; draw: () => void }[] = [];

	for (let i = 0; i < DESKS.length; i++) {
		const desk = DESKS[i];
		const occ = deskMap.get(i);
		if (i >= 4 && !occ) continue;
		drawables.push({
			y: desk.y + 10,
			draw: () => drawDesk(ctx, desk, pal, occ, engine.clock, isNight)
		});
	}

	for (const agent of engine.agents) {
		drawables.push({
			y: agent.y,
			draw: () =>
				drawAgent(
					ctx,
					agent,
					agent.id === selectedAgentId,
					agent.id === hoveredAgentId,
					engine.clock
				)
		});
	}

	drawables.sort((a, b) => a.y - b.y);
	for (const d of drawables) d.draw();

	// 9. Flying spawn couriers.
	for (const c of engine.couriers) {
		const t = c.progress;
		const arc = Math.sin(t * Math.PI) * 18;
		const cx = c.fromX + (c.toX - c.fromX) * t;
		const cy = c.fromY + (c.toY - c.fromY) * t - arc;
		px(ctx, cx - 4, cy - 2, 8, 5, c.color);
		px(ctx, cx - 2, cy - 1, 4, 2, '#ffffff');
		const tx = c.fromX + (c.toX - c.fromX) * Math.max(0, t - 0.08);
		const ty =
			c.fromY +
			(c.toY - c.fromY) * Math.max(0, t - 0.08) -
			Math.sin(Math.max(0, t - 0.08) * Math.PI) * 18;
		px(ctx, tx - 1, ty, 2, 2, c.color);
	}

	// 10. Particles (confetti, sparks, coffee steam, smoke, purr hearts).
	for (const p of engine.particles) {
		const alpha = Math.max(0, 1 - p.life / p.maxLife);
		ctx.save();
		ctx.globalAlpha = alpha;
		if (p.kind === 'heart') {
			px(ctx, p.x - 1, p.y, 1, 1, p.color);
			px(ctx, p.x + 1, p.y, 1, 1, p.color);
			px(ctx, p.x - 1, p.y + 1, 3, 1, p.color);
			px(ctx, p.x, p.y + 2, 1, 1, p.color);
		} else {
			px(ctx, p.x, p.y, p.size, p.size, p.color);
		}
		ctx.restore();
	}

	ctx.restore();

	// --- Pass 2: crisp 2× resolution typography (company plaque, nameplates, live captions) ---
	ctx.save();
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';

	// Company wall sign.
	ctx.fillStyle = pal.signText;
	ctx.font = 'bold 12px monospace';
	const companyLabel = (engine.config.name || 'PIXEL HQ').toUpperCase().slice(0, 16);
	ctx.fillText(companyLabel, (signX + signW / 2) * RENDER_SCALE, 19 * RENDER_SCALE);

	// Agent nameplates.
	for (const a of engine.agents) {
		const label = a.name.length > 12 ? `${a.name.slice(0, 11)}…` : a.name;
		const isSel = a.id === selectedAgentId;
		const isHov = a.id === hoveredAgentId;
		drawCrispPill(
			ctx,
			a.x * RENDER_SCALE,
			(a.y + 9) * RENDER_SCALE,
			label,
			isSel ? '#ffd43b' : '#f8f9fa',
			isSel ? 'rgba(18,20,26,0.92)' : 'rgba(18,20,26,0.78)',
			'bold 10.5px monospace',
			isSel ? '#ffd43b' : isHov ? 'rgba(255,255,255,0.45)' : undefined
		);
	}

	// Live speech caption pill for hovered, selected, or waiting agent!
	const focusAgent =
		(hoveredAgentId && engine.agents.find((a) => a.id === hoveredAgentId)) ||
		(selectedAgentId && engine.agents.find((a) => a.id === selectedAgentId)) ||
		engine.agents.find((a) => a.mood === 'waiting');
	if (focusAgent && focusAgent.bubbleText) {
		const borderColor =
			focusAgent.mood === 'waiting'
				? '#f59f00'
				: focusAgent.mood === 'error'
					? '#fa5252'
					: focusAgent.mood === 'celebrate'
						? '#40c057'
						: '#74c0fc';
		drawCrispPill(
			ctx,
			focusAgent.x * RENDER_SCALE,
			Math.max(14, (focusAgent.y - 34) * RENDER_SCALE),
			focusAgent.bubbleText,
			'#ffffff',
			'rgba(18,20,28,0.92)',
			'600 10.5px system-ui, sans-serif',
			borderColor
		);
	}

	ctx.restore();
}

/** Hit-test a pointer position in CSS coordinates against agents and interactive furniture. */
export function hitTestScene(
	engine: OfficeEngine,
	offsetX: number,
	offsetY: number,
	cssWidth: number,
	cssHeight: number
): SceneHit | null {
	if (!cssWidth || !cssHeight) return null;
	const sx = (offsetX / cssWidth) * SCENE_W;
	const sy = (offsetY / cssHeight) * SCENE_H;

	// Check agents first.
	let best: PixelAgent | null = null;
	let bestDist = 18;
	for (const a of engine.agents) {
		const d = Math.hypot(sx - a.x, sy - (a.y - 8));
		if (d < bestDist) {
			bestDist = d;
			best = a;
		}
	}
	if (best) return { kind: 'agent', agent: best };

	// Interactive furniture hotspots.
	if (Math.hypot(sx - CAT_SPOT.x, sy - (CAT_SPOT.y - 4)) <= 14) return { kind: 'cat' };
	if (Math.hypot(sx - BELL_SPOT.x, sy - (BELL_SPOT.y - 4)) <= 16) return { kind: 'bell' };
	if (
		sx >= COFFEE_SPOT.x - 26 &&
		sx <= COFFEE_SPOT.x + 8 &&
		sy >= COFFEE_SPOT.y - 20 &&
		sy <= COFFEE_SPOT.y + 14
	) {
		return { kind: 'coffee' };
	}
	if (
		sx >= WHITEBOARD_RECT.x &&
		sx <= WHITEBOARD_RECT.x + WHITEBOARD_RECT.w &&
		sy >= WHITEBOARD_RECT.y &&
		sy <= WHITEBOARD_RECT.y + WHITEBOARD_RECT.h
	) {
		return { kind: 'whiteboard' };
	}
	return null;
}

/** Hit-test a pointer click in canvas CSS coordinates against office agents. */
export function hitTestAgent(
	engine: OfficeEngine,
	offsetX: number,
	offsetY: number,
	cssWidth: number,
	cssHeight: number
): PixelAgent | null {
	const hit = hitTestScene(engine, offsetX, offsetY, cssWidth, cssHeight);
	return hit?.kind === 'agent' ? hit.agent : null;
}
