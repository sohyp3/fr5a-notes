import { CANVAS_H, CANVAS_W, ForgeEngine, levelFromXp } from './engine';
import type { BossKind } from './types';

/** 3× backing scale for razor-sharp pixel art + crisp floating combat text on HiDPI screens. */
export const RENDER_SCALE = 3;

export type ForgeSceneHit = 'anvil' | 'cat' | 'campfire' | null;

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

/** Draw a stepped pixel-art filled ellipse (avoids blurry anti-aliased ovals or blocky rectangles). */
function pixelEllipse(
	ctx: CanvasRenderingContext2D,
	cx: number,
	cy: number,
	rx: number,
	ry: number,
	color: string
): void {
	ctx.fillStyle = color;
	const rxi = Math.max(1, Math.round(rx));
	const ryi = Math.max(1, Math.round(ry));
	const icx = Math.round(cx);
	const icy = Math.round(cy);
	for (let dy = -ryi; dy <= ryi; dy++) {
		const ny = dy / (ryi + 0.35);
		const span = Math.floor(rxi * Math.sqrt(Math.max(0, 1 - ny * ny)));
		if (span >= 0) {
			ctx.fillRect(icx - span, icy + dy, span * 2 + 1, 1);
		}
	}
}

/** Draw a stepped triangular mountain peak with an optional moonlit rim on the right slope. */
function drawMountainPeak(
	ctx: CanvasRenderingContext2D,
	peakX: number,
	peakY: number,
	baseY: number,
	leftSlope: number,
	rightSlope: number,
	bodyColor: string,
	rimColor?: string
): void {
	const h = Math.max(1, baseY - peakY);
	for (let dy = 0; dy < h; dy++) {
		const lx = Math.round(peakX - dy * leftSlope);
		const rx = Math.round(peakX + dy * rightSlope);
		ctx.fillStyle = bodyColor;
		ctx.fillRect(lx, peakY + dy, Math.max(1, rx - lx + 1), 1);
		if (rimColor && dy < h * 0.72) {
			ctx.fillStyle = rimColor;
			ctx.fillRect(rx - 1, peakY + dy, 2, 1);
		}
	}
}

/** Draw a crisp layered pixel pine tree silhouette. */
function drawPine(
	ctx: CanvasRenderingContext2D,
	x: number,
	baseY: number,
	height: number,
	color: string,
	highlight?: string
): void {
	// Tiny trunk
	px(ctx, x - 1, baseY - 2, 2, 3, color);
	// Stacked evergreen tiers
	const tiers = 3;
	for (let t = 0; t < tiers; t++) {
		const tierTop = baseY - height + Math.floor((t * (height - 4)) / tiers);
		const tierH = Math.ceil((height - 2) / tiers) + 2;
		const maxW = 2 + t * 2 + Math.floor(height / 7);
		for (let row = 0; row < tierH; row++) {
			const w = Math.max(1, Math.round(((row + 1) / tierH) * maxW));
			px(ctx, x - w, tierTop + row, w * 2, 1, color);
			if (highlight && row < tierH - 1 && w >= 2) {
				px(ctx, x + w - 1, tierTop + row, 1, 1, highlight);
			}
		}
	}
}

function drawSkyAndBackdrop(
	ctx: CanvasRenderingContext2D,
	inBattle: boolean,
	inBreak: boolean,
	clock: number
): void {
	const bands = inBattle
		? ['#140f24', '#1d1433', '#271b45', '#342357', '#442c63', '#56376a']
		: inBreak
			? ['#0f1a29', '#142336', '#1c2f47', '#253c57', '#314c66', '#405d74']
			: ['#11162a', '#171d38', '#1e2647', '#273157', '#333d67', '#424973'];

	const bandH = 14;
	for (let i = 0; i < bands.length; i++) {
		const y = i * bandH;
		px(ctx, 0, y, CANVAS_W, bandH + 2, bands[i]);
		// Subtle 1px dither seam between sky bands for classic pixel-art softness.
		if (i > 0) {
			ctx.fillStyle = bands[i - 1];
			for (let x = (i % 2) * 2; x < CANVAS_W; x += 4) {
				ctx.fillRect(x, y, 2, 1);
			}
		}
	}

	// Twinkling pixel stars (1px dots + 3 gentle cross-sparkle stars).
	const stars: readonly [number, number, number][] = [
		[14, 11, 1],
		[34, 24, 0],
		[56, 9, 0],
		[82, 18, 1],
		[104, 10, 0],
		[129, 25, 0],
		[148, 13, 0],
		[172, 20, 1],
		[194, 9, 0],
		[212, 26, 0],
		[264, 14, 0],
		[25, 36, 0],
		[69, 32, 0],
		[118, 35, 0],
		[161, 33, 0],
		[202, 37, 0],
		[268, 31, 0]
	];
	for (let i = 0; i < stars.length; i++) {
		const [sx, sy, big] = stars[i];
		const phase = Math.sin(clock * 0.0032 + i * 2.1);
		if (big) {
			const bright = phase > 0;
			px(ctx, sx, sy, 1, 1, '#fff9db');
			const arm = bright ? '#ffe8a1' : '#8da2fb';
			px(ctx, sx - 1, sy, 1, 1, arm);
			px(ctx, sx + 1, sy, 1, 1, arm);
			px(ctx, sx, sy - 1, 1, 1, arm);
			px(ctx, sx, sy + 1, 1, 1, arm);
		} else {
			const color = phase > 0.35 ? '#fff3bf' : phase > -0.35 ? '#c5d0ff' : '#6c7bc2';
			px(ctx, sx, sy, 1, 1, color);
		}
	}

	// Crescent moon with soft stepped halo (top-right, completely clear of UI).
	const mx = 238;
	const my = 20;
	pixelEllipse(ctx, mx, my, 14, 14, 'rgba(255, 243, 191, 0.05)');
	pixelEllipse(ctx, mx, my, 10, 10, 'rgba(255, 243, 191, 0.08)');
	// Pixel crescent bitmap (11x11)
	const moonRows = [
		'   XXXX    ',
		'  XXXXX    ',
		' XXXXX     ',
		' XXXX      ',
		' XXXX      ',
		' XXXX      ',
		' XXXX      ',
		' XXXXX   X ',
		'  XXXXXXXX ',
		'   XXXXXX  ',
		'    XXXX   '
	];
	for (let r = 0; r < moonRows.length; r++) {
		const row = moonRows[r];
		for (let c = 0; c < row.length; c++) {
			if (row[c] === 'X') {
				const edge = c <= 2 || r <= 1;
				px(ctx, mx - 5 + c, my - 5 + r, 1, 1, edge ? '#fff9db' : '#ffe082');
			}
		}
	}

	// Distant mountain peaks with subtle moonlit rim highlights.
	const farMtn = inBattle ? '#22173a' : inBreak ? '#1b2e43' : '#1f2744';
	const farRim = inBattle ? '#47306b' : inBreak ? '#324e6b' : '#3a4672';
	const nearMtn = inBattle ? '#1a122e' : inBreak ? '#152536' : '#181f36';
	const nearRim = inBattle ? '#352354' : inBreak ? '#273e57' : '#2d375b';

	drawMountainPeak(ctx, 32, 46, 87, 0.95, 1.05, farMtn, farRim);
	drawMountainPeak(ctx, 96, 52, 87, 1.0, 0.9, farMtn, farRim);
	drawMountainPeak(ctx, 168, 42, 87, 1.05, 0.95, farMtn, farRim);
	drawMountainPeak(ctx, 232, 49, 87, 0.9, 1.1, farMtn, farRim);

	drawMountainPeak(ctx, 64, 58, 87, 1.1, 1.0, nearMtn, nearRim);
	drawMountainPeak(ctx, 134, 62, 87, 1.0, 1.15, nearMtn, nearRim);
	drawMountainPeak(ctx, 206, 56, 87, 1.05, 0.95, nearMtn, nearRim);
	drawMountainPeak(ctx, 268, 60, 87, 0.9, 0.9, nearMtn, nearRim);

	// Midground pine treeline framing the clearing.
	const pineDark = inBattle ? '#161124' : '#15202b';
	const pineHi = inBattle ? '#2b2042' : '#243544';
	const pines: readonly [number, number][] = [
		[6, 20],
		[17, 15],
		[28, 17],
		[44, 13],
		[58, 16],
		[75, 14],
		[88, 12],
		[154, 14],
		[168, 18],
		[182, 13],
		[234, 15],
		[246, 12],
		[273, 18]
	];
	for (const [tx, th] of pines) {
		drawPine(ctx, tx, 88, th, pineDark, pineHi);
	}
}

