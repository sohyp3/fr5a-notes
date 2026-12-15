import {
	BELL_SPOT,
	COFFEE_SPOT,
	COOLER_SPOT,
	DESKS,
	OfficeEngine,
	SCENE_H,
	SCENE_W
} from './engine';
import type { OfficeTheme, PixelAgent, ToolCategory } from './types';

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
	// Outer wood/metal frame.
	px(ctx, x - 2, y - 2, w + 4, h + 4, pal.trim);
	px(ctx, x, y, w, h, isNight ? pal.skyNight : pal.skyDay);

	if (isNight) {
		// Twinkling pixel stars + crescent moon.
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
		// Drifting pixel clouds.
		const shift = Math.floor((clock * 0.005) % (w + 18)) - 14;
		const drawCloud = (cx: number, cy: number) => {
			if (cx + 12 < 0 || cx > w) return;
			px(ctx, x + Math.max(0, cx + 2), y + cy, Math.min(8, w - cx - 2), 2, '#ffffff');
			px(ctx, x + Math.max(0, cx), y + cy + 2, Math.min(12, w - cx), 2, '#f0f7ff');
		};
		drawCloud(shift, 6);
		drawCloud(((shift + 30) % (w + 18)) - 14, 15);
	}

	// Distant skyline silhouette at window bottom.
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

	// Mullions.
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
	// Counter.
	px(ctx, x, y, 28, 16, pal.deskTop);
	px(ctx, x, y + 16, 28, 7, pal.deskFront);
	// Espresso machine.
	px(ctx, x + 5, y - 8, 12, 11, '#393e46');
	px(ctx, x + 7, y - 6, 8, 4, '#525965');
	px(ctx, x + 10, y - 1, 2, 3, '#22262c');
	px(ctx, x + 14, y - 5, 2, 2, '#ff6b6b');
	// Mug waiting on tray.
	px(ctx, x + 9, y + 1, 4, 4, '#f8f9fa');
	px(ctx, x + 13, y + 2, 1, 2, '#f8f9fa');
	// Water cooler above.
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
	// Podium.
	px(ctx, x - 9, y - 4, 18, 12, pal.deskFront);
	px(ctx, x - 10, y - 6, 20, 4, pal.deskTop);
	// Golden service bell.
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

