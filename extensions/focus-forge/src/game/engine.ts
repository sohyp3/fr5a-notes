import type {
	AnvilRound,
	BossKind,
	BossState,
	CampUpgradeId,
	CustomQuest,
	FloatingNumber,
	ForgeParticle,
	ForgeSave,
	ForgedRelic,
	NoteQuest,
	RelicRarity,
	SprintState
} from './types';

export const CANVAS_W = 280;
export const CANVAS_H = 150;
export const MARKER = '<!-- fr5a-focus-forge: 1 -->';
export const ORE_COST_SPARKS = 25;

export interface CampUpgradeDef {
	id: CampUpgradeId;
	name: string;
	cost: number;
	perk: string;
}

export const CAMP_UPGRADES: readonly CampUpgradeDef[] = [
	{ id: 'campfire', name: 'Everflame Pit', cost: 20, perk: '+15% Focus DPS' },
	{ id: 'cat', name: 'Forge Cat', cost: 35, perk: '+15% Sparks earned' },
	{ id: 'bonsai', name: 'Pixel Bonsai', cost: 50, perk: 'Wider Anvil sweet spot' },
	{ id: 'espresso', name: 'Espresso Cart', cost: 70, perk: '+25% Task Crit damage' },
	{ id: 'bookshelf', name: 'Tome Shelf', cost: 90, perk: '+20% XP gained' },
	{ id: 'telescope', name: 'Star Scope', cost: 120, perk: 'Higher rare relic odds' }
];

export interface RelicTemplate {
	id: string;
	name: string;
	perk: string;
	color: string;
}

export const RELIC_TEMPLATES: readonly RelicTemplate[] = [
	{ id: 'espresso-chalice', name: 'Espresso Chalice', perk: '+10% Sparks', color: '#e09f2d' },
	{ id: 'mech-keycap', name: 'Mechanical Keycap', perk: '+2 Focus DPS', color: '#4dabf7' },
	{ id: 'rubber-duck', name: 'Rubber Duck Familiar', perk: '+20% Task Crit', color: '#ffd43b' },
	{ id: 'markdown-quill', name: 'Golden Markdown Quill', perk: '+15% Note XP', color: '#ff922b' },
	{ id: 'inbox-crown', name: 'Zero-Inbox Crown', perk: 'Wider Sweet Spot', color: '#c77dff' },
	{ id: 'focus-lantern', name: 'Focus Lantern', perk: '+15% Sprint XP', color: '#51cf66' },
	{ id: 'chrono-watch', name: 'Chrono Pocketwatch', perk: '+20% Combo Power', color: '#66d9e8' },
	{ id: 'ship-horn', name: 'Ship Horn', perk: '+20% Boss Bounty', color: '#ff6b6b' }
];

export const SPRINT_PRESETS: readonly { label: string; minutes: number; sec: number }[] = [
	{ label: '5m Micro', minutes: 5, sec: 5 * 60 },
	{ label: '15m Raid', minutes: 15, sec: 15 * 60 },
	{ label: '25m Focus', minutes: 25, sec: 25 * 60 },
	{ label: '45m Deep', minutes: 45, sec: 45 * 60 }
];

const BOSS_ROSTER: readonly { kind: BossKind; name: string; title: string; baseHp: number }[] = [
	{ kind: 'slime', name: 'Procrastination Slime', title: 'King of "Later"', baseHp: 120 },
	{ kind: 'bat', name: 'Context-Switch Bat', title: 'Screecher of Tabs', baseHp: 150 },
	{ kind: 'golem', name: 'Scope-Creep Golem', title: 'Builder of Side Quests', baseHp: 190 },
	{ kind: 'wraith', name: 'Doomscroll Wraith', title: 'Thief of Hours', baseHp: 220 },
	{ kind: 'hydra', name: 'Legacy Bug Hydra', title: 'Two Heads Per Fix', baseHp: 260 }
];

const CHECKBOX_RE = /^(\s*[-*+]\s*)\[([ xX])\]\s+(.+?)\s*$/;