function drawClearingGround(
	ctx: CanvasRenderingContext2D,
	inBattle: boolean,
	campfireUpgraded: boolean,
	clock: number
): void {
	// Grassy horizon bank
	px(ctx, 0, 86, CANVAS_W, 4, inBattle ? '#312945' : '#2a3d3f');
	px(ctx, 0, 88, CANVAS_W, 2, inBattle ? '#282138' : '#233438');

	// Main clearing floor (subtle depth bands)
	px(ctx, 0, 90, CANVAS_W, 20, inBattle ? '#231d32' : '#1e2c33');
	px(ctx, 0, 110, CANVAS_W, 22, inBattle ? '#1e192b' : '#19252c');
	px(ctx, 0, 132, CANVAS_W, 18, inBattle ? '#191424' : '#152026');

	// Subtle dirt path connecting campfire → hero → anvil
	pixelEllipse(
		ctx,
		94,
		116,
		62,
		11,
		inBattle ? 'rgba(92, 72, 108, 0.16)' : 'rgba(84, 98, 92, 0.16)'
	);
	pixelEllipse(
		ctx,
		208,
		112,
		34,
		9,
		inBattle ? 'rgba(98, 64, 104, 0.14)' : 'rgba(72, 86, 94, 0.14)'
	);

	// Tiny grass tufts & scattered pebbles for handcrafted ground texture
	const tufts: readonly [number, number][] = [
		[14, 96],
		[30, 128],
		[74, 95],
		[118, 132],
		[162, 101],
		[176, 126],
		[236, 97],
		[256, 124],
		[192, 136]
	];
	const tuftColor = inBattle ? '#382e52' : '#2c4146';
	for (const [gx, gy] of tufts) {
		px(ctx, gx, gy, 1, 2, tuftColor);
		px(ctx, gx + 2, gy - 1, 1, 3, tuftColor);
		px(ctx, gx + 4, gy, 1, 2, tuftColor);
	}

	const pebbles: readonly [number, number][] = [
		[52, 127],
		[85, 123],
		[126, 104],
		[156, 122],
		[224, 129],
		[244, 109]
	];
	for (const [sx, sy] of pebbles) {
		px(ctx, sx, sy, 2, 1, 'rgba(255, 255, 255, 0.08)');
	}

	// Cozy camp lantern post on the ridge between camp and monster side.
	const lx = 166;
	const ly = 75;
	px(ctx, lx, ly + 4, 2, 15, '#4a3320');
	px(ctx, lx + 1, ly + 4, 1, 15, '#6b4a2e');
	px(ctx, lx - 3, ly + 4, 6, 1, '#6b4a2e');
	// Hanging lantern
	px(ctx, lx - 3, ly + 5, 3, 4, '#2b2433');
	px(ctx, lx - 2, ly + 6, 1, 2, '#ffd43b');
	pixelEllipse(ctx, lx - 2, ly + 7, 7, 5, 'rgba(255, 212, 59, 0.09)');

	// Warm elliptical campfire glow on the ground (replaces the flat brown box!).
	const pulse = Math.sin(clock * 0.008) * 1.5;
	const outerRx = (campfireUpgraded ? 54 : 42) + pulse;
	const outerRy = (campfireUpgraded ? 19 : 15) + pulse * 0.35;
	pixelEllipse(
		ctx,
		46,
		112,
		outerRx,
		outerRy,
		campfireUpgraded ? 'rgba(255, 169, 77, 0.12)' : 'rgba(255, 146, 43, 0.09)'
	);
	pixelEllipse(
		ctx,
		46,
		112,
		outerRx * 0.62,
		outerRy * 0.62,
		campfireUpgraded ? 'rgba(255, 192, 105, 0.15)' : 'rgba(255, 169, 77, 0.11)'
	);
	pixelEllipse(ctx, 46, 111, outerRx * 0.3, outerRy * 0.32, 'rgba(255, 232, 160, 0.13)');
}