function drawDesk(
	ctx: CanvasRenderingContext2D,
	desk: { x: number; y: number },
	pal: ThemePalette,
	occupant: PixelAgent | undefined,
	clock: number
): void {
	const { x, y } = desk;
	// Shadow.
	px(ctx, x - 2, y + 16, 46, 5, 'rgba(0,0,0,0.12)');
	// Legs & front.
	px(ctx, x + 1, y + 12, 4, 9, pal.deskLeg);
	px(ctx, x + 37, y + 12, 4, 9, pal.deskLeg);
	px(ctx, x, y + 10, 42, 6, pal.deskFront);
	// Top surface.
	px(ctx, x, y, 42, 11, pal.deskTop);

	// Monitor.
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
		// Animated pixel code / text lines on monitor.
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
			const w = 4 + ((scroll + r * 3 + occupant.deskIndex) % 8);
			px(ctx, mx + 2, my + 2 + r * 2, w, 1, lineColor);
		}
		// Soft monitor glow on desk.
		px(ctx, mx + 1, y + 2, 14, 4, 'rgba(116, 192, 252, 0.16)');
	}

	// Keyboard & mouse.
	px(ctx, x + 15, y + 6, 11, 3, '#3c424f');
	px(ctx, x + 29, y + 6, 3, 3, '#525965');

	// Desk chair (behind seated agent).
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
	// Speech tail.
	px(ctx, bx - 1, by + h, 3, 2, border);
	px(ctx, bx, by + h, 1, 1, bg);

	// Pixel glyph inside bubble.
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
		// Exclamation / question mark.
		px(ctx, bx - 1, by + 2, 2, 4, glyphColor);
		px(ctx, bx - 1, by + 7, 2, 2, glyphColor);
	} else if (agent.mood === 'error') {
		// Cross X.
		px(ctx, bx - 3, by + 3, 2, 2, glyphColor);
		px(ctx, bx + 1, by + 3, 2, 2, glyphColor);
		px(ctx, bx - 1, by + 5, 2, 2, glyphColor);
		px(ctx, bx - 3, by + 7, 2, 2, glyphColor);
		px(ctx, bx + 1, by + 7, 2, 2, glyphColor);
	} else if (agent.mood === 'celebrate') {
		// Star / check!
		px(ctx, bx - 3, by + 5, 2, 2, glyphColor);
		px(ctx, bx - 1, by + 7, 2, 2, glyphColor);
		px(ctx, bx + 1, by + 5, 2, 2, glyphColor);
		px(ctx, bx + 3, by + 3, 2, 2, glyphColor);
	} else if (agent.mood === 'coffee') {
		// Mini coffee mug.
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
		// < >
		px(ctx, cx - 4, cy, 2, 2, color);
		px(ctx, cx - 2, cy - 2, 2, 2, color);
		px(ctx, cx - 2, cy + 2, 2, 2, color);
		px(ctx, cx + 2, cy, 2, 2, color);
		px(ctx, cx, cy - 2, 2, 2, color);
		px(ctx, cx, cy + 2, 2, 2, color);
	} else if (kind === 'web') {
		// Globe circle + cross.
		px(ctx, cx - 3, cy - 2, 6, 5, color);
		px(ctx, cx - 2, cy - 1, 4, 3, '#e7f5ff');
		px(ctx, cx - 3, cy, 6, 1, color);
		px(ctx, cx, cy - 2, 1, 5, color);
	} else if (kind === 'notes') {
		// Document lines.
		px(ctx, cx - 3, cy - 3, 6, 7, color);
		px(ctx, cx - 2, cy - 2, 4, 5, '#ffffff');
		px(ctx, cx - 1, cy - 1, 3, 1, color);
		px(ctx, cx - 1, cy + 1, 2, 1, color);
	} else {
		// Spark/gear diamond.
		px(ctx, cx - 1, cy - 3, 2, 7, color);
		px(ctx, cx - 3, cy - 1, 6, 2, color);
	}
}

