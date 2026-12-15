import { CANVAS_W, ForgeEngine } from './engine';
import type { BossKind } from './types';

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

function drawHero(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	attack: number,
	clock: number
): void {
	const lunge = Math.round(attack * 14);
	const bob = Math.round(Math.sin(clock * 0.005) * 1);
	const hx = x + lunge;
	const hy = y + bob;

	// Shadow.
	px(ctx, hx - 7, y + 6, 14, 3, 'rgba(0,0,0,0.3)');
	// Boots.
	px(ctx, hx - 4, hy + 2, 3, 5, '#3b2f2f');
	px(ctx, hx + 1, hy + 2, 3, 5, '#3b2f2f');
	// Forge apron + tunic.
	px(ctx, hx - 6, hy - 9, 12, 11, '#3b5bdb');
	px(ctx, hx - 4, hy - 7, 8, 9, '#8c5930');
	// Head + blacksmith headband.
	px(ctx, hx - 5, hy - 18, 10, 9, '#f2bd94');
	px(ctx, hx - 6, hy - 20, 12, 4, '#2b211c');
	px(ctx, hx - 6, hy - 16, 12, 2, '#ff6b6b');
	// Eyes.
	px(ctx, hx + 1, hy - 14, 2, 2, '#1a1a1d');
	// Glowing forging hammer.
	const swing = attack > 0.2 ? -6 : 0;
	px(ctx, hx + 6, hy - 10 + swing, 2, 10, '#a67c52');
	px(ctx, hx + 4, hy - 15 + swing, 8, 5, attack > 0.2 ? '#ffd43b' : '#adb5bd');
	px(ctx, hx + 5, hy - 14 + swing, 6, 2, '#f8f9fa');
}

function drawBoss(
	ctx: CanvasRenderingContext2D,
	kind: BossKind,
	x: number,
	y: number,
	flash: number,
	clock: number
): void {
	const bob = Math.round(Math.sin(clock * 0.006) * 2.5);
	const shake = flash > 0.1 ? Math.round(Math.sin(clock * 0.08) * 3) : 0;
	const bx = x + shake;
	const by = y + bob;
	const hit = flash > 0.25;

	px(ctx, bx - 16, y + 10, 32, 5, 'rgba(0,0,0,0.32)');

	if (kind === 'slime') {
		px(ctx, bx - 14, by - 8, 28, 18, hit ? '#ffffff' : '#51cf66');
		px(ctx, bx - 11, by - 14, 22, 8, hit ? '#ffffff' : '#69db7c');
		px(ctx, bx - 8, by - 11, 5, 3, '#b2f2bb');
		// Sleepy menacing eyes.
		px(ctx, bx - 7, by - 4, 4, 4, '#1a1a1d');
		px(ctx, bx + 3, by - 4, 4, 4, '#1a1a1d');
		px(ctx, bx - 6, by - 3, 2, 2, '#ffe066');
		px(ctx, bx + 4, by - 3, 2, 2, '#ffe066');
	} else if (kind === 'bat') {
		const flap = Math.round(Math.sin(clock * 0.018) * 5);
		px(ctx, bx - 22, by - 10 + flap, 12, 7, hit ? '#ffffff' : '#5f3dc4');
		px(ctx, bx + 10, by - 10 + flap, 12, 7, hit ? '#ffffff' : '#5f3dc4');
		px(ctx, bx - 10, by - 12, 20, 18, hit ? '#ffffff' : '#7950f2');
		px(ctx, bx - 9, by - 17, 4, 6, '#5f3dc4');
		px(ctx, bx + 5, by - 17, 4, 6, '#5f3dc4');
		px(ctx, bx - 5, by - 6, 3, 3, '#ff6b6b');
		px(ctx, bx + 2, by - 6, 3, 3, '#ff6b6b');
	} else if (kind === 'golem') {
		px(ctx, bx - 16, by - 18, 32, 28, hit ? '#ffffff' : '#6c757d');
		px(ctx, bx - 12, by - 22, 24, 6, hit ? '#ffffff' : '#868e96');
		px(ctx, bx - 22, by - 10, 7, 16, '#495057');
		px(ctx, bx + 15, by - 10, 7, 16, '#495057');
		px(ctx, bx - 8, by - 12, 5, 3, '#ffd43b');
		px(ctx, bx + 3, by - 12, 5, 3, '#ffd43b');
	} else if (kind === 'wraith') {
		px(ctx, bx - 12, by - 20, 24, 24, hit ? '#ffffff' : '#364fc7');
		px(ctx, bx - 14, by + 2, 6, 8, '#1c2b70');
		px(ctx, bx - 4, by + 4, 8, 7, '#1c2b70');
		px(ctx, bx + 8, by + 2, 6, 8, '#1c2b70');
		px(ctx, bx - 6, by - 11, 4, 3, '#66d9e8');
		px(ctx, bx + 2, by - 11, 4, 3, '#66d9e8');
	} else {
		// Bug Hydra (3 little heads!)
		px(ctx, bx - 14, by - 6, 28, 16, hit ? '#ffffff' : '#c92a2a');
		for (const ox of [-12, 0, 12]) {
			const hbob = Math.round(Math.sin(clock * 0.01 + ox) * 2);
			px(ctx, bx + ox - 5, by - 18 + hbob, 10, 12, hit ? '#ffffff' : '#fa5252');
			px(ctx, bx + ox - 2, by - 14 + hbob, 2, 2, '#ffd43b');
			px(ctx, bx + ox + 1, by - 14 + hbob, 2, 2, '#ffd43b');
		}
	}
}