function drawCampfire(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	upgraded: boolean,
	clock: number
): void {
	// Ground shadow
	pixelEllipse(ctx, x, y + 4, 13, 4, 'rgba(0, 0, 0, 0.32)');

	// Stone hearth ring
	const stones: readonly [number, number, number, string][] = [
		[-11, 1, 4, '#545c6b'],
		[-8, 3, 4, '#6c757d'],
		[-3, 4, 5, '#7c8594'],
		[3, 4, 4, '#6c757d'],
		[7, 2, 4, '#545c6b'],
		[8, 0, 3, '#434a57'],
		[-10, -1, 3, '#434a57']
	];
	for (const [ox, oy, w, c] of stones) {
		px(ctx, x + ox, y + oy, w, 3, '#1a1d26');
		px(ctx, x + ox, y + oy, w, 2, c);
		px(ctx, x + ox, y + oy, Math.max(1, w - 1), 1, '#9ca4b3');
	}

	// Everflame Pit rune glow accents on the hearth stones
	if (upgraded) {
		const runeGlow = Math.sin(clock * 0.006) > 0 ? '#ffd43b' : '#ff922b';
		px(ctx, x - 7, y + 4, 1, 1, runeGlow);
		px(ctx, x, y + 5, 1, 1, runeGlow);
		px(ctx, x + 5, y + 3, 1, 1, runeGlow);
	}

	// Crossed logs + glowing coals
	px(ctx, x - 7, y, 14, 3, '#4a2b13');
	px(ctx, x - 6, y - 1, 12, 2, '#734522');
	px(ctx, x - 4, y + 1, 8, 2, '#d9480f');
	px(ctx, x - 2, y + 1, 4, 1, '#ff922b');

	// Multi-tongue animated pixel flames
	const f1 = Math.round(Math.sin(clock * 0.014) * 1.4);
	const f2 = Math.round(Math.cos(clock * 0.019 + 1) * 1.4);
	const tall = upgraded ? 4 : 0;

	// Outer deep orange tongue
	px(ctx, x - 6, y - 5 - tall, 12, 6 + tall, '#e8590c');
	px(ctx, x - 5, y - 9 - tall + f1, 10, 5, '#fd7e14');
	px(ctx, x - 3 + f2, y - 12 - tall + f1, 5, 4, '#fd7e14');
	px(ctx, x - 1 + f1, y - 14 - tall, 2, 3, '#ffa94d');

	// Inner golden flame
	px(ctx, x - 4, y - 4 - Math.floor(tall / 2), 8, 5 + Math.floor(tall / 2), '#fcc419');
	px(ctx, x - 3, y - 8 - Math.floor(tall / 2) - f1, 6, 4, '#ffd43b');
	px(ctx, x - 1 - f2, y - 10 - Math.floor(tall / 2), 2, 3, '#ffe066');

	// White-hot core
	px(ctx, x - 2, y - 3, 4, 3, '#fff9db');
	px(ctx, x - 1, y - 5, 2, 2, '#ffffff');
}

function drawBookshelf(ctx: CanvasRenderingContext2D, x: number, y: number, clock: number): void {
	// Cozy outdoor timber tome cabinet with pitched eaves & tiny candle
	px(ctx, x - 1, y + 25, 26, 3, 'rgba(0, 0, 0, 0.28)');
	// Dark outline
	px(ctx, x, y + 1, 24, 26, '#1a1521');
	// Pitched top overhang
	px(ctx, x - 2, y, 28, 3, '#5c381c');
	px(ctx, x - 1, y, 26, 1, '#8c5a32');
	// Cabinet wood body
	px(ctx, x + 1, y + 3, 22, 23, '#6f4518');
	px(ctx, x + 2, y + 3, 20, 1, '#8c5a32');
	// Top shelf alcove + books
	px(ctx, x + 3, y + 5, 18, 8, '#2b1a0e');
	px(ctx, x + 4, y + 6, 3, 7, '#e03131');
	px(ctx, x + 4, y + 7, 3, 1, '#ffd43b');
	px(ctx, x + 8, y + 7, 3, 6, '#339af0');
	px(ctx, x + 12, y + 6, 4, 7, '#2f9e44');
	px(ctx, x + 13, y + 8, 2, 1, '#b2f2bb');
	px(ctx, x + 17, y + 7, 3, 6, '#f08c00');
	// Bottom shelf alcove + books
	px(ctx, x + 3, y + 15, 18, 8, '#2b1a0e');
	px(ctx, x + 4, y + 17, 4, 6, '#9c36b5');
	px(ctx, x + 9, y + 16, 3, 7, '#fcc419');
	px(ctx, x + 13, y + 17, 3, 6, '#20c997');
	px(ctx, x + 17, y + 18, 3, 5, '#fa5252');
	// Little flickering wax candle on top right
	px(ctx, x + 19, y - 3, 2, 3, '#f8f9fa');
	const cf = Math.sin(clock * 0.02) > 0 ? 0 : 1;
	px(ctx, x + 19, y - 5 + cf, 2, 2, '#ffd43b');
	pixelEllipse(ctx, x + 20, y - 4, 5, 4, 'rgba(255, 212, 59, 0.14)');
}