export function localDayKey(now = Date.now()): string {
	const d = new Date(now);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function levelFromXp(xp: number): { level: number; into: number; needed: number } {
	let level = 1;
	let remaining = Math.max(0, Math.floor(xp));
	while (true) {
		const needed = 80 + (level - 1) * 45;
		if (remaining < needed) return { level, into: remaining, needed };
		remaining -= needed;
		level++;
	}
}

export function defaultSave(): ForgeSave {
	return {
		xp: 0,
		sparks: 25,
		ore: 1,
		streakDays: 0,
		lastActiveDay: null,
		sprintsCompleted: 0,
		bossesDefeated: 0,
		tasksCompleted: 0,
		upgrades: [],
		relics: [],
		customQuests: [
			{
				id: 'q-welcome-1',
				text: 'Start your first Focus Sprint',
				done: false,
				createdAt: Date.now()
			},
			{
				id: 'q-welcome-2',
				text: 'Temper your starter Ore at the Anvil',
				done: false,
				createdAt: Date.now()
			}
		]
	};
}

/** Extract Markdown checkbox tasks (`- [ ]` / `- [x]`) from a note body. */
export function parseNoteCheckboxes(
	noteId: string,
	noteTitle: string,
	content: string
): NoteQuest[] {
	const out: NoteQuest[] = [];
	const lines = content.split(/\r?\n/);
	let inFence = false;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (/^\s*```/.test(line)) {
			inFence = !inFence;
			continue;
		}
		if (inFence) continue;
		const m = CHECKBOX_RE.exec(line);
		if (!m) continue;
		out.push({
			key: `${noteId}:${i}`,
			noteId,
			noteTitle,
			lineIndex: i,
			text: m[3].trim(),
			done: m[2].toLowerCase() === 'x'
		});
	}
	return out;
}

/** Toggle a specific checkbox line inside a Markdown document, preserving line endings. */
export function toggleMarkdownCheckbox(
	content: string,
	lineIndex: number,
	done: boolean
): string | null {
	const eol = content.includes('\r\n') ? '\r\n' : '\n';
	const lines = content.split(/\r?\n/);
	if (lineIndex < 0 || lineIndex >= lines.length) return null;
	const m = CHECKBOX_RE.exec(lines[lineIndex]);
	if (!m) return null;
	lines[lineIndex] = `${m[1]}[${done ? 'x' : ' '}] ${m[3]}`;
	return lines.join(eol);
}

let floatSeq = 0;

/**
 * Pure simulation engine for Focus Forge:
 * - Boss raids driven by Focus Sprints & real Markdown task completions
 * - Playable 3-strike Anvil Tempering mini-game
 * - Camp upgrades & streak/level progression
 */
export class ForgeEngine {
	save: ForgeSave;
	boss: BossState;
	sprint: SprintState;
	anvil: AnvilRound;
	floats: FloatingNumber[] = [];
	particles: ForgeParticle[] = [];
	clock = 0;
	heroAttackAnim = 0;
	lastBanner = '';

	private sprintTickAccum = 0;

	constructor(save?: ForgeSave) {
		this.save = save ? cloneSave(save) : defaultSave();
		this.boss = this.makeBoss(this.save.bossesDefeated);
		this.sprint = {
			active: false,
			paused: false,
			totalSec: 25 * 60,
			remainingSec: 25 * 60,
			label: '25m Focus',
			combo: 0,
			damageDealt: 0
		};
		this.anvil = {
			active: false,
			strikesLeft: 0,
			maxStrikes: 3,
			cursor: 0.15,
			dir: 1,
			speed: 0.95,
			zoneStart: 0.38,
			zoneEnd: 0.62,
			score: 0,
			strikeResults: [],
			lastResult: null
		};
	}

	setSave(next: ForgeSave): void {
		this.save = cloneSave(next);
		this.boss = this.makeBoss(this.save.bossesDefeated);
	}

	private makeBoss(index: number): BossState {
		const tpl = BOSS_ROSTER[index % BOSS_ROSTER.length];
		const tier = Math.floor(index / BOSS_ROSTER.length) + 1;
		const maxHp = Math.round(tpl.baseHp * (1 + (tier - 1) * 0.45));
		return {
			kind: tpl.kind,
			name: tier > 1 ? `${tpl.name} Mk.${tier}` : tpl.name,
			title: tpl.title,
			hp: maxHp,
			maxHp,
			level: index + 1,
			hitFlash: 0
		};
	}

	hasUpgrade(id: CampUpgradeId): boolean {
		return this.save.upgrades.includes(id);
	}

	private sparkMultiplier(): number {
		let m = 1;
		if (this.hasUpgrade('cat')) m += 0.15;
		if (this.save.relics.some((r) => r.templateId === 'espresso-chalice')) m += 0.1;
		return m;
	}

	private xpMultiplier(): number {
		let m = 1;
		if (this.hasUpgrade('bookshelf')) m += 0.2;
		if (this.save.relics.some((r) => r.templateId === 'focus-lantern')) m += 0.15;
		return m;
	}

	private focusDps(): number {
		const { level } = levelFromXp(this.save.xp);
		let dps = 2 + Math.floor(level / 2);
		if (this.hasUpgrade('campfire')) dps = Math.round(dps * 1.15);
		if (this.save.relics.some((r) => r.templateId === 'mech-keycap')) dps += 2;
		return dps;
	}

	private taskCritDamage(): number {
		const { level } = levelFromXp(this.save.xp);
		let dmg = 26 + level * 4;
		if (this.hasUpgrade('espresso')) dmg = Math.round(dmg * 1.25);
		if (this.save.relics.some((r) => r.templateId === 'rubber-duck')) dmg = Math.round(dmg * 1.2);
		if (this.sprint.active) {
			const comboBoost = this.save.relics.some((r) => r.templateId === 'chrono-watch')
				? 0.18
				: 0.12;
			dmg = Math.round(dmg * (1 + Math.min(5, this.sprint.combo) * comboBoost));
		}
		return dmg;
	}

	private touchStreak(now = Date.now()): void {
		const today = localDayKey(now);
		if (this.save.lastActiveDay === today) return;
		if (this.save.lastActiveDay) {
			const prev = new Date(`${this.save.lastActiveDay}T00:00:00`).getTime();
			const curr = new Date(`${today}T00:00:00`).getTime();
			const diffDays = Math.round((curr - prev) / 86_400_000);
			this.save.streakDays = diffDays === 1 ? this.save.streakDays + 1 : 1;
		} else {
			this.save.streakDays = 1;
		}
		this.save.lastActiveDay = today;
	}

	private addFloat(x: number, y: number, text: string, color: string): void {
		this.floats.push({
			id: ++floatSeq,
			x,
			y,
			vy: -20,
			text,
			color,
			life: 0,
			maxLife: 1100
		});
		if (this.floats.length > 16) this.floats.shift();
	}

	private burst(x: number, y: number, color: string, count: number): void {
		for (let i = 0; i < count; i++) {
			const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
			const s = 18 + Math.random() * 26;
			this.particles.push({
				x,
				y,
				vx: Math.cos(a) * s,
				vy: Math.sin(a) * s - 12,
				color,
				size: 2 + (i % 2),
				life: 0,
				maxLife: 650 + Math.random() * 350
			});
		}
		if (this.particles.length > 90) this.particles.splice(0, this.particles.length - 90);
	}

	/** Start a timed focus raid against the current distraction boss. */
	startSprint(totalSec: number, label: string): void {
		this.touchStreak();
		this.sprint = {
			active: true,
			paused: false,
			totalSec: Math.max(10, Math.floor(totalSec)),
			remainingSec: Math.max(10, Math.floor(totalSec)),
			label,
			combo: 0,
			damageDealt: 0
		};
		this.sprintTickAccum = 0;
		this.lastBanner = `Focus Raid started: ${label}!`;
		this.burst(82, 92, '#ffd43b', 8);
	}

	togglePauseSprint(): void {
		if (!this.sprint.active) return;
		this.sprint.paused = !this.sprint.paused;
	}

	stopSprint(): void {
		this.sprint.active = false;
		this.sprint.paused = false;
	}

	/** Complete the active sprint (called automatically at 0s or via manual finish). */
	completeSprint(): { xp: number; sparks: number; ore: number } {
		this.touchStreak();
		const mins = Math.max(1, Math.round(this.sprint.totalSec / 60));
		const xp = Math.round((25 + mins * 3) * this.xpMultiplier());
		const sparks = Math.round((12 + mins) * this.sparkMultiplier());
		const ore = 1;
		this.save.xp += xp;
		this.save.sparks += sparks;
		this.save.ore += ore;
		this.save.sprintsCompleted++;
		this.sprint.active = false;
		this.sprint.paused = false;
		this.sprint.remainingSec = 0;
		this.dealBossDamage(Math.max(40, this.focusDps() * 14), true);
		this.lastBanner = `Sprint complete! +${xp} XP, +${sparks} Sparks, +1 Ore`;
		this.burst(140, 72, '#ffd43b', 18);
		this.addFloat(130, 56, `+${sparks} Sparks`, '#ffd43b');
		return { xp, sparks, ore };
	}

	/** Apply boss damage and reward bounty if boss falls. */
	dealBossDamage(amount: number, crit = false): boolean {
		const dmg = Math.max(1, Math.round(amount));
		this.boss.hp = Math.max(0, this.boss.hp - dmg);
		this.boss.hitFlash = 1;
		this.heroAttackAnim = 1;
		this.sprint.damageDealt += dmg;
		this.addFloat(
			198 + (Math.random() - 0.5) * 16,
			74,
			crit ? `CRIT -${dmg}!` : `-${dmg}`,
			crit ? '#ffd43b' : '#ff8787'
		);
		this.burst(198, 86, crit ? '#ffd43b' : '#ff6b6b', crit ? 10 : 5);

		if (this.boss.hp <= 0) {
			const defeatedName = this.boss.name;
			this.save.bossesDefeated++;
			const hornBoost = this.save.relics.some((r) => r.templateId === 'ship-horn') ? 1.2 : 1;
			const bountySparks = Math.round(20 * this.sparkMultiplier() * hornBoost);
			const bountyXp = Math.round(35 * this.xpMultiplier());
			this.save.sparks += bountySparks;
			this.save.xp += bountyXp;
			this.save.ore += 1;
			this.burst(198, 80, '#69db7c', 18);
			this.addFloat(180, 54, `DEFEATED! +1 Ore`, '#69db7c');
			this.lastBanner = `Defeated ${defeatedName}! +${bountySparks} Sparks & +1 Ore`;
			this.boss = this.makeBoss(this.save.bossesDefeated);
			return true;
		}
		return false;
	}

	/** Reward completing a real workspace note task or custom micro-quest. */
	rewardTaskCompleted(
		title: string,
		fromNote = false
	): { xp: number; sparks: number; dmg: number } {
		this.touchStreak();
		this.save.tasksCompleted++;
		if (this.sprint.active) this.sprint.combo++;
		const noteBonus =
			fromNote && this.save.relics.some((r) => r.templateId === 'markdown-quill') ? 1.15 : 1;
		const xp = Math.round((fromNote ? 18 : 14) * this.xpMultiplier() * noteBonus);
		const sparks = Math.round((fromNote ? 10 : 8) * this.sparkMultiplier());
		const dmg = this.taskCritDamage();
		this.save.xp += xp;
		this.save.sparks += sparks;
		this.dealBossDamage(dmg, true);
		this.lastBanner = `Quest done: "${title.slice(0, 32)}" (+${sparks} Sparks, -${dmg} Boss HP)`;
		return { xp, sparks, dmg };
	}

	/** Add a custom micro-quest stored in FocusForge/chronicle.md. */
	addCustomQuest(text: string): CustomQuest | null {
		const trimmed = text.trim();
		if (!trimmed) return null;
		const quest: CustomQuest = {
			id: `q-${Date.now().toString(36)}-${Math.floor(Math.random() * 999)}`,
			text: trimmed.slice(0, 90),
			done: false,
			createdAt: Date.now()
		};
		this.save.customQuests = [quest, ...this.save.customQuests].slice(0, 30);
		return quest;
	}

	toggleCustomQuest(id: string): boolean {
		const q = this.save.customQuests.find((item) => item.id === id);
		if (!q) return false;
		q.done = !q.done;
		if (q.done) {
			this.rewardTaskCompleted(q.text, false);
		}
		return q.done;
	}

	removeCustomQuest(id: string): void {
		this.save.customQuests = this.save.customQuests.filter((q) => q.id !== id);
	}

	/** Buy an Ore using Sparks so players can always visit the Anvil. */
	buyOre(): boolean {
		if (this.save.sparks < ORE_COST_SPARKS) return false;
		this.save.sparks -= ORE_COST_SPARKS;
		this.save.ore += 1;
		this.lastBanner = 'Smelted +1 Forge Ore!';
		return true;
	}

	/** Unlock a visual camp upgrade with Sparks. */
	buyUpgrade(id: CampUpgradeId): boolean {
		if (this.hasUpgrade(id)) return false;
		const def = CAMP_UPGRADES.find((u) => u.id === id);
		if (!def || this.save.sparks < def.cost) return false;
		this.save.sparks -= def.cost;
		this.save.upgrades = [...this.save.upgrades, id];
		this.lastBanner = `Unlocked ${def.name}! (${def.perk})`;
		this.burst(140, 88, '#ffd43b', 16);
		return true;
	}

	/** Start a 3-strike Anvil Tempering mini-game consuming 1 Ore. */
	startAnvil(): boolean {
		if (this.anvil.active || this.save.ore < 1) return false;
		this.save.ore--;
		const extraWidth =
			(this.hasUpgrade('bonsai') ? 0.06 : 0) +
			(this.save.relics.some((r) => r.templateId === 'inbox-crown') ? 0.05 : 0);
		const width = Math.min(0.42, 0.24 + extraWidth);
		const center = 0.5;
		this.anvil = {
			active: true,
			strikesLeft: 3,
			maxStrikes: 3,
			cursor: 0.08,
			dir: 1,
			speed: 0.92,
			zoneStart: center - width / 2,
			zoneEnd: center + width / 2,
			score: 0,
			strikeResults: [],
			lastResult: null
		};
		this.lastBanner = 'Anvil heated! Strike in the golden zone (3 strikes).';
		return true;
	}

	/** Strike the anvil at the current cursor position! */
	strikeAnvil(): { quality: 'perfect' | 'good' | 'miss'; forged: ForgedRelic | null } | null {
		if (!this.anvil.active || this.anvil.strikesLeft <= 0) return null;
		const c = this.anvil.cursor;
		const mid = (this.anvil.zoneStart + this.anvil.zoneEnd) / 2;
		const half = (this.anvil.zoneEnd - this.anvil.zoneStart) / 2;
		const dist = Math.abs(c - mid);

		let quality: 'perfect' | 'good' | 'miss';
		if (dist <= half * 0.48) {
			quality = 'perfect';
			this.anvil.score += 100;
			this.burst(140, 96, '#ffd43b', 12);
			this.addFloat(140, 74, 'PERFECT!', '#ffd43b');
		} else if (dist <= half) {
			quality = 'good';
			this.anvil.score += 65;
			this.burst(140, 96, '#ff922b', 7);
			this.addFloat(140, 74, 'GOOD!', '#ff922b');
		} else {
			quality = 'miss';
			this.anvil.score += 20;
			this.addFloat(140, 74, 'CLANG', '#adb5bd');
		}

		this.anvil.strikeResults = [...this.anvil.strikeResults, quality];
		this.anvil.strikesLeft--;
		// Each strike speeds up the hammer slightly for tension.
		this.anvil.speed += 0.26;

		if (this.anvil.strikesLeft <= 0) {
			const forged = this.finishAnvil();
			return { quality, forged };
		}
		return { quality, forged: null };
	}

	private finishAnvil(): ForgedRelic {
		const score = this.anvil.score + (this.hasUpgrade('telescope') ? 25 : 0);
		let rarity: RelicRarity = 'common';
		if (score >= 285) rarity = 'legendary';
		else if (score >= 220) rarity = 'epic';
		else if (score >= 150) rarity = 'rare';

		// Prefer an uncollected relic first so progression feels rewarding.
		const owned = new Set(this.save.relics.map((r) => r.templateId));
		const pool = RELIC_TEMPLATES.filter((t) => !owned.has(t.id));
		const pickFrom = pool.length ? pool : RELIC_TEMPLATES;
		const tpl = pickFrom[(this.save.relics.length + Math.floor(score)) % pickFrom.length];

		const relic: ForgedRelic = {
			id: `rel-${Date.now().toString(36)}-${this.save.relics.length}`,
			templateId: tpl.id,
			name: tpl.name,
			perk: tpl.perk,
			rarity,
			forgedAt: Date.now()
		};
		this.save.relics = [relic, ...this.save.relics].slice(0, 40);
		const xpBonus =
			rarity === 'legendary' ? 40 : rarity === 'epic' ? 28 : rarity === 'rare' ? 18 : 10;
		this.save.xp += xpBonus;
		this.anvil.active = false;
		this.anvil.lastResult = relic;
		this.lastBanner = `Forged ${rarity.toUpperCase()} ${relic.name}! (+${xpBonus} XP)`;
		this.burst(140, 80, '#c77dff', 18);
		return relic;
	}

	/** Advance animations, sprint countdown, boss DPS ticks, and anvil hammer cursor. */
	tick(dtMs: number): boolean {
		const dt = Math.min(100, Math.max(0, dtMs));
		this.clock += dt;
		const sec = dt / 1000;
		let stateChanged = false;

		this.boss.hitFlash = Math.max(0, this.boss.hitFlash - sec * 3.5);
		this.heroAttackAnim = Math.max(0, this.heroAttackAnim - sec * 4);

		// Ambient campfire embers.
		if (Math.random() < sec * (this.hasUpgrade('campfire') ? 5 : 2.5)) {
			this.particles.push({
				x: 44 + (Math.random() - 0.5) * 8,
				y: 106,
				vx: (Math.random() - 0.5) * 6,
				vy: -14 - Math.random() * 10,
				color: Math.random() < 0.5 ? '#ffd43b' : '#ff922b',
				size: 2,
				life: 0,
				maxLife: 800
			});
		}

		// Sprint countdown & boss battle ticks (every 1s).
		if (this.sprint.active && !this.sprint.paused) {
			this.sprintTickAccum += dt;
			while (this.sprintTickAccum >= 1000) {
				this.sprintTickAccum -= 1000;
				this.sprint.remainingSec = Math.max(0, this.sprint.remainingSec - 1);
				stateChanged = true;
				if (this.sprint.remainingSec % 3 === 0 && this.sprint.remainingSec > 0) {
					this.dealBossDamage(this.focusDps(), false);
				}
				if (this.sprint.remainingSec === 0) {
					this.completeSprint();
					break;
				}
			}
		}

		// Anvil hammer oscillation.
		if (this.anvil.active) {
			this.anvil.cursor += this.anvil.dir * this.anvil.speed * sec;
			if (this.anvil.cursor >= 0.96) {
				this.anvil.cursor = 0.96;
				this.anvil.dir = -1;
			} else if (this.anvil.cursor <= 0.04) {
				this.anvil.cursor = 0.04;
				this.anvil.dir = 1;
			}
		}

		// Update floating numbers & particles.
		for (let i = this.floats.length - 1; i >= 0; i--) {
			const f = this.floats[i];
			f.life += dt;
			f.y += f.vy * sec;
			if (f.life >= f.maxLife) this.floats.splice(i, 1);
		}
		for (let i = this.particles.length - 1; i >= 0; i--) {
			const p = this.particles[i];
			p.life += dt;
			p.x += p.vx * sec;
			p.y += p.vy * sec;
			p.vy += 26 * sec;
			if (p.life >= p.maxLife) this.particles.splice(i, 1);
		}

		return stateChanged;
	}
}

function cloneSave(s: ForgeSave): ForgeSave {
	return {
		xp: s.xp,
		sparks: s.sparks,
		ore: s.ore,
		streakDays: s.streakDays,
		lastActiveDay: s.lastActiveDay,
		sprintsCompleted: s.sprintsCompleted,
		bossesDefeated: s.bossesDefeated,
		tasksCompleted: s.tasksCompleted,
		upgrades: [...s.upgrades],
		relics: s.relics.map((r) => ({ ...r })),
		customQuests: s.customQuests.map((q) => ({ ...q }))
	};
}

const VALID_UPGRADES = new Set<CampUpgradeId>(CAMP_UPGRADES.map((u) => u.id));

export function serializeForgeMarkdown(save: ForgeSave): string {
	const { level } = levelFromXp(save.xp);
	const quests = save.customQuests.map((q) => `- [${q.done ? 'x' : ' '}] ${q.text}`).join('\n');
	return [
		MARKER,
		`# Focus Forge Chronicle`,
		'',
		`- Level: **${level}** (${save.xp} XP)`,
		`- Sparks: **${save.sparks}** · Ore: **${save.ore}** · Streak: **${save.streakDays}d**`,
		`- Sprints: ${save.sprintsCompleted} · Bosses defeated: ${save.bossesDefeated} · Quests done: ${save.tasksCompleted}`,
		`- Camp upgrades: ${save.upgrades.join(', ') || 'none'}`,
		`- Forged relics: ${save.relics.length}`,
		'',
		'## Micro-Quests',
		quests || '- (none)',
		'',
		'```json',
		JSON.stringify(save, null, 2),
		'```',
		''
	].join('\n');
}

export function parseForgeMarkdown(text: string): ForgeSave {
	const base = defaultSave();
	const match = /```json\s*([\s\S]*?)\s*```/.exec(text);
	if (!match) return base;
	try {
		const raw = JSON.parse(match[1]) as Partial<ForgeSave>;
		const num = (v: unknown, fallback: number) =>
			typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : fallback;
		const upgrades = Array.isArray(raw.upgrades)
			? raw.upgrades.filter(
					(u): u is CampUpgradeId => typeof u === 'string' && VALID_UPGRADES.has(u as CampUpgradeId)
				)
			: [];
		const relics: ForgedRelic[] = Array.isArray(raw.relics)
			? raw.relics
					.filter((r): r is ForgedRelic =>
						Boolean(r && typeof r.id === 'string' && typeof r.name === 'string')
					)
					.slice(0, 40)
			: [];
		const customQuests: CustomQuest[] = Array.isArray(raw.customQuests)
			? raw.customQuests
					.filter((q): q is CustomQuest =>
						Boolean(q && typeof q.id === 'string' && typeof q.text === 'string')
					)
					.slice(0, 30)
					.map((q) => ({
						id: q.id,
						text: q.text.slice(0, 90),
						done: Boolean(q.done),
						createdAt: typeof q.createdAt === 'number' ? q.createdAt : Date.now()
					}))
			: base.customQuests;
		return {
			xp: num(raw.xp, 0),
			sparks: num(raw.sparks, base.sparks),
			ore: num(raw.ore, base.ore),
			streakDays: num(raw.streakDays, 0),
			lastActiveDay: typeof raw.lastActiveDay === 'string' ? raw.lastActiveDay : null,
			sprintsCompleted: num(raw.sprintsCompleted, 0),
			bossesDefeated: num(raw.bossesDefeated, 0),
			tasksCompleted: num(raw.tasksCompleted, 0),
			upgrades,
			relics,
			customQuests
		};
	} catch {
		return base;
	}
}