function drawCampfire(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	upgraded: boolean,
	clock: number
): void {
	// Stone ring & logs.
	px(ctx, x - 9, y + 3, 18, 4, '#5c636e');
	px(ctx, x - 6, y + 1, 12, 3, '#7c4a21');
	const flicker = Math.round(Math.sin(clock * 0.018) * 2);
	const h = upgraded ? 15 : 10;
	// Warm glow halo.
	px(ctx, x - 16, y - 6, 32, 14, upgraded ? 'rgba(255, 169, 77, 0.2)' : 'rgba(255, 146, 43, 0.12)');
	px(ctx, x - 5, y - h + 4 + flicker, 10, h - 2, '#fd7e14');
	px(ctx, x - 3, y - h + 6 - flicker, 6, h - 5, '#ffd43b');
	px(ctx, x - 1, y - 3, 2, 4, '#fff9db');
}

function drawAnvilProp(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	glowing: boolean
): void {
	px(ctx, x - 8, y + 4, 16, 4, '#2b2d42');
	px(ctx, x - 5, y, 10, 5, '#495057');
	px(ctx, x - 11, y - 5, 22, 5, '#6c757d');
	px(ctx, x - 13, y - 4, 4, 3, '#868e96');
	if (glowing) {
		px(ctx, x - 5, y - 7, 10, 3, '#ff922b');
		px(ctx, x - 3, y - 7, 6, 2, '#fff3bf');
	}
}

