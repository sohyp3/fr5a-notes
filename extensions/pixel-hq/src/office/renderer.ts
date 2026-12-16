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
import type {
	AuraStyle,
	DeskProp,
	DeskStyle,
	OfficeTheme,
	PixelAgent,
	ScreenStyle,
	ToolCategory
} from './types';

/** 3x backing scale: 480x270 logical pixels -> crisp 1440x810 widescreen canvas. */
export const RENDER_SCALE = 3;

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
		monitorFrame: '#252932',
		monitorIdle: '#2a3e52',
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
		monitorFrame: '#2e323c',
		monitorIdle: '#415568',
		rackBody: '#3f4552',
		signBg: '#463f3a',
		signText: '#f7ede2',
		skyDay: '#a9def9',
		skyNight: '#28304d',
		nightMode: false
	},
	cyber: {
		wallTop: '#15192b',
		wallBot: '#0f1221',
		trim: '#293259',
		floorA: '#181c30',
		floorB: '#131728',
		rug: '#21183b',
		rugBorder: '#6f42c1',
		deskTop: '#262f4a',
		deskFront: '#192036',
		deskLeg: '#0e111f',
		chair: '#3b2459',
		monitorFrame: '#090b14',
		monitorIdle: '#102838',
		rackBody: '#0e1221',
		signBg: '#090b14',
		signText: '#5cf2ff',
		skyDay: '#1c1f40',
		skyNight: '#090c1c',
		nightMode: true
	},
	bunker: {
		wallTop: '#222428',
		wallBot: '#181a1d',
		trim: '#383b42',
		floorA: '#26282c',
		floorB: '#202226',
		rug: '#332d24',
		rugBorder: '#c98e22',
		deskTop: '#544131',
		deskFront: '#3b2c20',
		deskLeg: '#241a13',
		chair: '#363942',
		monitorFrame: '#101114',
		monitorIdle: '#172e23',
		rackBody: '#141619',
		signBg: '#101114',
		signText: '#f0b429',
		skyDay: '#1e2436',
		skyNight: '#0f121d',
		nightMode: true
	}
};

const DESK_MATERIALS: Record<
	DeskStyle,
	{ top: string; front: string; leg: string; edge?: string; chair: string }
> = {
	stealth: {
		top: '#171c26',
		front: '#0e1118',
		leg: '#080a0f',
		edge: 'accent',
		chair: '#1d2433'
	},
	tech: {
		top: '#2a3346',
		front: '#1b2230',
		leg: '#11151f',
		edge: 'accent',
		chair: '#323c52'
	},
	industrial: {
		top: '#3c434f',
		front: '#2a2f38',
		leg: '#1a1d24',
		edge: '#d99b26',
		chair: '#3a414d'
	},
	studio: {
		top: '#dfd5c6',
		front: '#c2b6a4',
		leg: '#5e564c',
		chair: '#4d5766'
	},
	wood: {
		top: '#a86e3e',
		front: '#7d4f29',
		leg: '#4f3118',
		chair: '#3b4859'
	},
	lab: {
		top: '#e4ebf2',
		front: '#c1cdd9',
		leg: '#6e7b8a',
		edge: '#38d9a9',
		chair: '#4a5a6a'
	}
};

const AURA_RGBA: Record<AuraStyle, string | null> = {
	none: null,
	matrix: 'rgba(0, 230, 118, 0.14)',
	cyber: 'rgba(34, 211, 238, 0.14)',
	crimson: 'rgba(255, 77, 109, 0.15)',
	emerald: 'rgba(56, 217, 169, 0.14)',
	violet: 'rgba(192, 132, 252, 0.15)',
	warm: 'rgba(255, 212, 59, 0.11)'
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
			[18, 11],
			[31, 6],
			[44, 13],
			[56, 5],
			[23, 19],
			[51, 18],
			[66, 9]
		];
		for (let i = 0; i < stars.length; i++) {
			const [sx, sy] = stars[i];
			if (sx < w - 3 && sy < h - 3) {
				const bright = Math.sin(clock * 0.004 + i * 1.7) > -0.2;
				px(ctx, x + sx, y + sy, 1, 1, bright ? '#fff5c0' : '#7a8ab8');
			}
		}
		px(ctx, x + w - 13, y + 4, 6, 6, '#ffe899');
		px(ctx, x + w - 10, y + 4, 4, 5, pal.skyNight);
	} else {
		const shift = Math.floor((clock * 0.005) % (w + 18)) - 14;
		const drawCloud = (cx: number, cy: number) => {
			if (cx + 14 < 0 || cx > w) return;
			const c1Start = Math.max(0, cx + 2);
			const c1W = Math.min(cx + 11, w) - c1Start;
			if (c1W > 0) px(ctx, x + c1Start, y + cy, c1W, 2, '#ffffff');
			const c2Start = Math.max(0, cx);
			const c2W = Math.min(cx + 14, w) - c2Start;
			if (c2W > 0) px(ctx, x + c2Start, y + cy + 2, c2W, 2, '#eef6ff');
		};
		drawCloud(shift, 6);
		drawCloud(((shift + 38) % (w + 18)) - 14, 15);
	}

	const bldColor = isNight ? '#0c1021' : '#5889b8';
	const bldSpecs = [
		[0, 12, 8],
		[14, 10, 12],
		[26, 14, 7],
		[42, 12, 11],
		[56, 11, 9],
		[69, 11, 7]
	];
	for (const [bx, bw, bh] of bldSpecs) {
		if (bx >= w) continue;
		const cw = Math.min(bw, w - bx);
		px(ctx, x + bx, y + h - bh, cw, bh, bldColor);
	}
	if (isNight) {
		if (w > 20) px(ctx, x + 16, y + h - 9, 2, 2, '#ffd966');
		if (w > 48) px(ctx, x + 45, y + h - 8, 2, 2, '#69db7c');
		if (w > 62) px(ctx, x + 59, y + h - 6, 2, 2, '#74c0fc');
		px(ctx, x + 4, y + h - 5, 2, 2, '#5cf2ff');
	}

	px(ctx, x + Math.floor(w / 2), y, 2, h, pal.trim);
	px(ctx, x, y + Math.floor(h / 2), w, 2, pal.trim);
}

function drawPlant(ctx: CanvasRenderingContext2D, x: number, y: number): void {
	px(ctx, x + 3, y + 12, 10, 7, '#b8643c');
	px(ctx, x + 2, y + 10, 12, 2, '#cf774c');
	px(ctx, x + 5, y + 4, 6, 6, '#2f8f5b');
	px(ctx, x + 1, y + 5, 5, 5, '#3fb271');
	px(ctx, x + 10, y + 5, 5, 5, '#3fb271');
	px(ctx, x + 4, y + 1, 8, 4, '#56c785');
}