function drawAgent(
	ctx: CanvasRenderingContext2D,
	a: PixelAgent,
	selected: boolean,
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

	// Selection ring on floor.
	if (selected) {
		ctx.strokeStyle = '#ffd43b';
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		ctx.ellipse(a.x, a.y + 4, 9, 4, 0, 0, Math.PI * 2);
		ctx.stroke();
	}

	// Ground shadow.
	px(ctx, x - 5, Math.round(a.y) + 2, 10, 3, 'rgba(0,0,0,0.22)');

	// Legs / shoes (walking animation when standing).
	const step = a.seated ? 0 : Math.round(Math.sin(a.walkPhase) * 2);
	px(ctx, x - 3, y - 1, 2, 4 + Math.max(0, step), '#2c3140');
	px(ctx, x + 1, y - 1, 2, 4 + Math.max(0, -step), '#2c3140');

	// Torso / shirt.
	px(ctx, x - 5, y - 9, 10, 8, a.shirt);
	px(ctx, x - 4, y - 8, 8, 2, 'rgba(255,255,255,0.16)');

	// Arms (typing fast / waving when waiting / holding mug).
	const typingOff =
		a.mood === 'typing' || a.mood === 'tool' ? Math.round(Math.sin(clock * 0.03) * 1.5) : 0;
	if (a.mood === 'waiting' || a.mood === 'celebrate') {
		px(ctx, x - 7, y - 13, 2, 6, a.shirt);
		px(ctx, x + 5, y - 13, 2, 6, a.shirt);
		px(ctx, x - 7, y - 14, 2, 2, a.skin);
		px(ctx, x + 5, y - 14, 2, 2, a.skin);
	} else {
		px(ctx, x - 7, y - 8 + typingOff, 2, 5, a.shirt);
		px(ctx, x + 5, y - 8 - typingOff, 2, 5, a.shirt);
		px(ctx, x - 7, y - 3 + typingOff, 2, 2, a.skin);
		px(ctx, x + 5, y - 3 - typingOff, 2, 2, a.skin);
		if (a.hasMug) {
			px(ctx, x + 6, y - 4, 4, 4, '#ffffff');
			px(ctx, x + 7, y - 3, 2, 2, '#7c4a21');
		}
	}

	// Head.
	px(ctx, x - 4, y - 17, 8, 8, a.skin);

	// Hair / headwear by style.
	const hairColor = a.hair === 3 ? '#d9480f' : a.hair === 4 ? '#1971c2' : '#2b211c';
	if (a.hair === 0) {
		// Spiky.
		px(ctx, x - 5, y - 19, 10, 3, hairColor);
		px(ctx, x - 4, y - 20, 2, 2, hairColor);
		px(ctx, x, y - 20, 3, 2, hairColor);
	} else if (a.hair === 1) {
		// Bob.
		px(ctx, x - 5, y - 19, 10, 4, hairColor);
		px(ctx, x - 5, y - 15, 2, 4, hairColor);
		px(ctx, x + 3, y - 15, 2, 4, hairColor);
	} else if (a.hair === 2) {
		// Top bun.
		px(ctx, x - 4, y - 19, 8, 3, hairColor);
		px(ctx, x - 2, y - 22, 4, 3, hairColor);
	} else if (a.hair === 3) {
		// Beanie.
		px(ctx, x - 5, y - 20, 10, 4, hairColor);
		px(ctx, x - 5, y - 17, 10, 1, '#ffd8a8');
	} else if (a.hair === 4) {
		// Cap.
		px(ctx, x - 5, y - 19, 10, 3, hairColor);
		px(ctx, x - 4, y - 17, 10, 1, '#1864ab');
	} else {
		// Headphones!
		px(ctx, x - 4, y - 19, 8, 2, '#2b211c');
		px(ctx, x - 5, y - 18, 10, 1, '#495057');
		px(ctx, x - 6, y - 16, 2, 4, '#ffd43b');
		px(ctx, x + 4, y - 16, 2, 4, '#ffd43b');
	}

	// Face (eyes + glasses + occasional blink).
	const blinking = Math.floor(clock / 180 + a.deskIndex * 7) % 23 === 0;
	if (!blinking) {
		px(ctx, x - 2, y - 13, 1, 2, '#1a1a1d');
		px(ctx, x + 1, y - 13, 1, 2, '#1a1a1d');
	} else {
		px(ctx, x - 2, y - 12, 1, 1, '#1a1a1d');
		px(ctx, x + 1, y - 12, 1, 1, '#1a1a1d');
	}
	if (a.glasses) {
		px(ctx, x - 3, y - 14, 3, 1, '#212529');
		px(ctx, x + 1, y - 14, 3, 1, '#212529');
		px(ctx, x, y - 13, 1, 1, '#212529');
	}

	// Nameplate below agent.
	const label = a.name.length > 9 ? `${a.name.slice(0, 8)}…` : a.name;
	ctx.font = 'bold 6px monospace';
	const tw = Math.ceil(ctx.measureText(label).width);
	px(ctx, x - Math.floor(tw / 2) - 2, Math.round(a.y) + 5, tw + 4, 8, 'rgba(18,20,26,0.72)');
	ctx.fillStyle = selected ? '#ffd43b' : '#f1f3f5';
	ctx.textAlign = 'center';
	ctx.fillText(label, x, Math.round(a.y) + 11);

	// Live status bubble.
	drawBubble(ctx, x, y, a, clock);
}