function drawBonsai(ctx: CanvasRenderingContext2D, x: number, y: number, clock: number): void {
	// Shadow + mossy pedestal stone
	pixelEllipse(ctx, x + 7, y + 21, 9, 3, 'rgba(0, 0, 0, 0.28)');
	// Terracotta pot with rim
	px(ctx, x + 1, y + 14, 12, 7, '#1a1521');
	px(ctx, x + 2, y + 15, 10, 5, '#b85a35');
	px(ctx, x + 1, y + 14, 12, 2, '#d97248');
	px(ctx, x + 2, y + 14, 9, 1, '#f0946c');
	// Curved gnarled trunk
	px(ctx, x + 6, y + 10, 3, 5, '#4a2b15');
	px(ctx, x + 5, y + 7, 3, 4, '#5c361a');
	px(ctx, x + 7, y + 5, 3, 3, '#5c361a');
	px(ctx, x + 3, y + 8, 3, 2, '#4a2b15');
	// Layered cherry-blossom canopy
	pixelEllipse(ctx, x + 3, y + 6, 5, 3, '#d6336c');
	pixelEllipse(ctx, x + 11, y + 6, 5, 3, '#d6336c');
	pixelEllipse(ctx, x + 7, y + 3, 7, 4, '#e64980');
	pixelEllipse(ctx, x + 6, y + 2, 5, 3, '#f783ac');
	pixelEllipse(ctx, x + 11, y + 5, 3, 2, '#faa2c1');
	px(ctx, x + 4, y + 1, 3, 1, '#ffdeeb');
	px(ctx, x + 9, y + 4, 2, 1, '#ffdeeb');
	// Gently drifting sakura petal
	const pCycle = (clock * 0.015) % 18;
	const pxPos = x + 10 + Math.sin(pCycle * 0.4) * 4;
	const pyPos = y + 5 + pCycle;
	if (pCycle < 14) {
		px(ctx, pxPos, pyPos, 1, 1, '#fcc2d7');
	}
}

function drawEspressoCart(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	clock: number
): void {
	pixelEllipse(ctx, x + 10, y + 21, 12, 3, 'rgba(0, 0, 0, 0.28)');
	// Wooden cart base
	px(ctx, x + 1, y + 11, 18, 10, '#1a1521');
	px(ctx, x + 2, y + 12, 16, 8, '#7c4a21');
	px(ctx, x + 2, y + 12, 16, 2, '#a66a38');
	// Awning poles
	px(ctx, x + 2, y + 3, 1, 9, '#c29b6c');
	px(ctx, x + 17, y + 3, 1, 9, '#c29b6c');
	// Striped awning canopy (crimson + cream)
	for (let s = 0; s < 5; s++) {
		px(ctx, x + s * 4, y + 1, 4, 4, s % 2 === 0 ? '#c92a2a' : '#fff4e6');
		px(ctx, x + s * 4, y + 4, 4, 1, s % 2 === 0 ? '#9c1c1c' : '#e8d8c3');
	}
	// Chrome espresso machine + tiny green ready LED
	px(ctx, x + 4, y + 6, 8, 6, '#343a40');
	px(ctx, x + 5, y + 7, 6, 3, '#868e96');
	px(ctx, x + 5, y + 7, 5, 1, '#dee2e6');
	px(ctx, x + 10, y + 8, 1, 1, '#51cf66');
	// Steaming porcelain mug
	px(ctx, x + 13, y + 9, 3, 3, '#f8f9fa');
	px(ctx, x + 16, y + 10, 1, 1, '#dee2e6');
	// Rising animated steam wisp
	const st = Math.floor(clock / 220) % 4;
	px(ctx, x + 14 + (st % 2), y + 7 - st, 1, 1, 'rgba(255, 255, 255, 0.65)');
	px(ctx, x + 14 - (st % 2), y + 5 - ((st + 2) % 4), 1, 1, 'rgba(255, 255, 255, 0.4)');
}

function drawTelescope(ctx: CanvasRenderingContext2D, x: number, y: number, clock: number): void {
	pixelEllipse(ctx, x + 6, y + 17, 7, 2, 'rgba(0, 0, 0, 0.25)');
	// Tripod legs
	px(ctx, x + 4, y + 8, 1, 9, '#8c6239');
	px(ctx, x + 7, y + 8, 1, 9, '#8c6239');
	px(ctx, x + 2, y + 13, 1, 4, '#6b4a2e');
	px(ctx, x + 9, y + 13, 1, 4, '#6b4a2e');
	px(ctx, x + 5, y + 7, 3, 2, '#495057');
	// Angled brass tube pointing up-left toward the stars/moon
	for (let i = 0; i < 12; i++) {
		const tx = x + 1 + i;
		const ty = y + 8 - Math.floor(i * 0.45);
		px(ctx, tx, ty, 2, 3, '#d99b1e');
		px(ctx, tx, ty, 2, 1, '#ffe066');
	}
	// Front objective lens + twinkle glint
	px(ctx, x + 12, y + 2, 3, 4, '#fab005');
	px(ctx, x + 14, y + 3, 1, 2, '#99e9f2');
	if (Math.sin(clock * 0.005) > 0.65) {
		px(ctx, x + 14, y + 1, 1, 1, '#ffffff');
	}
}

function drawForgeCat(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	purring: boolean,
	clock: number
): void {
	const bounce = purring ? Math.round(Math.sin(clock * 0.022) * 0.8) : 0;
	const cy = y + bounce;
	const blink = Math.floor(clock / 260) % 18 === 0;

	// Shadow
	pixelEllipse(ctx, x, y + 4, 8, 3, 'rgba(0, 0, 0, 0.28)');

	// Curled swaying tail
	const tailWag = Math.round(Math.sin(clock * (purring ? 0.018 : 0.005)) * 1.5);
	px(ctx, x + 5, cy, 4, 2, '#1a1521');
	px(ctx, x + 5, cy, 3, 1, '#e8590c');
	px(ctx, x + 8, cy - 2 + tailWag, 2, 3, '#ff922b');

	// Sitting body with dark outline + ginger tabby stripes
	px(ctx, x - 6, cy - 4, 12, 8, '#1a1521');
	px(ctx, x - 5, cy - 3, 10, 6, '#f76707');
	px(ctx, x - 4, cy - 3, 8, 4, '#ff922b');
	// Cream chest & paws
	px(ctx, x - 4, cy, 3, 3, '#ffe8cc');
	px(ctx, x - 1, cy + 1, 3, 2, '#ffd8a8');
	// Back tabby stripes
	px(ctx, x + 1, cy - 2, 1, 2, '#c94a06');
	px(ctx, x + 3, cy - 2, 1, 2, '#c94a06');

	// Head + pointed ears
	px(ctx, x - 7, cy - 10, 9, 7, '#1a1521');
	px(ctx, x - 6, cy - 9, 7, 5, '#ffa94d');
	px(ctx, x - 6, cy - 11, 2, 2, '#1a1521');
	px(ctx, x - 1, cy - 11, 2, 2, '#1a1521');
	px(ctx, x - 6, cy - 10, 2, 2, '#ff922b');
	px(ctx, x - 1, cy - 10, 2, 2, '#ff922b');
	px(ctx, x - 5, cy - 10, 1, 1, '#ffa8a8');
	px(ctx, x - 1, cy - 10, 1, 1, '#ffa8a8');

	// Face (closed happy eyes when purring, blinking amber eyes otherwise)
	if (purring) {
		px(ctx, x - 5, cy - 7, 2, 1, '#1a1521');
		px(ctx, x - 2, cy - 7, 2, 1, '#1a1521');
		px(ctx, x - 4, cy - 5, 2, 1, '#ff8787');
	} else if (!blink) {
		px(ctx, x - 5, cy - 7, 1, 2, '#1a1521');
		px(ctx, x - 2, cy - 7, 1, 2, '#1a1521');
		px(ctx, x - 5, cy - 7, 1, 1, '#8ce99a');
		px(ctx, x - 2, cy - 7, 1, 1, '#8ce99a');
	}
	// Tiny pink nose
	px(ctx, x - 3, cy - 6, 1, 1, '#ff8787');
}