function drawCoffeeBar(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	pal: ThemePalette,
	active: boolean
): void {
	px(ctx, x, y, 34, 18, pal.deskTop);
	px(ctx, x, y + 18, 34, 8, pal.deskFront);
	px(ctx, x + 6, y - 9, 14, 12, '#343a44');
	px(ctx, x + 8, y - 7, 10, 5, '#4c5462');
	px(ctx, x + 12, y - 1, 2, 3, '#1f2329');
	px(ctx, x + 16, y - 6, 2, 2, active ? '#51cf66' : '#ff6b6b');
	px(ctx, x + 11, y + 2, 5, 4, '#f8f9fa');
	px(ctx, x + 16, y + 3, 1, 2, '#f8f9fa');
	// Water cooler above.
	const cx = COOLER_SPOT.x - 40;
	const cy = COOLER_SPOT.y - 22;
	px(ctx, cx, cy + 8, 12, 16, '#e9ecef');
	px(ctx, cx + 1, cy + 14, 10, 2, '#adb5bd');
	px(ctx, cx + 2, cy, 8, 8, '#74c0fc');
	px(ctx, cx + 4, cy + 1, 2, 5, '#a5d8ff');
}

function drawServerRack(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	pal: ThemePalette,
	clock: number,
	pulse: number,
	standby: boolean
): void {
	px(ctx, x, y, 28, 58, pal.rackBody);
	px(ctx, x + 2, y + 2, 24, 54, '#11151d');
	const rate = pulse > 0.1 ? 0.022 : 0.004;
	for (let row = 0; row < 8; row++) {
		const ry = y + 4 + row * 6;
		px(ctx, x + 4, ry, 20, 4, '#1e2432');
		if (standby) {
			px(ctx, x + 6, ry + 1, 2, 2, row === 0 ? '#3a4a5e' : '#1b2230');
			px(ctx, x + 16, ry + 1, 5, 2, '#283042');
		} else {
			const blinkA = Math.sin(clock * rate + row * 1.4) > 0;
			const blinkB = Math.cos(clock * rate * 1.3 + row * 2.1) > 0.15;
			px(ctx, x + 6, ry + 1, 2, 2, blinkA ? '#51cf66' : '#1f3f27');
			px(ctx, x + 10, ry + 1, 2, 2, blinkB ? (pulse > 0.2 ? '#4dabf7' : '#fcc419') : '#383020');
			px(ctx, x + 16, ry + 1, 6, 2, '#343e52');
		}
	}
}