/** Render the full 320×200 pixel-art office frame to a canvas context. */
export function renderOffice(
	ctx: CanvasRenderingContext2D,
	engine: OfficeEngine,
	selectedAgentId: string | null,
	darkHost: boolean
): void {
	const pal = PALETTES[engine.config.theme] ?? PALETTES.loft;
	const hour = new Date().getHours();
	const isNight = pal.nightMode || darkHost || hour < 6 || hour >= 19;

	ctx.imageSmoothingEnabled = false;

	// 1. Back wall + baseboard.
	px(ctx, 0, 0, SCENE_W, 34, pal.wallTop);
	px(ctx, 0, 34, SCENE_W, 18, pal.wallBot);
	px(ctx, 0, 50, SCENE_W, 3, pal.trim);

	// 2. Panoramic windows.
	drawWindow(ctx, 18, 8, 56, 30, pal, engine.clock, isNight);
	drawWindow(ctx, 166, 8, 56, 30, pal, engine.clock, isNight);

	// 3. Company sign plaque centered on wall.
	const signW = 76;
	const signX = 82;
	px(ctx, signX - 1, 10, signW + 2, 18, pal.trim);
	px(ctx, signX, 11, signW, 16, pal.signBg);
	ctx.fillStyle = pal.signText;
	ctx.font = 'bold 7px monospace';
	ctx.textAlign = 'center';
	const companyLabel = (engine.config.name || 'PIXEL HQ').toUpperCase().slice(0, 14);
	ctx.fillText(companyLabel, signX + signW / 2, 21);

	// 4. Whiteboard with shipped sticky notes.
	px(ctx, 232, 10, 44, 32, pal.trim);
	px(ctx, 234, 12, 40, 28, '#f8f9fa');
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

	// 7. Side furniture: coffee bar, server rack, plants, approval bell.
	drawCoffeeBar(ctx, COFFEE_SPOT.x - 24, COFFEE_SPOT.y - 10, pal);
	drawServerRack(ctx, 286, 58, pal, engine.clock, engine.serverPulse);
	drawPlant(ctx, 286, 124);
	drawPlant(ctx, 10, 56);
	drawApprovalBell(ctx, BELL_SPOT.x, BELL_SPOT.y, pal, engine.bellPulse);

	// 8. Desks + Y-sorted pixel agents for clean depth overlap.
	const deskMap = new Map(engine.agents.map((a) => [a.deskIndex, a]));
	const drawables: { y: number; draw: () => void }[] = [];

	for (let i = 0; i < DESKS.length; i++) {
		const desk = DESKS[i];
		const occ = deskMap.get(i);
		// Always show at least 4 desks, plus any desk with an assigned agent.
		if (i >= 4 && !occ) continue;
		drawables.push({
			y: desk.y + 10,
			draw: () => drawDesk(ctx, desk, pal, occ, engine.clock)
		});
	}

	for (const agent of engine.agents) {
		drawables.push({
			y: agent.y,
			draw: () => drawAgent(ctx, agent, agent.id === selectedAgentId, engine.clock)
		});
	}

	drawables.sort((a, b) => a.y - b.y);
	for (const d of drawables) d.draw();

	// 9. Flying spawn couriers (glowing paper-planes / energy packets).
	for (const c of engine.couriers) {
		const t = c.progress;
		const arc = Math.sin(t * Math.PI) * 18;
		const cx = c.fromX + (c.toX - c.fromX) * t;
		const cy = c.fromY + (c.toY - c.fromY) * t - arc;
		px(ctx, cx - 4, cy - 2, 8, 5, c.color);
		px(ctx, cx - 2, cy - 1, 4, 2, '#ffffff');
		// Trailing sparkles.
		const tx = c.fromX + (c.toX - c.fromX) * Math.max(0, t - 0.08);
		const ty =
			c.fromY +
			(c.toY - c.fromY) * Math.max(0, t - 0.08) -
			Math.sin(Math.max(0, t - 0.08) * Math.PI) * 18;
		px(ctx, tx - 1, ty, 2, 2, c.color);
	}

	// 10. Particles (confetti, sparks, coffee steam, smoke).
	for (const p of engine.particles) {
		const alpha = Math.max(0, 1 - p.life / p.maxLife);
		ctx.save();
		ctx.globalAlpha = alpha;
		px(ctx, p.x, p.y, p.size, p.size, p.color);
		ctx.restore();
	}
}

/** Hit-test a pointer click in canvas CSS coordinates against office agents. */
export function hitTestAgent(
	engine: OfficeEngine,
	offsetX: number,
	offsetY: number,
	cssWidth: number,
	cssHeight: number
): PixelAgent | null {
	if (!cssWidth || !cssHeight) return null;
	const sx = (offsetX / cssWidth) * SCENE_W;
	const sy = (offsetY / cssHeight) * SCENE_H;
	let best: PixelAgent | null = null;
	let bestDist = 18;
	for (const a of engine.agents) {
		const d = Math.hypot(sx - a.x, sy - (a.y - 8));
		if (d < bestDist) {
			bestDist = d;
			best = a;
		}
	}
	return best;
}