/** Render the 280×150 Focus Forge pixel camp / battle scene. */
export function renderForgeScene(ctx: CanvasRenderingContext2D, engine: ForgeEngine): void {
	ctx.imageSmoothingEnabled = false;
	const inBattle = engine.sprint.active;

	// 1. Twilight sky backdrop.
	px(ctx, 0, 0, CANVAS_W, 44, inBattle ? '#1b1430' : '#161b33');
	px(ctx, 0, 44, CANVAS_W, 42, inBattle ? '#2b1c47' : '#242b4d');
	px(ctx, 0, 86, CANVAS_W, 64, inBattle ? '#282138' : '#26303d');

	// Twinkling stars + crescent moon.
	const stars = [
		[18, 12],
		[46, 22],
		[78, 10],
		[118, 18],
		[154, 12],
		[192, 24],
		[228, 14],
		[258, 22],
		[94, 32],
		[208, 34]
	];
	for (let i = 0; i < stars.length; i++) {
		const [sx, sy] = stars[i];
		const on = Math.sin(engine.clock * 0.004 + i * 1.9) > -0.25;
		px(ctx, sx, sy, 2, 2, on ? '#fff3bf' : '#748ffc');
	}
	px(ctx, 238, 12, 12, 12, '#ffe899');
	px(ctx, 243, 12, 8, 9, inBattle ? '#1b1430' : '#161b33');

	// Distant mountain ridge.
	for (let i = 0; i < 8; i++) {
		const mx = i * 38 - 10;
		const mh = 18 + (i % 3) * 8;
		px(ctx, mx, 86 - mh, 44, mh, inBattle ? '#201836' : '#1d243b');
	}

	// Ground floor tiles.
	px(ctx, 0, 86, CANVAS_W, 4, inBattle ? '#493c66' : '#3a4a5e');
	for (let gx = 0; gx < CANVAS_W; gx += 20) {
		px(ctx, gx, 94, 10, 4, 'rgba(255,255,255,0.03)');
		px(ctx, gx + 10, 114, 10, 4, 'rgba(255,255,255,0.03)');
	}

	// 2. Camp upgrades rendered visibly in the pixel camp!
	drawCampfire(ctx, 44, 108, engine.hasUpgrade('campfire'), engine.clock);

	if (engine.hasUpgrade('bookshelf')) {
		px(ctx, 10, 62, 24, 28, '#6f4518');
		px(ctx, 12, 65, 20, 6, '#3a220c');
		px(ctx, 13, 66, 4, 5, '#ff6b6b');
		px(ctx, 18, 66, 4, 5, '#4dabf7');
		px(ctx, 23, 66, 4, 5, '#51cf66');
		px(ctx, 12, 74, 20, 6, '#3a220c');
		px(ctx, 14, 75, 5, 5, '#ffd43b');
		px(ctx, 21, 75, 4, 5, '#c77dff');
	}

	if (engine.hasUpgrade('bonsai')) {
		px(ctx, 98, 80, 12, 6, '#b8643c');
		px(ctx, 103, 71, 3, 9, '#6f4518');
		px(ctx, 97, 65, 14, 7, '#f783ac');
		px(ctx, 100, 62, 8, 4, '#fcc2d7');
	}

	if (engine.hasUpgrade('espresso')) {
		px(ctx, 120, 74, 16, 14, '#495057');
		px(ctx, 122, 76, 12, 5, '#868e96');
		px(ctx, 131, 77, 2, 2, '#51cf66');
		px(ctx, 125, 83, 5, 4, '#ffffff');
	}

	if (engine.hasUpgrade('telescope')) {
		px(ctx, 250, 78, 2, 12, '#adb5bd');
		px(ctx, 256, 78, 2, 12, '#adb5bd');
		px(ctx, 246, 72, 16, 4, '#ffd43b');
		px(ctx, 259, 70, 5, 4, '#fab005');
	}

	if (engine.hasUpgrade('cat')) {
		const blink = Math.floor(engine.clock / 250) % 16 === 0;
		const cx = 64;
		const cy = 114;
		px(ctx, cx - 5, cy - 3, 10, 6, '#ff922b');
		px(ctx, cx - 6, cy - 7, 7, 5, '#ffa94d');
		px(ctx, cx - 6, cy - 9, 2, 2, '#ff922b');
		px(ctx, cx - 1, cy - 9, 2, 2, '#ff922b');
		if (!blink) {
			px(ctx, cx - 5, cy - 5, 1, 1, '#1a1a1d');
			px(ctx, cx - 2, cy - 5, 1, 1, '#1a1a1d');
		}
		// Swishing tail.
		const tail = Math.round(Math.sin(engine.clock * 0.006) * 2);
		px(ctx, cx + 5, cy - 3 + tail, 4, 2, '#ff922b');
	}

	// 3. Central anvil prop.
	drawAnvilProp(ctx, 140, 114, engine.anvil.active || engine.save.ore > 0);

	// 4. Hero & Distraction Boss.
	drawHero(ctx, 96, 106, engine.heroAttackAnim, engine.clock);
	drawBoss(ctx, engine.boss.kind, 206, 98, engine.boss.hitFlash, engine.clock);

	// 5. Boss HP bar at top right.
	const barX = 148;
	const barY = 10;
	const barW = 120;
	px(ctx, barX - 1, barY - 1, barW + 2, 9, '#0f1324');
	px(ctx, barX, barY, barW, 7, '#343a40');
	const ratio = engine.boss.maxHp > 0 ? engine.boss.hp / engine.boss.maxHp : 0;
	px(ctx, barX, barY, Math.round(barW * ratio), 7, '#fa5252');
	ctx.font = 'bold 7px monospace';
	ctx.fillStyle = '#f8f9fa';
	ctx.textAlign = 'right';
	ctx.fillText(
		`${engine.boss.name.slice(0, 20)} ${engine.boss.hp}/${engine.boss.maxHp}`,
		barX + barW,
		barY + 17
	);

	// 6. Particles.
	for (const p of engine.particles) {
		ctx.save();
		ctx.globalAlpha = Math.max(0, 1 - p.life / p.maxLife);
		px(ctx, p.x, p.y, p.size, p.size, p.color);
		ctx.restore();
	}

	// 7. Floating damage / reward numbers.
	ctx.font = 'bold 8px monospace';
	ctx.textAlign = 'center';
	for (const f of engine.floats) {
		ctx.save();
		ctx.globalAlpha = Math.max(0, 1 - f.life / f.maxLife);
		ctx.fillStyle = '#0f1324';
		ctx.fillText(f.text, Math.round(f.x) + 1, Math.round(f.y) + 1);
		ctx.fillStyle = f.color;
		ctx.fillText(f.text, Math.round(f.x), Math.round(f.y));
		ctx.restore();
	}
}