function drawAnvilProp(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	glowing: boolean,
	clock: number
): void {
	// Shadow
	pixelEllipse(ctx, x, y + 8, 12, 3, 'rgba(0, 0, 0, 0.34)');

	// Warm aura when Ore is ready to forge
	if (glowing) {
		const gp = Math.sin(clock * 0.008) * 1.5;
		pixelEllipse(ctx, x, y - 5, 13 + gp, 6 + gp * 0.4, 'rgba(255, 180, 50, 0.16)');
	}

	// Oak stump base
	px(ctx, x - 7, y + 1, 14, 7, '#1a1521');
	px(ctx, x - 6, y + 2, 12, 5, '#6b4226');
	px(ctx, x - 4, y + 2, 2, 5, '#52311b');
	px(ctx, x + 2, y + 2, 2, 5, '#7f5030');

	// Forged-iron anvil body with crisp silhouette
	px(ctx, x - 8, y - 1, 16, 3, '#1a1521');
	px(ctx, x - 7, y, 14, 2, '#495057');
	px(ctx, x - 5, y - 4, 10, 4, '#343a40');
	px(ctx, x - 4, y - 4, 8, 4, '#495057');
	// Top table + pointed horn
	px(ctx, x - 11, y - 8, 22, 5, '#1a1521');
	px(ctx, x - 10, y - 7, 20, 3, '#6c757d');
	px(ctx, x - 10, y - 7, 19, 1, '#adb5bd');
	px(ctx, x - 14, y - 7, 4, 2, '#868e96');
	px(ctx, x - 15, y - 7, 2, 1, '#ced4da');

	// Molten-gold ingot resting on top when ore is available
	if (glowing) {
		px(ctx, x - 5, y - 10, 10, 3, '#e8590c');
		px(ctx, x - 4, y - 10, 8, 2, '#fcc419');
		px(ctx, x - 2, y - 10, 4, 1, '#fff9db');
	}
}

function drawHero(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	attack: number,
	level: number,
	inRaid: boolean,
	clock: number
): void {
	const lunge = Math.round(attack * 16);
	const bob = Math.round(Math.sin(clock * 0.0045) * 0.8);
	const hx = x + lunge;
	const hy = y + bob;
	const blink = Math.floor(clock / 230) % 21 === 0;

	// Soft ground shadow
	pixelEllipse(ctx, hx, y + 7, 9, 3, 'rgba(0, 0, 0, 0.34)');

	// Gentle floating focus motes when a Focus session is active
	if (inRaid) {
		for (let i = 0; i < 3; i++) {
			const ang = clock * 0.003 + i * 2.1;
			const mx = hx + Math.cos(ang) * 12;
			const my = hy - 10 + Math.sin(ang * 1.4) * 6;
			px(ctx, mx, my, 1, 1, i === 0 ? '#fff3bf' : '#ffd43b');
		}
	}

	// Swaying cloak behind shoulders
	const capeSway = Math.round(Math.sin(clock * 0.006) * 1);
	const cloakColor = level >= 5 ? '#4c2c99' : '#2d4399';
	const cloakDark = level >= 5 ? '#341d6e' : '#1e2e6e';
	px(ctx, hx - 9 + capeSway, hy - 9, 5, 11, '#14121d');
	px(ctx, hx - 8 + capeSway, hy - 8, 4, 9, cloakColor);
	px(ctx, hx - 8 + capeSway, hy - 2, 3, 3, cloakDark);

	// Boots
	px(ctx, hx - 5, hy + 2, 4, 5, '#14121d');
	px(ctx, hx + 1, hy + 2, 4, 5, '#14121d');
	px(ctx, hx - 4, hy + 2, 3, 4, '#4a3528');
	px(ctx, hx + 2, hy + 2, 3, 4, '#4a3528');

	// Torso + tunic + leather blacksmith apron with brass buckle
	const tunic = level >= 5 ? '#6741d9' : '#3b5bdb';
	const tunicHi = level >= 5 ? '#845ef7' : '#5c7cfa';
	px(ctx, hx - 6, hy - 10, 12, 13, '#14121d');
	px(ctx, hx - 5, hy - 9, 10, 11, tunic);
	px(ctx, hx - 5, hy - 9, 10, 2, tunicHi);
	// Leather apron
	px(ctx, hx - 3, hy - 7, 7, 9, '#7c4a21');
	px(ctx, hx - 2, hy - 7, 5, 7, '#995c2b');
	// Belt & buckle
	px(ctx, hx - 5, hy - 2, 10, 2, '#3d2514');
	px(ctx, hx, hy - 2, 2, 2, '#ffd43b');

	// Head + tousled pixel hair + headband
	px(ctx, hx - 6, hy - 21, 12, 12, '#14121d');
	px(ctx, hx - 5, hy - 19, 10, 9, '#f3c19d');
	px(ctx, hx - 5, hy - 12, 10, 2, '#df9e74'); // subtle chin shadow
	// Hair silhouette
	px(ctx, hx - 6, hy - 22, 11, 5, '#2b1e1a');
	px(ctx, hx - 5, hy - 23, 8, 2, '#3d2b25');
	px(ctx, hx - 6, hy - 18, 2, 4, '#2b1e1a');
	// Headband (turns gold at Lv 4+)
	const band = level >= 4 ? '#fcc419' : '#e03131';
	const bandHi = level >= 4 ? '#fff3bf' : '#ff8787';
	px(ctx, hx - 5, hy - 18, 10, 2, band);
	px(ctx, hx - 4, hy - 18, 6, 1, bandHi);
	// Headband tail fluttering behind
	px(ctx, hx - 8 + capeSway, hy - 17, 3, 2, band);

	// Eyes + warm cheek
	if (!blink) {
		px(ctx, hx + 1, hy - 15, 2, 2, '#14121d');
		px(ctx, hx + 2, hy - 15, 1, 1, '#ffffff');
	} else {
		px(ctx, hx + 1, hy - 14, 2, 1, '#14121d');
	}
	px(ctx, hx - 1, hy - 13, 2, 1, '#e8987c');

	// Tiered forging hammer (Iron → Bronze → Gold → Starforged)
	const swinging = attack > 0.18;
	const hammerHead = swinging
		? '#ffd43b'
		: level >= 7
			? '#3bc9db'
			: level >= 4
				? '#f59f00'
				: level >= 2
					? '#d9822b'
					: '#868e96';
	const hammerHi = swinging
		? '#fff9db'
		: level >= 7
			? '#c5f6fa'
			: level >= 4
				? '#fff3bf'
				: '#e9ecef';

	if (swinging) {
		// Extended forward strike pose
		px(ctx, hx + 5, hy - 8, 10, 2, '#8c5a32');
		px(ctx, hx + 12, hy - 12, 7, 9, '#14121d');
		px(ctx, hx + 13, hy - 11, 5, 7, hammerHead);
		px(ctx, hx + 13, hy - 11, 2, 7, hammerHi);
	} else {
		// Resting ready pose
		px(ctx, hx + 5, hy - 12, 2, 11, '#8c5a32');
		px(ctx, hx + 3, hy - 18, 9, 7, '#14121d');
		px(ctx, hx + 4, hy - 17, 7, 5, hammerHead);
		px(ctx, hx + 4, hy - 17, 7, 2, hammerHi);
	}
}