function drawApprovalBell(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	pal: ThemePalette,
	pulse: number
): void {
	px(ctx, x - 11, y - 4, 22, 13, pal.deskFront);
	px(ctx, x - 12, y - 7, 24, 5, pal.deskTop);
	const hop = pulse > 0.2 ? Math.round(Math.sin(pulse * 14) * 1.5) : 0;
	px(ctx, x - 5, y - 11 + hop, 10, 4, pulse > 0.2 ? '#ffd43b' : '#c9a227');
	px(ctx, x - 2, y - 13 + hop, 4, 2, '#ffe066');
	px(ctx, x - 6, y - 7, 12, 2, '#5c4b18');
	if (pulse > 0.2) {
		ctx.strokeStyle = 'rgba(255, 212, 59, 0.8)';
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.arc(x, y - 10, 9 + pulse * 5, 0, Math.PI * 2);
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
	px(ctx, x - 10, y - 2, 20, 8, '#6b4c3b');
	px(ctx, x - 8, y - 1, 16, 6, '#8c634d');
	const bob = purring ? Math.round(Math.sin(clock * 0.025) * 1) : 0;
	px(ctx, x - 6, y - 6 + bob, 12, 6, '#f08c00');
	px(ctx, x - 7, y - 11 + bob, 7, 6, '#ffa94d');
	px(ctx, x - 7, y - 13 + bob, 2, 2, '#f08c00');
	px(ctx, x - 2, y - 13 + bob, 2, 2, '#f08c00');
	if (purring) {
		px(ctx, x - 6, y - 8 + bob, 2, 1, '#2b211c');
		px(ctx, x - 3, y - 8 + bob, 2, 1, '#2b211c');
	} else {
		const blink = Math.floor(clock / 320) % 14 === 0;
		px(ctx, x - 6, y - 9, 1, blink ? 1 : 2, '#2b211c');
		px(ctx, x - 3, y - 9, 1, blink ? 1 : 2, '#2b211c');
	}
	const tail = Math.round(Math.sin(clock * (purring ? 0.018 : 0.005)) * 2);
	px(ctx, x + 5, y - 6 + tail, 5, 2, '#f08c00');
}

/** Paint animated content inside one monitor screen rectangle `(sx, sy, sw, sh)`. */
function drawScreenContent(
	ctx: CanvasRenderingContext2D,
	sx: number,
	sy: number,
	sw: number,
	sh: number,
	style: ScreenStyle,
	accent: string,
	active: boolean,
	errored: boolean,
	clock: number,
	seed: number
): void {
	if (errored) {
		px(ctx, sx, sy, sw, sh, '#4a1219');
		const blink = Math.floor(clock / 220) % 2 === 0;
		px(ctx, sx + 2, sy + 2, Math.max(3, sw - 4), 2, blink ? '#ff6b6b' : '#fa5252');
		px(ctx, sx + 2, sy + 5, Math.max(2, sw - 6), 1, '#ffa8a8');
		return;
	}

	const speed = active ? 1 : 0.3;
	const tick = Math.floor((clock * speed) / 140) + seed * 3;

	if (style === 'matrix') {
		px(ctx, sx, sy, sw, sh, '#05140c');
		const cols = Math.max(2, Math.floor((sw - 2) / 3));
		for (let c = 0; c < cols; c++) {
			const cx = sx + 1 + c * 3;
			const drop = (tick + c * 5 + seed) % (sh + 3);
			for (let r = 0; r < sh; r++) {
				const dist = (drop - r + sh + 3) % (sh + 3);
				if (dist === 0) px(ctx, cx, sy + r, 2, 1, '#c3fae8');
				else if (dist <= 3) px(ctx, cx, sy + r, 2, 1, accent);
				else if (dist <= 5) px(ctx, cx, sy + r, 1, 1, '#0b4f2b');
			}
		}
		return;
	}

	if (style === 'radar') {
		px(ctx, sx, sy, sw, sh, '#071821');
		const cx = sx + Math.floor(sw / 2);
		const cy = sy + Math.floor(sh / 2);
		px(ctx, sx + 1, cy, sw - 2, 1, 'rgba(34, 211, 238, 0.25)');
		px(ctx, cx, sy + 1, 1, sh - 2, 'rgba(34, 211, 238, 0.25)');
		const ang = (clock * (active ? 0.006 : 0.0025) + seed) % (Math.PI * 2);
		const rx = Math.round(Math.cos(ang) * Math.min(sw, sh) * 0.36);
		const ry = Math.round(Math.sin(ang) * Math.min(sw, sh) * 0.36);
		px(ctx, cx + rx, cy + ry, 2, 2, accent);
		if (active) {
			const blip = Math.floor(clock / 300) % 2 === 0;
			px(ctx, cx - 3, cy - 2, 2, 2, blip ? '#ff4d6d' : accent);
		}
		return;
	}

	if (style === 'code') {
		px(ctx, sx, sy, sw, sh, '#0d1526');
		const colors = ['#c084fc', '#58a6ff', '#69db7c', '#ffd43b'];
		for (let r = 0; r < Math.min(4, Math.floor((sh - 2) / 2)); r++) {
			const indent = ((r + seed) % 3) * 2;
			const w = Math.max(3, Math.min(sw - 3 - indent, 4 + ((tick + r * 3) % Math.max(3, sw - 5))));
			px(ctx, sx + 1 + indent, sy + 1 + r * 2, w, 1, colors[(r + tick) % colors.length]);
		}
		return;
	}

	if (style === 'charts') {
		px(ctx, sx, sy, sw, sh, '#0a1924');
		const bars = Math.max(3, Math.floor((sw - 2) / 3));
		for (let i = 0; i < bars; i++) {
			const h = 2 + ((tick + i * 3 + seed) % Math.max(2, sh - 2));
			const up = (i + Math.floor(tick / 3)) % 3 !== 0;
			px(ctx, sx + 1 + i * 3, sy + sh - 1 - h, 2, h, up ? '#38d9a9' : '#ff6b6b');
		}
		return;
	}

	if (style === 'canvas') {
		px(ctx, sx, sy, sw, sh, '#1e1b2e');
		px(ctx, sx + 1, sy + 1, Math.max(3, Math.floor(sw * 0.45)), sh - 2, '#ff6b9d');
		px(
			ctx,
			sx + 2 + Math.floor(sw * 0.45),
			sy + 1,
			Math.max(2, sw - Math.floor(sw * 0.45) - 3),
			Math.floor(sh / 2) - 1,
			'#ffd43b'
		);
		px(
			ctx,
			sx + 2 + Math.floor(sw * 0.45),
			sy + Math.floor(sh / 2) + 1,
			Math.max(2, sw - Math.floor(sw * 0.45) - 3),
			Math.max(2, Math.floor(sh / 2) - 2),
			'#4dabf7'
		);
		return;
	}

	if (style === 'docs') {
		px(ctx, sx, sy, sw, sh, '#f3efe6');
		px(ctx, sx + 2, sy + 2, Math.max(3, Math.floor(sw * 0.55)), 1, '#343a40');
		for (let r = 0; r < Math.min(3, Math.floor((sh - 4) / 2)); r++) {
			const w = Math.max(3, sw - 4 - ((r + tick) % 3));
			px(ctx, sx + 2, sy + 4 + r * 2, w, 1, '#868e96');
		}
		return;
	}

	if (style === 'globe') {
		px(ctx, sx, sy, sw, sh, '#0c223d');
		const cx = sx + Math.floor(sw / 2);
		const cy = sy + Math.floor(sh / 2);
		px(ctx, cx - 3, cy - 3, 6, 6, '#1c7ed6');
		px(ctx, cx - 2, cy - 2, 2, 2, '#69db7c');
		px(ctx, cx + 1, cy, 2, 2, '#69db7c');
		if (active) {
			const p = (tick % 4) - 2;
			px(ctx, cx + p, cy - 2, 1, 1, '#a5f3fc');
		}
		return;
	}

	// Telemetry
	px(ctx, sx, sy, sw, sh, '#111824');
	for (let r = 0; r < Math.min(4, Math.floor((sh - 2) / 2)); r++) {
		const pct = 3 + ((tick * 2 + r * 5) % Math.max(3, sw - 5));
		px(ctx, sx + 2, sy + 1 + r * 2, pct, 1, r === 0 ? accent : r === 1 ? '#51cf66' : '#74c0fc');
	}
}

/** Paint a single desk prop at `(px0, py0)` (around 10x10 area). */
function drawDeskProp(
	ctx: CanvasRenderingContext2D,
	prop: DeskProp,
	x: number,
	y: number,
	accent: string,
	clock: number
): void {
	const pulse = Math.floor(clock / 320) % 2 === 0;
	switch (prop) {
		case 'shield': {
			// Holographic glowing firewall shield!
			px(ctx, x + 1, y - 3, 8, 7, accent);
			px(ctx, x + 2, y - 2, 6, 5, '#071b14');
			px(ctx, x + 2, y + 4, 6, 2, accent);
			px(ctx, x + 4, y + 6, 2, 1, accent);
			px(ctx, x + 4, y - 1, 2, 4, pulse ? '#ffffff' : accent);
			px(ctx, x + 3, y, 4, 1, accent);
			break;
		}
		case 'radar': {
			// Mini packet-sniffer radar pod
			px(ctx, x, y, 10, 7, '#161b24');
			px(ctx, x + 1, y + 1, 8, 5, '#061a14');
			px(ctx, x + 4, y + 1, 1, 5, 'rgba(0,230,118,0.35)');
			px(ctx, x + 1, y + 3, 8, 1, 'rgba(0,230,118,0.35)');
			const dx = pulse ? 6 : 2;
			px(ctx, x + dx, y + 2, 2, 2, accent);
			break;
		}
		case 'skull': {
			// Red-team hacker sticker / mini danger console
			px(ctx, x + 1, y - 2, 8, 7, '#18141c');
			px(ctx, x + 2, y - 1, 6, 4, accent);
			px(ctx, x + 3, y, 1, 2, '#0c0a10');
			px(ctx, x + 6, y, 1, 2, '#0c0a10');
			px(ctx, x + 3, y + 3, 4, 2, accent);
			px(ctx, x + 4, y + 4, 1, 1, '#0c0a10');
			px(ctx, x + 6, y + 4, 1, 1, '#0c0a10');
			break;
		}
		case 'lock': {
			// Hardware security padlock / key token
			px(ctx, x + 3, y - 2, 4, 3, '#adb5bd');
			px(ctx, x + 4, y - 1, 2, 2, '#0c1118');
			px(ctx, x + 2, y + 1, 6, 6, accent);
			px(ctx, x + 4, y + 3, 2, 2, '#0c1118');
			break;
		}
		case 'terminal': {
			px(ctx, x, y - 2, 10, 8, '#1c212b');
			px(ctx, x + 1, y - 1, 8, 6, '#081f14');
			px(ctx, x + 2, y, 4, 1, '#69db7c');
			px(ctx, x + 2, y + 2, pulse ? 6 : 3, 1, accent);
			break;
		}
		case 'duck': {
			px(ctx, x + 2, y + 2, 6, 4, '#ffd43b');
			px(ctx, x + 4, y - 1, 4, 4, '#ffe066');
			px(ctx, x + 8, y + 1, 2, 1, '#fd7e14');
			px(ctx, x + 6, y, 1, 1, '#1a1a1d');
			break;
		}
		case 'books': {
			px(ctx, x + 1, y + 2, 9, 3, '#339af0');
			px(ctx, x + 2, y, 8, 2, '#ae3ec9');
			px(ctx, x + 1, y - 2, 7, 2, '#f08c00');
			break;
		}
		case 'ticker': {
			px(ctx, x, y, 10, 6, '#141923');
			px(ctx, x + 1, y + 2, 3, 2, '#38d9a9');
			px(ctx, x + 5, y + 3, 2, 1, '#ff6b6b');
			px(ctx, x + 8, y + 1, 1, 3, pulse ? '#38d9a9' : '#ffd43b');
			break;
		}
		case 'rack': {
			px(ctx, x + 1, y - 3, 8, 9, '#232936');
			px(ctx, x + 2, y - 2, 6, 2, '#141821');
			px(ctx, x + 2, y + 1, 6, 2, '#141821');
			px(ctx, x + 2, y + 4, 6, 1, '#141821');
			px(ctx, x + 3, y - 1, 1, 1, pulse ? '#51cf66' : '#4dabf7');
			px(ctx, x + 5, y + 1, 1, 1, pulse ? '#ffd43b' : '#51cf66');
			break;
		}
		case 'palette': {
			px(ctx, x + 1, y + 1, 9, 6, '#f8f9fa');
			px(ctx, x + 2, y + 2, 2, 4, '#ff6b6b');
			px(ctx, x + 4, y + 2, 2, 4, '#ffd43b');
			px(ctx, x + 6, y + 2, 2, 4, '#4dabf7');
			break;
		}
		case 'camera': {
			px(ctx, x + 1, y, 8, 6, '#212529');
			px(ctx, x + 3, y + 1, 4, 4, '#495057');
			px(ctx, x + 4, y + 2, 2, 2, '#74c0fc');
			px(ctx, x + 7, y + 1, 1, 1, pulse ? '#ff4d6d' : '#7a1c2b');
			break;
		}
		case 'notepad': {
			px(ctx, x + 1, y + 1, 8, 6, '#fff3bf');
			px(ctx, x + 2, y + 3, 5, 1, '#adb5bd');
			px(ctx, x + 2, y + 5, 4, 1, '#adb5bd');
			px(ctx, x + 8, y - 1, 2, 6, '#fcc419');
			break;
		}
		case 'flask': {
			px(ctx, x + 4, y - 3, 2, 3, '#ced4da');
			px(ctx, x + 2, y, 6, 6, '#dee2e6');
			px(ctx, x + 3, y + 2, 4, 3, accent);
			if (pulse) px(ctx, x + 4, y + 1, 1, 1, '#ffffff');
			break;
		}
		case 'trophy': {
			px(ctx, x + 2, y, 6, 5, '#ffd43b');
			px(ctx, x + 8, y + 1, 1, 3, '#f59f00');
			px(ctx, x + 3, y + 5, 4, 1, '#d99b26');
			break;
		}
		case 'lamp': {
			px(ctx, x + 3, y + 4, 5, 2, '#c9a227');
			px(ctx, x + 5, y, 1, 4, '#d9b44a');
			px(ctx, x + 2, y - 2, 6, 3, '#ffd43b');
			px(ctx, x + 2, y + 1, 6, 3, 'rgba(255, 224, 102, 0.25)');
			break;
		}
		case 'plant': {
			px(ctx, x + 3, y + 3, 4, 4, '#c26d42');
			px(ctx, x + 2, y, 6, 3, '#40c057');
			px(ctx, x + 4, y - 2, 2, 2, '#69db7c');
			break;
		}
	}
}

/** Paint a custom 8x8 user/agent-defined holographic pixel emblem floating beside the monitor! */
function drawCustomEmblem(
	ctx: CanvasRenderingContext2D,
	emblem: readonly string[],
	x: number,
	y: number,
	accent: string,
	clock: number
): void {
	const bob = Math.round(Math.sin(clock * 0.006) * 1);
	const map: Record<string, string> = {
		'#': accent,
		'1': '#ffffff',
		'2': '#1a1e29',
		'3': '#ff4d6d',
		'4': '#22d3ee',
		'5': '#ffd43b',
		'6': '#00e676'
	};
	px(ctx, x - 1, y - 1 + bob, 10, 10, 'rgba(8, 12, 22, 0.55)');
	for (let r = 0; r < Math.min(8, emblem.length); r++) {
		const row = emblem[r];
		for (let c = 0; c < Math.min(8, row.length); c++) {
			const col = map[row[c]];
			if (col) px(ctx, x + c, y + r + bob, 1, 1, col);
		}
	}
}

function drawDesk(
	ctx: CanvasRenderingContext2D,
	desk: { index: number; x: number; y: number },
	pal: ThemePalette,
	occupant: PixelAgent,
	clock: number,
	isNight: boolean
): void {
	const { x, y } = desk;
	const bp = occupant.blueprint;
	const mat = DESK_MATERIALS[bp.desk] ?? DESK_MATERIALS.tech;

	// Floor aura under specialized workstations!
	const aura = AURA_RGBA[bp.aura];
	if (aura) {
		px(ctx, x - 5, y - 4, 72, 34, aura);
	}

	// Ground shadow + desk body (62x15).
	px(ctx, x - 2, y + 20, 66, 6, 'rgba(0,0,0,0.18)');
	px(ctx, x + 2, y + 15, 5, 10, mat.leg);
	px(ctx, x + 55, y + 15, 5, 10, mat.leg);
	px(ctx, x, y + 12, 62, 6, mat.front);
	px(ctx, x, y, 62, 13, mat.top);

	// Accent LED strip on stealth/tech/lab/industrial desks!
	if (mat.edge) {
		const stripColor = mat.edge === 'accent' ? bp.accent : mat.edge;
		px(ctx, x + 1, y + 12, 60, 1, stripColor);
	}

	const active =
		occupant.seated &&
		(occupant.mood === 'thinking' ||
			occupant.mood === 'typing' ||
			occupant.mood === 'tool' ||
			occupant.mood === 'error');
	const errored = occupant.mood === 'error';

	// Monitors according to `bp.monitors`!
	const frame = pal.monitorFrame;
	if (bp.monitors === 'triple') {
		// Left wing screen
		px(ctx, x + 6, y - 11, 13, 11, frame);
		px(ctx, x + 11, y, 3, 2, '#3c424f');
		drawScreenContent(
			ctx,
			x + 7,
			y - 10,
			11,
			9,
			bp.screen === 'matrix' ? 'radar' : 'code',
			bp.accent,
			active,
			errored,
			clock,
			desk.index + 1
		);
		// Center primary screen
		px(ctx, x + 20, y - 13, 22, 13, frame);
		px(ctx, x + 29, y, 4, 3, '#3c424f');
		px(ctx, x + 26, y + 2, 10, 2, '#252932');
		drawScreenContent(
			ctx,
			x + 21,
			y - 12,
			20,
			11,
			bp.screen,
			bp.accent,
			active,
			errored,
			clock,
			desk.index
		);
		// Right wing screen
		px(ctx, x + 43, y - 11, 13, 11, frame);
		px(ctx, x + 48, y, 3, 2, '#3c424f');
		drawScreenContent(
			ctx,
			x + 44,
			y - 10,
			11,
			9,
			bp.screen === 'charts' ? 'telemetry' : 'matrix',
			bp.accent,
			active,
			errored,
			clock,
			desk.index + 2
		);
	} else if (bp.monitors === 'dual') {
		// Left secondary monitor
		px(ctx, x + 12, y - 11, 15, 11, frame);
		px(ctx, x + 18, y, 3, 2, '#3c424f');
		drawScreenContent(
			ctx,
			x + 13,
			y - 10,
			13,
			9,
			bp.screen === 'code' ? 'telemetry' : bp.screen,
			bp.accent,
			active,
			errored,
			clock,
			desk.index + 3
		);
		// Right main monitor
		px(ctx, x + 29, y - 12, 21, 12, frame);
		px(ctx, x + 38, y, 3, 2, '#3c424f');
		drawScreenContent(
			ctx,
			x + 30,
			y - 11,
			19,
			10,
			bp.screen,
			bp.accent,
			active,
			errored,
			clock,
			desk.index
		);
	} else if (bp.monitors === 'ultrawide') {
		px(ctx, x + 15, y - 13, 32, 13, frame);
		px(ctx, x + 29, y, 4, 3, '#3c424f');
		px(ctx, x + 24, y + 2, 14, 2, '#252932');
		drawScreenContent(
			ctx,
			x + 16,
			y - 12,
			30,
			11,
			bp.screen,
			bp.accent,
			active,
			errored,
			clock,
			desk.index
		);
	} else {
		px(ctx, x + 21, y - 12, 20, 12, frame);
		px(ctx, x + 29, y, 4, 3, '#3c424f');
		px(ctx, x + 26, y + 2, 10, 2, '#252932');
		drawScreenContent(
			ctx,
			x + 22,
			y - 11,
			18,
			10,
			bp.screen,
			bp.accent,
			active,
			errored,
			clock,
			desk.index
		);
	}

	// Screen light reflection on desktop.
	if (active) {
		ctx.save();
		ctx.globalAlpha = isNight ? 0.2 : 0.12;
		px(ctx, x + 14, y + 2, 34, 6, errored ? '#ff6b6b' : bp.accent);
		ctx.restore();
	}

	// Up to 3 role props placed cleanly on left edge, right edge, and front corner!
	const propSlots: readonly [number, number][] = [
		[x + 2, y + 3],
		[x + 50, y + 3],
		[x + 2, y - 4]
	];
	for (let i = 0; i < Math.min(3, bp.props.length); i++) {
		const [px0, py0] = propSlots[i];
		drawDeskProp(ctx, bp.props[i], px0, py0, bp.accent, clock);
	}

	// Optional custom 8x8 pixel emblem written in code by user or agent!
	if (bp.emblem?.length) {
		drawCustomEmblem(ctx, bp.emblem, x + 52, y - 13, bp.accent, clock);
	}

	// Mechanical keyboard (RGB glow for stealth/tech) & mouse.
	px(ctx, x + 22, y + 7, 16, 4, '#242936');
	if (bp.desk === 'stealth' || bp.desk === 'tech') {
		px(ctx, x + 23, y + 8, 14, 1, bp.accent);
	} else {
		px(ctx, x + 23, y + 8, 14, 1, '#586070');
	}
	px(ctx, x + 41, y + 7, 4, 4, '#454d5e');

	// Desk chair.
	px(ctx, x + 24, y + 22, 14, 8, mat.chair);
	px(ctx, x + 25, y + 23, 12, 2, 'rgba(255,255,255,0.12)');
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
	const by = Math.round(y - 34 + bob);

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
		bg = agent.toolKind === 'security' ? '#092416' : '#e7f5ff';
		border = agent.toolKind === 'security' ? '#00e676' : '#1971c2';
		glyphColor = agent.toolKind === 'security' ? '#00e676' : '#1864ab';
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
	if (kind === 'security') {
		// Shield glyph
		px(ctx, cx - 3, cy - 3, 6, 4, color);
		px(ctx, cx - 2, cy + 1, 4, 2, color);
		px(ctx, cx - 1, cy + 3, 2, 1, color);
		px(ctx, cx - 1, cy - 2, 2, 3, '#092416');
	} else if (kind === 'code') {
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
	const bp = a.blueprint;
	const hop =
		a.mood === 'celebrate'
			? -Math.abs(Math.round(Math.sin(clock * 0.015) * 4))
			: a.mood === 'waiting'
				? -Math.abs(Math.round(Math.sin(clock * 0.01) * 2))
				: a.seated
					? 0
					: Math.round(Math.sin(a.walkPhase) * 1.4);
	const shake = a.mood === 'error' ? Math.round(Math.sin(clock * 0.04) * 1.5) : 0;
	const x = Math.round(a.x) + shake;
	const y = Math.round(a.y) + hop;

	// Selection / hover ring tinted by accent or gold.
	if (selected || hovered) {
		ctx.strokeStyle = selected ? '#ffd43b' : bp.accent;
		ctx.lineWidth = selected ? 1.5 : 1;
		ctx.beginPath();
		ctx.ellipse(a.x, a.y + 4, 11, 5, 0, 0, Math.PI * 2);
		ctx.stroke();
	}

	// Ground shadow.
	px(ctx, x - 6, Math.round(a.y) + 2, 12, 3, 'rgba(0,0,0,0.24)');

	// Legs.
	const step = a.seated ? 0 : Math.round(Math.sin(a.walkPhase) * 2);
	px(ctx, x - 4, y - 1, 3, 4 + Math.max(0, step), '#1e222e');
	px(ctx, x + 1, y - 1, 3, 4 + Math.max(0, -step), '#1e222e');

	// Torso + distinct outfit detailing!
	px(ctx, x - 6, y - 11, 12, 10, bp.outfitColor);
	if (bp.outfit === 'hoodie') {
		// Kangaroo pocket + accent drawstrings!
		px(ctx, x - 4, y - 5, 8, 3, 'rgba(0,0,0,0.25)');
		px(ctx, x - 2, y - 10, 1, 4, bp.accent);
		px(ctx, x + 1, y - 10, 1, 4, bp.accent);
	} else if (bp.outfit === 'blazer') {
		// White collared shirt V + accent tie!
		px(ctx, x - 2, y - 11, 4, 6, '#f8f9fa');
		px(ctx, x - 1, y - 10, 2, 5, bp.accent);
	} else if (bp.outfit === 'vest') {
		// Utility/tactical vest with shoulder straps + chest badge
		px(ctx, x - 2, y - 11, 4, 9, '#1c222e');
		px(ctx, x - 5, y - 9, 3, 2, bp.accent);
		px(ctx, x + 2, y - 5, 3, 2, 'rgba(0,0,0,0.28)');
	} else if (bp.outfit === 'coat') {
		// Lab coat lapel + center seam + glowing pocket accent
		px(ctx, x - 2, y - 11, 4, 3, bp.accent);
		px(ctx, x, y - 8, 1, 7, '#adb5bd');
		px(ctx, x + 2, y - 7, 2, 2, bp.accent);
	} else if (bp.outfit === 'cardigan') {
		px(ctx, x - 2, y - 11, 4, 9, '#f1f3f5');
		px(ctx, x, y - 9, 1, 1, bp.accent);
		px(ctx, x, y - 6, 1, 1, bp.accent);
	} else {
		// Tee chest stripe
		px(ctx, x - 5, y - 8, 10, 2, 'rgba(255,255,255,0.2)');
	}

	// Arms.
	const typingOff =
		a.mood === 'typing' || a.mood === 'tool' ? Math.round(Math.sin(clock * 0.03) * 1.5) : 0;
	const walkSwing = a.seated ? 0 : Math.round(Math.cos(a.walkPhase) * 1.5);
	if (a.mood === 'waiting' || a.mood === 'celebrate') {
		px(ctx, x - 8, y - 15, 2, 7, bp.outfitColor);
		px(ctx, x + 6, y - 15, 2, 7, bp.outfitColor);
		px(ctx, x - 8, y - 17, 2, 2, bp.skin);
		px(ctx, x + 6, y - 17, 2, 2, bp.skin);
	} else {
		const lOff = typingOff + walkSwing;
		const rOff = -typingOff - walkSwing;
		px(ctx, x - 8, y - 10 + lOff, 2, 6, bp.outfitColor);
		px(ctx, x + 6, y - 10 + rOff, 2, 6, bp.outfitColor);
		px(ctx, x - 8, y - 4 + lOff, 2, 2, bp.skin);
		px(ctx, x + 6, y - 4 + rOff, 2, 2, bp.skin);
		if (a.hasMug) {
			px(ctx, x + 7, y - 5, 4, 4, '#ffffff');
			px(ctx, x + 8, y - 4, 2, 2, '#7c4a21');
		}
	}

	// Head (10x9).
	px(ctx, x - 5, y - 20, 10, 9, bp.skin);

	// Headwear / Hair!
	const darkHair = '#251d18';
	if (bp.headwear === 'hood') {
		// Pulled-up stealth cyber hood wrapping around the head!
		px(ctx, x - 6, y - 23, 12, 5, bp.outfitColor);
		px(ctx, x - 7, y - 21, 2, 10, bp.outfitColor);
		px(ctx, x + 5, y - 21, 2, 10, bp.outfitColor);
		// Dark shadow under hood brim + neon inner trim!
		px(ctx, x - 5, y - 20, 10, 2, 'rgba(0,0,0,0.45)');
		px(ctx, x - 6, y - 22, 12, 1, bp.accent);
	} else if (bp.headwear === 'visor') {
		px(ctx, x - 6, y - 22, 12, 4, '#1b2030');
		px(ctx, x - 5, y - 23, 10, 2, '#2b3248');
		px(ctx, x - 6, y - 19, 12, 1, bp.accent);
	} else if (bp.headwear === 'headset') {
		px(ctx, x - 5, y - 22, 10, 3, darkHair);
		px(ctx, x - 6, y - 21, 12, 1, '#495057');
		px(ctx, x - 7, y - 19, 2, 5, bp.accent);
		px(ctx, x + 5, y - 19, 2, 5, bp.accent);
		px(ctx, x + 3, y - 14, 3, 1, '#495057');
	} else if (bp.headwear === 'crown') {
		px(ctx, x - 5, y - 22, 10, 3, darkHair);
		px(ctx, x - 4, y - 25, 8, 3, '#ffd43b');
		px(ctx, x - 4, y - 26, 2, 1, '#ffe066');
		px(ctx, x - 1, y - 26, 2, 1, '#ffe066');
		px(ctx, x + 2, y - 26, 2, 1, '#ffe066');
	} else if (bp.headwear === 'beret') {
		px(ctx, x - 6, y - 23, 11, 3, bp.accent);
		px(ctx, x - 4, y - 24, 7, 1, bp.accent);
		px(ctx, x - 5, y - 20, 10, 1, darkHair);
	} else if (bp.headwear === 'beanie') {
		px(ctx, x - 6, y - 23, 12, 4, '#d9480f');
		px(ctx, x - 6, y - 20, 12, 2, '#ffd8a8');
	} else if (bp.headwear === 'cap') {
		px(ctx, x - 6, y - 22, 12, 3, '#1971c2');
		const brimX = a.facing === 'left' ? x - 8 : x - 5;
		px(ctx, brimX, y - 19, 12, 1, '#1864ab');
	} else if (bp.headwear === 'bob') {
		px(ctx, x - 6, y - 22, 12, 4, darkHair);
		px(ctx, x - 6, y - 18, 2, 5, darkHair);
		px(ctx, x + 4, y - 18, 2, 5, darkHair);
	} else if (bp.headwear === 'bun') {
		px(ctx, x - 5, y - 22, 10, 3, darkHair);
		px(ctx, x - 2, y - 25, 4, 3, darkHair);
	} else {
		// spiky
		px(ctx, x - 6, y - 22, 12, 3, darkHair);
		px(ctx, x - 4, y - 24, 2, 2, darkHair);
		px(ctx, x + 1, y - 24, 3, 2, darkHair);
	}

	// Face, eyes, glowing cyber visor, or glasses!
	const faceShift = a.facing === 'left' ? -1 : a.facing === 'right' ? 1 : 0;
	const lookingUp =
		a.seated &&
		a.facing === 'up' &&
		(a.mood === 'typing' || a.mood === 'tool' || a.mood === 'thinking');
	const eyeY = lookingUp ? y - 17 : y - 16;

	if (bp.visor || bp.headwear === 'visor') {
		// Glowing neon cyber visor with animated scanning glint!
		px(ctx, x - 4 + faceShift, eyeY - 1, 8, 3, '#0b101a');
		px(ctx, x - 4 + faceShift, eyeY, 8, 2, bp.accent);
		const scan = Math.floor(clock / 180 + Math.max(0, a.deskIndex)) % 6;
		px(ctx, x - 3 + faceShift + scan, eyeY, 2, 1, '#ffffff');
	} else {
		const blinking = Math.floor(clock / 180 + Math.max(0, a.deskIndex) * 7) % 23 === 0;
		if (!blinking) {
			px(ctx, x - 3 + faceShift, eyeY, 2, 2, '#1a1a1d');
			px(ctx, x + 1 + faceShift, eyeY, 2, 2, '#1a1a1d');
		} else {
			px(ctx, x - 3 + faceShift, eyeY + 1, 2, 1, '#1a1a1d');
			px(ctx, x + 1 + faceShift, eyeY + 1, 2, 1, '#1a1a1d');
		}
		if (bp.glasses) {
			px(ctx, x - 4 + faceShift, eyeY - 1, 4, 1, '#212529');
			px(ctx, x + 1 + faceShift, eyeY - 1, 4, 1, '#212529');
			px(ctx, x + faceShift, eyeY, 1, 1, '#212529');
		}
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
	border?: string,
	badge?: { text: string; color: string }
): void {
	ctx.font = font;
	const tw = Math.ceil(ctx.measureText(text).width);
	const badgeFont = '700 11px monospace';
	let bw = 0;
	if (badge) {
		ctx.font = badgeFont;
		bw = Math.ceil(ctx.measureText(badge.text).width) + 10;
	}
	const padX = 9;
	const gap = badge ? 7 : 0;
	const h = 21;
	const w = tw + bw + gap + padX * 2;
	const left = Math.max(6, Math.min(SCENE_W * RENDER_SCALE - w - 6, Math.round(cx - w / 2)));
	const top = Math.max(6, Math.min(SCENE_H * RENDER_SCALE - h - 6, Math.round(cy - h / 2)));

	ctx.fillStyle = bg;
	ctx.fillRect(left, top, w, h);
	if (border) {
		ctx.strokeStyle = border;
		ctx.lineWidth = 1.5;
		ctx.strokeRect(left + 0.75, top + 0.75, w - 1.5, h - 1.5);
	}

	ctx.font = font;
	ctx.fillStyle = fg;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	ctx.fillText(text, left + padX, top + h / 2 + 0.5);

	if (badge) {
		const bx = left + padX + tw + gap;
		ctx.fillStyle = badge.color;
		ctx.fillRect(bx, top + 3, bw, h - 6);
		ctx.font = badgeFont;
		ctx.fillStyle = '#090d14';
		ctx.textAlign = 'center';
		ctx.fillText(badge.text, bx + bw / 2, top + h / 2 + 0.5);
	}
}

/** Render the crisp 3x pixel-art office frame to a `1440x810` canvas context. */
export function renderOffice(
	ctx: CanvasRenderingContext2D,
	engine: OfficeEngine,
	selectedAgentId: string | null,
	darkHost: boolean,
	hoveredAgentId: string | null = null
): void {
	const pal = PALETTES[engine.config.theme] ?? PALETTES.cyber;
	const sky = engine.config.skyMode;
	const hour = currentHour();
	const isNight =
		sky === 'night'
			? true
			: sky === 'day'
				? false
				: pal.nightMode || hour < 6 || hour >= 19 || (darkHost && hour >= 17);
	const empty = engine.agents.length === 0;

	ctx.save();
	ctx.scale(RENDER_SCALE, RENDER_SCALE);
	ctx.imageSmoothingEnabled = false;

	// 1. Back wall + baseboard.
	px(ctx, 0, 0, SCENE_W, 38, pal.wallTop);
	px(ctx, 0, 38, SCENE_W, 18, pal.wallBot);
	px(ctx, 0, 56, SCENE_W, 3, pal.trim);

	// 2. Panoramic windows.
	drawWindow(ctx, 18, 10, 80, 34, pal, engine.clock, isNight);
	drawWindow(ctx, 316, 10, 74, 34, pal, engine.clock, isNight);

	// 3. Company sign plaque frame on wall (crisp text drawn in pass 2).
	const signW = 128;
	const signX = 174;
	px(ctx, signX - 2, 10, signW + 4, 24, pal.trim);
	px(ctx, signX, 12, signW, 20, pal.signBg);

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
	px(ctx, WHITEBOARD_RECT.x + 6, WHITEBOARD_RECT.y + 6, 22, 2, '#adb5bd');
	px(ctx, WHITEBOARD_RECT.x + 6, WHITEBOARD_RECT.y + 10, 38, 1, '#ced4da');
	for (const st of engine.stickyNotes) {
		px(ctx, st.x, st.y, 7, 5, st.color);
	}

	// 5. Checkered tile/wood floor.
	for (let y = 59; y < SCENE_H; y += 18) {
		for (let x = 0; x < SCENE_W; x += 18) {
			const alt = (Math.floor(x / 18) + Math.floor(y / 18)) % 2 === 0;
			px(ctx, x, y, 18, 18, alt ? pal.floorA : pal.floorB);
		}
	}

	// 6. Center operations rug.
	px(ctx, 84, 68, 342, 188, pal.rugBorder);
	px(ctx, 87, 71, 336, 182, pal.rug);

	// 7. Side furniture (standby mode when 0 agents exist!).
	drawPlant(ctx, 14, 64);
	drawServerRack(ctx, 438, 66, pal, engine.clock, engine.serverPulse, empty);
	drawPlant(ctx, 442, 144);
	if (!empty) {
		drawCoffeeBar(ctx, COFFEE_SPOT.x - 42, COFFEE_SPOT.y - 14, pal, true);
		drawApprovalBell(ctx, BELL_SPOT.x, BELL_SPOT.y, pal, engine.bellPulse);
		drawOfficeCat(ctx, CAT_SPOT.x, CAT_SPOT.y, engine.clock, engine.clock < engine.catPurrUntil);
	}

	// 8. ONLY desks with real agents + Y-sorted pixel agents for clean depth overlap!
	const deskMap = new Map(
		engine.agents.filter((a) => a.deskIndex >= 0).map((a) => [a.deskIndex, a])
	);
	const drawables: { y: number; draw: () => void }[] = [];

	for (let i = 0; i < DESKS.length; i++) {
		const desk = DESKS[i];
		const occ = deskMap.get(i);
		if (!occ) continue;
		drawables.push({
			y: desk.y + 12,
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
		const arc = Math.sin(t * Math.PI) * 24;
		const cx = c.fromX + (c.toX - c.fromX) * t;
		const cy = c.fromY + (c.toY - c.fromY) * t - arc;
		px(ctx, cx - 5, cy - 3, 10, 6, c.color);
		px(ctx, cx - 3, cy - 1, 6, 2, '#ffffff');
		const tx = c.fromX + (c.toX - c.fromX) * Math.max(0, t - 0.08);
		const ty =
			c.fromY +
			(c.toY - c.fromY) * Math.max(0, t - 0.08) -
			Math.sin(Math.max(0, t - 0.08) * Math.PI) * 24;
		px(ctx, tx - 1, ty, 3, 3, c.color);
	}

	// 10. Particles (confetti, sparks, matrix code bits, coffee steam, smoke, purr hearts).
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

	// --- Pass 2: crisp 3x resolution typography (sign, nameplates + badges, live captions) ---
	ctx.save();
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';

	// Company wall sign.
	ctx.fillStyle = pal.signText;
	ctx.font = 'bold 20px monospace';
	const companyLabel = (engine.config.name || 'PIXEL HQ').toUpperCase().slice(0, 18);
	ctx.fillText(companyLabel, (signX + signW / 2) * RENDER_SCALE, 22 * RENDER_SCALE);

	// Agent nameplates WITH color-coded specialty badges!
	for (const a of engine.agents) {
		const label = a.name.length > 14 ? `${a.name.slice(0, 13)}…` : a.name;
		const isSel = a.id === selectedAgentId;
		const isHov = a.id === hoveredAgentId;
		drawCrispPill(
			ctx,
			a.x * RENDER_SCALE,
			(a.y + 11) * RENDER_SCALE,
			label,
			isSel ? '#ffd43b' : '#f8f9fa',
			isSel ? 'rgba(12,16,24,0.94)' : 'rgba(12,16,24,0.82)',
			'bold 13.5px monospace',
			isSel ? '#ffd43b' : isHov ? a.blueprint.accent : 'rgba(255,255,255,0.18)',
			a.blueprint.badge ? { text: a.blueprint.badge, color: a.blueprint.accent } : undefined
		);
	}

	// Simultaneous live action/status captions for EVERY active agent (plus hovered/selected idle agent)!
	for (const a of engine.agents) {
		const isActiveMood = a.mood !== 'idle';
		const isFocused = a.id === hoveredAgentId || a.id === selectedAgentId;
		const caption = isActiveMood
			? a.bubbleText || a.taskText?.slice(0, 34)
			: isFocused
				? a.blueprint.idleText || a.roleText?.slice(0, 34)
				: undefined;
		if (!caption) continue;
		const borderColor =
			a.mood === 'waiting'
				? '#f59f00'
				: a.mood === 'error'
					? '#fa5252'
					: a.mood === 'celebrate'
						? '#40c057'
						: a.blueprint.accent || '#74c0fc';
		drawCrispPill(
			ctx,
			a.x * RENDER_SCALE,
			Math.max(18, (a.y - 42) * RENDER_SCALE),
			caption,
			'#ffffff',
			'rgba(10,14,22,0.92)',
			'600 13px system-ui, -apple-system, sans-serif',
			borderColor
		);
	}

	// Courier floating task tags!
	for (const c of engine.couriers) {
		if (!c.label) continue;
		const t = c.progress;
		const arc = Math.sin(t * Math.PI) * 24;
		const cx = (c.fromX + (c.toX - c.fromX) * t) * RENDER_SCALE;
		const cy = (c.fromY + (c.toY - c.fromY) * t - arc - 10) * RENDER_SCALE;
		drawCrispPill(
			ctx,
			cx,
			cy,
			c.label,
			'#ffffff',
			'rgba(10,14,22,0.86)',
			'600 11.5px monospace',
			c.color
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

	// Check agents first (generous 22px radius covering sprite + workstation).
	let best: PixelAgent | null = null;
	let bestDist = 24;
	for (const a of engine.agents) {
		const d = Math.hypot(sx - a.x, sy - (a.y - 10));
		if (d < bestDist) {
			bestDist = d;
			best = a;
		}
	}
	if (best) return { kind: 'agent', agent: best };

	if (engine.agents.length === 0) {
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

	if (Math.hypot(sx - CAT_SPOT.x, sy - (CAT_SPOT.y - 4)) <= 16) return { kind: 'cat' };
	if (Math.hypot(sx - BELL_SPOT.x, sy - (BELL_SPOT.y - 4)) <= 18) return { kind: 'bell' };
	if (
		sx >= COFFEE_SPOT.x - 44 &&
		sx <= COFFEE_SPOT.x - 4 &&
		sy >= COFFEE_SPOT.y - 24 &&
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