function drawBoss(
	ctx: CanvasRenderingContext2D,
	kind: BossKind,
	x: number,
	y: number,
	flash: number,
	clock: number
): void {
	const bob = Math.round(Math.sin(clock * 0.0055) * 2);
	const recoil = flash > 0.12 ? Math.round(flash * 6) : 0;
	const bx = x + recoil;
	const by = y + bob;
	const hit = flash > 0.25;

	// Ground shadow
	pixelEllipse(ctx, x + Math.round(recoil * 0.5), y + 12, 18, 5, 'rgba(0, 0, 0, 0.34)');

	if (kind === 'slime') {
		const squish = Math.round(Math.sin(clock * 0.0055) * 1.5);
		const outline = '#142419';
		const dark = hit ? '#ffffff' : '#2b8a3e';
		const mid = hit ? '#ffffff' : '#40c057';
		const light = hit ? '#ffffff' : '#69db7c';
		const gloss = '#d3f9d8';

		// Plump jelly dome silhouette
		pixelEllipse(ctx, bx, by + 2, 17 + squish, 11 - squish, outline);
		pixelEllipse(ctx, bx, by + 2, 15 + squish, 9 - squish, dark);
		pixelEllipse(ctx, bx, by, 14 + squish, 8 - squish, mid);
		pixelEllipse(ctx, bx - 2, by - 2, 10, 5, light);
		// Curved specular jelly highlight
		px(ctx, bx - 9, by - 5, 4, 2, gloss);
		px(ctx, bx - 10, by - 3, 2, 2, gloss);

		// Tiny lopsided golden crown ("King of Later")
		px(ctx, bx - 5, by - 13, 10, 5, '#1a1521');
		px(ctx, bx - 4, by - 12, 2, 3, '#fcc419');
		px(ctx, bx - 1, by - 13, 2, 4, '#ffd43b');
		px(ctx, bx + 2, by - 12, 2, 3, '#fcc419');
		px(ctx, bx - 4, by - 10, 8, 2, '#f59f00');
		px(ctx, bx, by - 10, 1, 1, '#ff6b6b');

		// Expressive smug eyes + little mouth
		const blink = Math.floor(clock / 280) % 19 === 0;
		if (!blink) {
			px(ctx, bx - 7, by - 2, 3, 4, '#14121d');
			px(ctx, bx + 3, by - 2, 3, 4, '#14121d');
			px(ctx, bx - 6, by - 1, 1, 1, '#ffffff');
			px(ctx, bx + 4, by - 1, 1, 1, '#ffffff');
		} else {
			px(ctx, bx - 7, by, 3, 1, '#14121d');
			px(ctx, bx + 3, by, 3, 1, '#14121d');
		}
		// Rosy cheeks + tiny smirk
		px(ctx, bx - 10, by + 2, 2, 1, '#ff8787');
		px(ctx, bx + 7, by + 2, 2, 1, '#ff8787');
		px(ctx, bx - 2, by + 3, 4, 1, '#142419');
		px(ctx, bx + 2, by + 2, 1, 1, '#142419');
	} else if (kind === 'bat') {
		const flap = Math.round(Math.sin(clock * 0.016) * 5);
		const outline = '#161124';
		const wingDark = hit ? '#ffffff' : '#4c2c99';
		const body = hit ? '#ffffff' : '#7048e8';
		const hi = hit ? '#ffffff' : '#9775fa';

		// Articulated pixel wings
		px(ctx, bx - 24, by - 8 + flap, 15, 9, outline);
		px(ctx, bx - 23, by - 7 + flap, 13, 6, wingDark);
		px(ctx, bx - 21, by - 6 + flap, 9, 3, body);
		px(ctx, bx + 9, by - 8 + flap, 15, 9, outline);
		px(ctx, bx + 10, by - 7 + flap, 13, 6, wingDark);
		px(ctx, bx + 12, by - 6 + flap, 9, 3, body);

		// Round fuzzy torso + tufted ears
		pixelEllipse(ctx, bx, by - 2, 11, 10, outline);
		pixelEllipse(ctx, bx, by - 2, 9, 8, body);
		pixelEllipse(ctx, bx - 1, by - 4, 6, 4, hi);
		px(ctx, bx - 9, by - 16, 4, 6, outline);
		px(ctx, bx - 8, by - 15, 2, 4, body);
		px(ctx, bx + 5, by - 16, 4, 6, outline);
		px(ctx, bx + 6, by - 15, 2, 4, body);

		// Glowing coral eyes + tiny fangs
		px(ctx, bx - 5, by - 4, 3, 3, '#14121d');
		px(ctx, bx + 2, by - 4, 3, 3, '#14121d');
		px(ctx, bx - 4, by - 3, 2, 2, '#ff6b6b');
		px(ctx, bx + 2, by - 3, 2, 2, '#ff6b6b');
		px(ctx, bx - 3, by + 2, 1, 2, '#ffffff');
		px(ctx, bx + 2, by + 2, 1, 2, '#ffffff');
	} else if (kind === 'golem') {
		const sway = Math.round(Math.sin(clock * 0.006) * 1.5);
		const outline = '#17191f';
		const stoneDark = hit ? '#ffffff' : '#495057';
		const stone = hit ? '#ffffff' : '#6c757d';
		const stoneHi = hit ? '#ffffff' : '#adb5bd';

		// Chunky swaying boulder arms
		px(ctx, bx - 23, by - 10 + sway, 8, 17, outline);
		px(ctx, bx - 22, by - 9 + sway, 6, 15, stoneDark);
		px(ctx, bx - 21, by - 8 + sway, 4, 6, stone);
		px(ctx, bx + 15, by - 10 - sway, 8, 17, outline);
		px(ctx, bx + 16, by - 9 - sway, 6, 15, stoneDark);
		px(ctx, bx + 17, by - 8 - sway, 4, 6, stone);

		// Hulking torso & mossy crown
		px(ctx, bx - 16, by - 20, 32, 29, outline);
		px(ctx, bx - 15, by - 19, 30, 27, stoneDark);
		px(ctx, bx - 13, by - 18, 26, 22, stone);
		px(ctx, bx - 11, by - 18, 20, 4, stoneHi);
		// Moss tuft on top
		px(ctx, bx - 8, by - 21, 9, 3, '#2f9e44');
		px(ctx, bx - 6, by - 22, 5, 2, '#51cf66');
		// Glowing amber rune eyes & chest crack
		px(ctx, bx - 8, by - 11, 5, 3, '#ffd43b');
		px(ctx, bx + 3, by - 11, 5, 3, '#ffd43b');
		px(ctx, bx - 1, by - 4, 2, 7, '#ff922b');
		px(ctx, bx - 4, by - 1, 8, 2, '#ffd43b');
	} else if (kind === 'wraith') {
		const wave = Math.round(Math.sin(clock * 0.01) * 2);
		const outline = '#10142b';
		const robeDark = hit ? '#ffffff' : '#1e2c6b';
		const robe = hit ? '#ffffff' : '#364fc7';
		const robeHi = hit ? '#ffffff' : '#5c7cfa';

		// Flowing tattered spectral cloak
		px(ctx, bx - 14, by - 19, 28, 25, outline);
		px(ctx, bx - 13, by - 18, 26, 22, robeDark);
		px(ctx, bx - 11, by - 17, 22, 18, robe);
		px(ctx, bx - 8, by - 18, 16, 4, robeHi);
		// Waving hem wisps
		px(ctx, bx - 13, by + 4 + wave, 5, 6, robeDark);
		px(ctx, bx - 4, by + 5 - wave, 7, 6, robe);
		px(ctx, bx + 8, by + 4 + wave, 5, 6, robeDark);
		// Hood shadow + piercing cyan eyes
		px(ctx, bx - 8, by - 14, 16, 10, '#0d1021');
		px(ctx, bx - 5, by - 10, 3, 2, '#66d9e8');
		px(ctx, bx + 2, by - 10, 3, 2, '#66d9e8');
		px(ctx, bx - 4, by - 10, 1, 1, '#e3fafc');
		px(ctx, bx + 3, by - 10, 1, 1, '#e3fafc');
		// Eerie glowing tiny screen aura in front
		px(ctx, bx - 15, by - 4, 4, 6, '#99e9f2');
		pixelEllipse(ctx, bx - 13, by - 1, 7, 5, 'rgba(102, 217, 232, 0.14)');
	} else {
		const outline = '#240b0e';
		const bodyDark = hit ? '#ffffff' : '#a61e22';
		const body = hit ? '#ffffff' : '#e03131';
		const hi = hit ? '#ffffff' : '#ff6b6b';

		// Scaled armored dragon body
		pixelEllipse(ctx, bx, by + 2, 16, 9, outline);
		pixelEllipse(ctx, bx, by + 2, 14, 7, bodyDark);
		pixelEllipse(ctx, bx, by, 11, 5, body);

		// Three swaying serpentine heads
		for (const ox of [-12, 0, 12]) {
			const hbob = Math.round(Math.sin(clock * 0.011 + ox * 0.4) * 2.5);
			const hx = bx + ox;
			const hy = by - 16 + hbob;
			// Neck
			px(ctx, hx - 2, hy + 8, 4, 9, outline);
			px(ctx, hx - 1, hy + 8, 2, 9, bodyDark);
			// Head + horns
			px(ctx, hx - 5, hy, 10, 9, outline);
			px(ctx, hx - 4, hy + 1, 8, 7, body);
			px(ctx, hx - 3, hy + 1, 6, 2, hi);
			px(ctx, hx - 5, hy - 2, 2, 3, '#ffd43b');
			px(ctx, hx + 3, hy - 2, 2, 3, '#ffd43b');
			// Glowing golden eyes
			px(ctx, hx - 3, hy + 4, 2, 2, '#ffd43b');
			px(ctx, hx + 1, hy + 4, 2, 2, '#ffd43b');
		}
	}
}

function drawSlashArc(ctx: CanvasRenderingContext2D, x: number, y: number, anim: number): void {
	if (anim <= 0.05) return;
	ctx.save();
	ctx.globalAlpha = Math.min(1, anim);
	ctx.strokeStyle = '#ffd43b';
	ctx.lineWidth = 2.5;
	ctx.lineCap = 'round';
	ctx.beginPath();
	ctx.arc(x, y, 19, -Math.PI * 0.78, -Math.PI * 0.08 + (1 - anim) * 0.65);
	ctx.stroke();
	ctx.strokeStyle = '#fff9db';
	ctx.lineWidth = 1.2;
	ctx.beginPath();
	ctx.arc(x, y, 17, -Math.PI * 0.72, -Math.PI * 0.14 + (1 - anim) * 0.55);
	ctx.stroke();
	ctx.restore();
}

/** Render the cozy handcrafted pixel-art Focus Forge campfire diorama (`840×450` at 3×). */
export function renderForgeScene(ctx: CanvasRenderingContext2D, engine: ForgeEngine): void {
	const inBattle = engine.sprint.active && !engine.sprint.isBreak;
	const inBreak = engine.sprint.active && Boolean(engine.sprint.isBreak);
	const { level } = levelFromXp(engine.save.xp);

	ctx.save();
	ctx.scale(RENDER_SCALE, RENDER_SCALE);
	ctx.imageSmoothingEnabled = false;

	// 1. Twilight sky, crescent moon, mountains & pine treeline
	drawSkyAndBackdrop(ctx, inBattle, inBreak, engine.clock);

	// 2. Cozy clearing ground, lantern post & warm campfire illumination
	drawClearingGround(ctx, inBattle, engine.hasUpgrade('campfire'), engine.clock);

	// 3. Background camp upgrades along the treeline
	if (engine.hasUpgrade('bookshelf')) {
		drawBookshelf(ctx, 10, 62, engine.clock);
	}
	if (engine.hasUpgrade('bonsai')) {
		drawBonsai(ctx, 74, 66, engine.clock);
	}
	if (engine.hasUpgrade('espresso')) {
		drawEspressoCart(ctx, 122, 68, engine.clock);
	}
	if (engine.hasUpgrade('telescope')) {
		drawTelescope(ctx, 250, 72, engine.clock);
	}

	// 4. Foreground camp props (campfire, cat, anvil)
	drawCampfire(ctx, 44, 110, engine.hasUpgrade('campfire'), engine.clock);

	if (engine.hasUpgrade('cat')) {
		drawForgeCat(ctx, 68, 116, engine.clock < engine.catPurrUntil, engine.clock);
	}

	drawAnvilProp(ctx, 140, 116, engine.anvil.active || engine.save.ore > 0, engine.clock);

	// 5. Hero, distraction monster, and golden slash trail
	drawHero(ctx, 96, 108, engine.heroAttackAnim, level, inBattle, engine.clock);
	drawBoss(ctx, engine.boss.kind, 210, 100, engine.boss.hitFlash, engine.clock);
	drawSlashArc(ctx, 204, 96, engine.heroSlashAnim);

	// 6. Floating embers & burst particles
	for (const p of engine.particles) {
		ctx.save();
		ctx.globalAlpha = Math.max(0, 1 - p.life / p.maxLife);
		px(ctx, p.x, p.y, p.size, p.size, p.color);
		ctx.restore();
	}

	// Gentle ambient fireflies drifting across the dusk clearing
	for (let i = 0; i < 3; i++) {
		const t = engine.clock * 0.001 + i * 2.4;
		const fx = 28 + ((i * 86 + Math.sin(t * 0.7) * 18) % 230);
		const fy = 78 + Math.cos(t * 1.1) * 10;
		const alpha = 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(t * 2.3));
		ctx.fillStyle = `rgba(255, 240, 160, ${alpha.toFixed(2)})`;
		ctx.fillRect(Math.round(fx), Math.round(fy), 1, 1);
	}

	ctx.restore();

	// --- Pass 2: crisp high-DPI floating hit & reward callouts only (HUD lives cleanly in HTML) ---
	if (engine.floats.length > 0) {
		ctx.save();
		ctx.textBaseline = 'middle';
		ctx.font = '700 20px ui-monospace, SFMono-Regular, Menlo, monospace';
		ctx.textAlign = 'center';
		ctx.lineWidth = 4;
		ctx.lineJoin = 'round';
		ctx.strokeStyle = 'rgba(15, 16, 28, 0.9)';
		for (const f of engine.floats) {
			ctx.save();
			ctx.globalAlpha = Math.max(0, 1 - f.life / f.maxLife);
			const fx = Math.round(f.x * RENDER_SCALE);
			const fy = Math.round(f.y * RENDER_SCALE);
			ctx.strokeText(f.text, fx, fy);
			ctx.fillStyle = f.color;
			ctx.fillText(f.text, fx, fy);
			ctx.restore();
		}
		ctx.restore();
	}
}

/** Hit-test clickable props on the Focus Forge camp canvas. */
export function hitTestForgeScene(
	engine: ForgeEngine,
	offsetX: number,
	offsetY: number,
	cssWidth: number,
	cssHeight: number
): ForgeSceneHit {
	if (!cssWidth || !cssHeight) return null;
	const sx = (offsetX / cssWidth) * CANVAS_W;
	const sy = (offsetY / cssHeight) * CANVAS_H;

	if (Math.hypot(sx - 140, sy - 114) <= 18) return 'anvil';
	if (engine.hasUpgrade('cat') && Math.hypot(sx - 68, sy - 114) <= 14) return 'cat';
	if (Math.hypot(sx - 44, sy - 108) <= 16) return 'campfire';
	return null;
}
