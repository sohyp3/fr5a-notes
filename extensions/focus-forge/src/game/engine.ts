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
	PersistedSprint,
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

export const RARITY_RANK: Record<RelicRarity, number> = {
	common: 0,
	rare: 1,
	epic: 2,
	legendary: 3
};

export const RARITY_SCALE: Record<RelicRarity, number> = {
	common: 1,
	rare: 1.25,
	epic: 1.6,
	legendary: 2
};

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
const VALID_RARITIES = new Set<RelicRarity>(['common', 'rare', 'epic', 'legendary']);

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
				rewarded: false,
				createdAt: Date.now()
			},
			{
				id: 'q-welcome-2',
				text: 'Temper your starter Ore at the Anvil',
				done: false,
				rewarded: false,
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
	const counts = new Map<string, number>();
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
		const text = m[3].trim();
		const norm = text.toLowerCase().replace(/\s+/g, ' ');
		const occ = counts.get(norm) ?? 0;
		counts.set(norm, occ + 1);
		out.push({
			key: `${noteId}:${i}`,
			stableKey: `${noteId}::${norm}::${occ}`,
			noteId,
			noteTitle,
			lineIndex: i,
			text,
			done: m[2].toLowerCase() === 'x'
		});
	}
	return out;
}

/**
 * Toggle a specific checkbox line inside a Markdown document, preserving line endings.
 * When `expectedText` is given and `lineIndex` shifted due to edits above, locates the
 * matching checkbox line outside code fences automatically.
 */
export function toggleMarkdownCheckbox(
	content: string,
	lineIndex: number,
	done: boolean,
	expectedText?: string
): string | null {
	const eol = content.includes('\r\n') ? '\r\n' : '\n';
	const lines = content.split(/\r?\n/);
	const wanted = expectedText?.trim();

	if (lineIndex >= 0 && lineIndex < lines.length) {
		const direct = CHECKBOX_RE.exec(lines[lineIndex]);
		if (direct && (!wanted || direct[3].trim() === wanted)) {
			lines[lineIndex] = `${direct[1]}[${done ? 'x' : ' '}] ${direct[3]}`;
			return lines.join(eol);
		}
	}

	if (!wanted) return null;

	// Fallback: search outside code fences for the matching checkbox text.
	let inFence = false;
	let fallbackIdx = -1;
	for (let i = 0; i < lines.length; i++) {
		if (/^\s*```/.test(lines[i])) {
			inFence = !inFence;
			continue;
		}
		if (inFence) continue;
		const m = CHECKBOX_RE.exec(lines[i]);
		if (!m || m[3].trim() !== wanted) continue;
		const curDone = m[2].toLowerCase() === 'x';
		if (curDone !== done) {
			lines[i] = `${m[1]}[${done ? 'x' : ' '}] ${m[3]}`;
			return lines.join(eol);
		}
		if (fallbackIdx < 0) fallbackIdx = i;
	}
	if (fallbackIdx >= 0) {
		const m = CHECKBOX_RE.exec(lines[fallbackIdx])!;
		lines[fallbackIdx] = `${m[1]}[${done ? 'x' : ' '}] ${m[3]}`;
		return lines.join(eol);
	}
	return null;
}

let floatSeq = 0;

/**
 * Pure simulation engine for Focus Forge:
 * - Wall-clock resilient Boss raids driven by Focus Sprints & real Markdown tasks
 * - Playable 3-strike Anvil Tempering mini-game with rarity-scaled relics
 * - Camp upgrades, persisted boss HP, & streak/level progression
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
	heroSlashAnim = 0;
	catPurrUntil = 0;
	lastBanner = '';

	private sprintTickAccum = 0;

	constructor(save?: ForgeSave) {
		this.save = save ? cloneSave(save) : defaultSave();
		this.boss = this.makeBoss(this.save.bossesDefeated, this.save.bossHp);
		this.save.bossHp = this.boss.hp;
		this.sprint = {
			active: false,
			paused: false,
			isBreak: false,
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
			lastResult: null,
			lastUpgraded: false
		};
	}

	setSave(next: ForgeSave): void {
		this.save = cloneSave(next);
		this.boss = this.makeBoss(this.save.bossesDefeated, this.save.bossHp);
		this.save.bossHp = this.boss.hp;
	}

	private makeBoss(index: number, savedHp?: number): BossState {
		const tpl = BOSS_ROSTER[index % BOSS_ROSTER.length];
		const tier = Math.floor(index / BOSS_ROSTER.length) + 1;
		const maxHp = Math.round(tpl.baseHp * (1 + (tier - 1) * 0.45));
		const hp =
			typeof savedHp === 'number' && Number.isFinite(savedHp) && savedHp > 0
				? Math.min(maxHp, Math.max(1, Math.floor(savedHp)))
				: maxHp;
		return {
			kind: tpl.kind,
			name: tier > 1 ? `${tpl.name} Mk.${tier}` : tpl.name,
			title: tpl.title,
			hp,
			maxHp,
			level: index + 1,
			hitFlash: 0
		};
	}

	hasUpgrade(id: CampUpgradeId): boolean {
		return this.save.upgrades.includes(id);
	}

	/** Highest rarity multiplier owned for a given relic template (0 if not yet forged). */
	relicPower(templateId: string): number {
		let best = 0;
		for (const r of this.save.relics) {
			if (r.templateId !== templateId) continue;
			const scale = RARITY_SCALE[r.rarity] ?? 1;
			if (scale > best) best = scale;
		}
		return best;
	}

	private sparkMultiplier(): number {
		let m = 1;
		if (this.hasUpgrade('cat')) m += 0.15;
		const chalice = this.relicPower('espresso-chalice');
		if (chalice > 0) m += 0.1 * chalice;
		return m;
	}

	private xpMultiplier(): number {
		let m = 1;
		if (this.hasUpgrade('bookshelf')) m += 0.2;
		const lantern = this.relicPower('focus-lantern');
		if (lantern > 0) m += 0.15 * lantern;
		return m;
	}

	focusDps(): number {
		const { level } = levelFromXp(this.save.xp);
		let dps = 2 + Math.floor(level / 2);
		if (this.hasUpgrade('campfire')) dps = Math.round(dps * 1.15);
		const keycap = this.relicPower('mech-keycap');
		if (keycap > 0) dps += Math.round(2 * keycap);
		return dps;
	}

	taskCritDamage(): number {
		const { level } = levelFromXp(this.save.xp);
		let dmg = 26 + level * 4;
		if (this.hasUpgrade('espresso')) dmg = Math.round(dmg * 1.25);
		const duck = this.relicPower('rubber-duck');
		if (duck > 0) dmg = Math.round(dmg * (1 + 0.2 * duck));
		if (this.sprint.active && !this.sprint.isBreak) {
			const watch = this.relicPower('chrono-watch');
			const comboBoost = 0.12 + 0.06 * watch;
			dmg = Math.round(dmg * (1 + Math.min(5, this.sprint.combo) * comboBoost));
		}
		return dmg;
	}

	/** Effective combat & progression stats for HUD display. */
	combatStats(): {
		dps: number;
		crit: number;
		xpPct: number;
		sparksPct: number;
		uniqueRelics: number;
		totalTemplates: number;
	} {
		const unique = new Set(this.save.relics.map((r) => r.templateId)).size;
		return {
			dps: this.focusDps(),
			crit: this.taskCritDamage(),
			xpPct: Math.round((this.xpMultiplier() - 1) * 100),
			sparksPct: Math.round((this.sparkMultiplier() - 1) * 100),
			uniqueRelics: unique,
			totalTemplates: RELIC_TEMPLATES.length
		};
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
		const clamped = Math.max(10, Math.floor(totalSec));
		this.sprint = {
			active: true,
			paused: false,
			isBreak: false,
			totalSec: clamped,
			remainingSec: clamped,
			label,
			combo: 0,
			damageDealt: 0
		};
		this.sprintTickAccum = 0;
		this.lastBanner = `Focus Raid started: ${label}!`;
		this.burst(82, 92, '#ffd43b', 8);
	}

	/** Start a cozy camp rest break (no boss damage, restores energy). */
	startBreak(totalSec = 5 * 60, label = '5m Camp Break'): void {
		const clamped = Math.max(10, Math.floor(totalSec));
		this.sprint = {
			active: true,
			paused: false,
			isBreak: true,
			totalSec: clamped,
			remainingSec: clamped,
			label,
			combo: 0,
			damageDealt: 0
		};
		this.sprintTickAccum = 0;
		this.lastBanner = `Resting by the campfire (${label}).`;
		this.burst(44, 100, '#ff922b', 10);
	}

	/** Restore a persisted active sprint snapshot from device state. */
	restoreSprint(saved: PersistedSprint): void {
		if (!saved.active) return;
		this.sprint = {
			active: true,
			paused: Boolean(saved.paused),
			isBreak: Boolean(saved.isBreak),
			totalSec: Math.max(10, Math.floor(saved.totalSec)),
			remainingSec: Math.max(0, Math.floor(saved.remainingSec)),
			label: saved.label || 'Focus',
			combo: Math.max(0, Math.floor(saved.combo || 0)),
			damageDealt: Math.max(0, Math.floor(saved.damageDealt || 0))
		};
		this.sprintTickAccum = 0;
	}

	togglePauseSprint(): void {
		if (!this.sprint.active) return;
		this.sprint.paused = !this.sprint.paused;
	}

	stopSprint(): void {
		this.sprint.active = false;
		this.sprint.paused = false;
		this.sprint.isBreak = false;
	}

	/**
	 * Complete the active sprint. Natural completion (`early = false`) grants a +25% Full Raid
	 * bonus; early manual completion prorates XP/Sparks by elapsed progress (floor 25%).
	 */
	completeSprint(early = false): {
		xp: number;
		sparks: number;
		ore: number;
		bossDefeated: boolean;
	} {
		if (this.sprint.isBreak) {
			this.sprint.active = false;
			this.sprint.paused = false;
			this.sprint.isBreak = false;
			this.sprint.remainingSec = 0;
			this.lastBanner = 'Break complete! Ready for the next Focus Raid.';
			this.burst(44, 100, '#ffd43b', 12);
			return { xp: 0, sparks: 0, ore: 0, bossDefeated: false };
		}
		this.touchStreak();
		const mins = Math.max(1, Math.round(this.sprint.totalSec / 60));
		const elapsedFrac = Math.min(
			1,
			Math.max(
				0,
				(this.sprint.totalSec - this.sprint.remainingSec) / Math.max(1, this.sprint.totalSec)
			)
		);
		const scale = early ? Math.max(0.25, elapsedFrac) : 1.25;
		const xp = Math.max(8, Math.round((25 + mins * 3) * this.xpMultiplier() * scale));
		const sparks = Math.max(6, Math.round((12 + mins) * this.sparkMultiplier() * scale));
		const ore = 1;
		this.save.xp += xp;
		this.save.sparks += sparks;
		this.save.ore += ore;
		this.save.sprintsCompleted++;
		this.sprint.active = false;
		this.sprint.paused = false;
		this.sprint.isBreak = false;
		this.sprint.remainingSec = 0;
		const finisherDmg = Math.max(
			24,
			Math.round(Math.max(40, this.focusDps() * 14) * Math.min(1, scale))
		);
		const bossDefeated = this.dealBossDamage(finisherDmg, true);
		this.lastBanner = early
			? `Raid finished early! +${xp} XP, +${sparks} Sparks, +1 Ore`
			: `Full Raid complete! +${xp} XP, +${sparks} Sparks, +1 Ore`;
		this.burst(140, 72, '#ffd43b', 18);
		this.addFloat(130, 56, `+${sparks} Sparks`, '#ffd43b');
		return { xp, sparks, ore, bossDefeated };
	}

	/**
	 * Advance an active, unpaused sprint by `elapsedSec` real wall-clock seconds.
	 * Works cleanly even when returning from a hidden tab or another application.
	 */
	advanceSprintSeconds(elapsedSec: number): {
		changed: boolean;
		completed: { xp: number; sparks: number; ore: number; bossDefeated: boolean } | null;
		breakDone: boolean;
		bossDefeated: boolean;
	} {
		const step = Math.floor(elapsedSec);
		if (!this.sprint.active || this.sprint.paused || step <= 0) {
			return { changed: false, completed: null, breakDone: false, bossDefeated: false };
		}

		const prevRem = this.sprint.remainingSec;
		const applied = Math.min(step, prevRem);
		this.sprint.remainingSec = Math.max(0, prevRem - applied);

		if (this.sprint.isBreak) {
			if (this.sprint.remainingSec === 0) {
				this.completeSprint(false);
				return { changed: true, completed: null, breakDone: true, bossDefeated: false };
			}
			return { changed: applied > 0, completed: null, breakDone: false, bossDefeated: false };
		}

		// Count every 3-second DPS boundary crossed (excluding 0, handled by completeSprint).
		let hitCount = 0;
		const low = Math.max(1, this.sprint.remainingSec);
		const high = prevRem - 1;
		if (high >= low) {
			hitCount = Math.floor(high / 3) - Math.floor((low - 1) / 3);
		}

		let bossDefeated = false;
		if (hitCount > 0) {
			const perHit = this.focusDps();
			if (hitCount <= 3) {
				for (let i = 0; i < hitCount; i++) {
					if (this.dealBossDamage(perHit, false)) bossDefeated = true;
				}
			} else {
				// Aggregate long background catch-up into clean damage chunks so particles stay crisp.
				let remainingDmg = hitCount * perHit;
				let safety = 12;
				while (remainingDmg > 0 && safety-- > 0) {
					const chunk = Math.min(remainingDmg, this.boss.hp);
					remainingDmg -= chunk;
					if (this.dealBossDamage(chunk, false)) bossDefeated = true;
				}
			}
		}

		if (this.sprint.remainingSec === 0) {
			const completed = this.completeSprint(false);
			return {
				changed: true,
				completed,
				breakDone: false,
				bossDefeated: bossDefeated || completed.bossDefeated
			};
		}

		return { changed: applied > 0, completed: null, breakDone: false, bossDefeated };
	}

	/** Apply boss damage and reward bounty if boss falls. */
	dealBossDamage(amount: number, crit = false): boolean {
		const dmg = Math.max(1, Math.round(amount));
		this.boss.hp = Math.max(0, this.boss.hp - dmg);
		this.boss.hitFlash = 1;
		this.heroAttackAnim = 1;
		this.heroSlashAnim = 1;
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
			const horn = this.relicPower('ship-horn');
			const hornBoost = horn > 0 ? 1 + 0.2 * horn : 1;
			const bountySparks = Math.round(20 * this.sparkMultiplier() * hornBoost);
			const bountyXp = Math.round(35 * this.xpMultiplier());
			this.save.sparks += bountySparks;
			this.save.xp += bountyXp;
			this.save.ore += 1;
			this.burst(198, 80, '#69db7c', 18);
			this.addFloat(180, 54, `DEFEATED! +1 Ore`, '#69db7c');
			this.lastBanner = `Defeated ${defeatedName}! +${bountySparks} Sparks & +1 Ore`;
			this.boss = this.makeBoss(this.save.bossesDefeated);
			this.save.bossHp = this.boss.hp;
			return true;
		}
		this.save.bossHp = this.boss.hp;
		return false;
	}

	/** Reward completing a real workspace note task or custom micro-quest. */
	rewardTaskCompleted(
		title: string,
		fromNote = false
	): { xp: number; sparks: number; dmg: number; bossDefeated: boolean } {
		this.touchStreak();
		this.save.tasksCompleted++;
		if (this.sprint.active && !this.sprint.isBreak) this.sprint.combo++;
		const quill = fromNote ? this.relicPower('markdown-quill') : 0;
		const noteBonus = quill > 0 ? 1 + 0.15 * quill : 1;
		const xp = Math.round((fromNote ? 18 : 14) * this.xpMultiplier() * noteBonus);
		const sparks = Math.round((fromNote ? 10 : 8) * this.sparkMultiplier());
		const dmg = this.taskCritDamage();
		this.save.xp += xp;
		this.save.sparks += sparks;
		const bossDefeated = this.dealBossDamage(dmg, true);
		this.lastBanner = `Quest done: "${title.slice(0, 32)}" (+${sparks} Sparks, -${dmg} Boss HP)`;
		return { xp, sparks, dmg, bossDefeated };
	}

	/** Add a custom micro-quest stored in FocusForge/chronicle.md. */
	addCustomQuest(text: string): CustomQuest | null {
		const trimmed = text.trim();
		if (!trimmed) return null;
		const quest: CustomQuest = {
			id: `q-${Date.now().toString(36)}-${Math.floor(Math.random() * 999)}`,
			text: trimmed.slice(0, 90),
			done: false,
			rewarded: false,
			createdAt: Date.now()
		};
		this.save.customQuests = [quest, ...this.save.customQuests].slice(0, 30);
		return quest;
	}

	toggleCustomQuest(id: string): { done: boolean; rewarded: boolean; bossDefeated: boolean } {
		const q = this.save.customQuests.find((item) => item.id === id);
		if (!q) return { done: false, rewarded: false, bossDefeated: false };
		q.done = !q.done;
		if (q.done && !q.rewarded) {
			q.rewarded = true;
			const res = this.rewardTaskCompleted(q.text, false);
			return { done: true, rewarded: true, bossDefeated: res.bossDefeated };
		}
		return { done: q.done, rewarded: false, bossDefeated: false };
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

	/** Pet the Forge Cat (if unlocked) or stoke the campfire for cozy particles. */
	petCat(): boolean {
		if (!this.hasUpgrade('cat')) return false;
		this.catPurrUntil = this.clock + 2500;
		this.burst(64, 106, '#ff8787', 6);
		this.addFloat(64, 96, 'Purr ♥', '#ffa8a8');
		return true;
	}

	stokeCampfire(): void {
		this.burst(44, 102, '#ffd43b', 9);
	}

	/** Start a 3-strike Anvil Tempering mini-game consuming 1 Ore. */
	startAnvil(): boolean {
		if (this.anvil.active || this.save.ore < 1) return false;
		this.save.ore--;
		const crown = this.relicPower('inbox-crown');
		const extraWidth =
			(this.hasUpgrade('bonsai') ? 0.06 : 0) + (crown > 0 ? 0.05 * Math.min(1.5, crown) : 0);
		const width = Math.min(0.44, 0.24 + extraWidth);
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
			lastResult: null,
			lastUpgraded: false
		};
		this.lastBanner = 'Anvil heated! Hit the golden core 3 times (Space or click).';
		return true;
	}

	/** Strike the anvil at the current cursor position! */
	strikeAnvil(): {
		quality: 'perfect' | 'good' | 'miss';
		forged: ForgedRelic | null;
		upgraded: boolean;
	} | null {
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
		this.anvil.speed += 0.26;

		if (this.anvil.strikesLeft <= 0) {
			const { relic, upgraded } = this.finishAnvil();
			return { quality, forged: relic, upgraded };
		}
		return { quality, forged: null, upgraded: false };
	}

	private finishAnvil(): { relic: ForgedRelic; upgraded: boolean } {
		const score = this.anvil.score + (this.hasUpgrade('telescope') ? 25 : 0);
		let rarity: RelicRarity = 'common';
		if (score >= 285) rarity = 'legendary';
		else if (score >= 220) rarity = 'epic';
		else if (score >= 150) rarity = 'rare';

		// Prefer uncollected relics first, then relics that can be upgraded to a higher rarity.
		const ownedBest = new Map<string, ForgedRelic>();
		for (const r of this.save.relics) {
			const cur = ownedBest.get(r.templateId);
			if (!cur || RARITY_RANK[r.rarity] > RARITY_RANK[cur.rarity]) {
				ownedBest.set(r.templateId, r);
			}
		}
		const uncollected = RELIC_TEMPLATES.filter((t) => !ownedBest.has(t.id));
		const upgradeable = RELIC_TEMPLATES.filter((t) => {
			const prev = ownedBest.get(t.id);
			return prev && RARITY_RANK[rarity] > RARITY_RANK[prev.rarity];
		});
		const pickFrom = uncollected.length
			? uncollected
			: upgradeable.length
				? upgradeable
				: RELIC_TEMPLATES;
		const tpl = pickFrom[(this.save.relics.length + Math.floor(score)) % pickFrom.length];

		const relic: ForgedRelic = {
			id: `rel-${Date.now().toString(36)}-${this.save.relics.length}`,
			templateId: tpl.id,
			name: tpl.name,
			perk: tpl.perk,
			rarity,
			forgedAt: Date.now()
		};

		const existing = ownedBest.get(tpl.id);
		let upgraded = false;
		let salvageSparks = 0;
		if (existing && RARITY_RANK[rarity] > RARITY_RANK[existing.rarity]) {
			upgraded = true;
			this.save.relics = [relic, ...this.save.relics.filter((r) => r.templateId !== tpl.id)].slice(
				0,
				40
			);
		} else if (existing) {
			salvageSparks =
				rarity === 'legendary' ? 35 : rarity === 'epic' ? 24 : rarity === 'rare' ? 16 : 10;
			this.save.sparks += salvageSparks;
		} else {
			this.save.relics = [relic, ...this.save.relics].slice(0, 40);
		}

		const xpBonus =
			rarity === 'legendary' ? 40 : rarity === 'epic' ? 28 : rarity === 'rare' ? 18 : 10;
		this.save.xp += xpBonus;
		this.anvil.active = false;
		this.anvil.lastResult = relic;
		this.anvil.lastUpgraded = upgraded;
		this.lastBanner = upgraded
			? `Upgraded ${relic.name} to ${rarity.toUpperCase()}! (+${xpBonus} XP)`
			: salvageSparks > 0
				? `Masterwork salvage! +${salvageSparks} Sparks & +${xpBonus} XP`
				: `Forged ${rarity.toUpperCase()} ${relic.name}! (+${xpBonus} XP)`;
		this.burst(140, 80, '#c77dff', 18);
		return { relic, upgraded };
	}

	/** Advance visual animations, anvil hammer cursor, and optionally sprint timer ticks. */
	tick(dtMs: number, opts?: { advanceSprint?: boolean; slowVisuals?: boolean }): boolean {
		const dt = Math.min(100, Math.max(0, dtMs));
		const vdt = opts?.slowVisuals ? dt * 0.25 : dt;
		this.clock += vdt;
		const vsec = vdt / 1000;
		const sec = dt / 1000;
		let stateChanged = false;

		this.boss.hitFlash = Math.max(0, this.boss.hitFlash - vsec * 3.5);
		this.heroAttackAnim = Math.max(0, this.heroAttackAnim - vsec * 4);
		this.heroSlashAnim = Math.max(0, this.heroSlashAnim - vsec * 5.2);

		// Ambient campfire embers.
		if (Math.random() < vsec * (this.hasUpgrade('campfire') ? 5 : 2.5)) {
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

		// Optional inline sprint ticking (used by direct engine tests; store drives via wall clock).
		if (opts?.advanceSprint !== false && this.sprint.active && !this.sprint.paused) {
			this.sprintTickAccum += dt;
			const wholeSec = Math.floor(this.sprintTickAccum / 1000);
			if (wholeSec > 0) {
				this.sprintTickAccum -= wholeSec * 1000;
				const out = this.advanceSprintSeconds(wholeSec);
				if (out.changed) stateChanged = true;
			}
		}

		// Anvil hammer oscillation always runs at crisp real-time speed while active.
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
			f.life += vdt;
			f.y += f.vy * vsec;
			if (f.life >= f.maxLife) this.floats.splice(i, 1);
		}
		for (let i = this.particles.length - 1; i >= 0; i--) {
			const p = this.particles[i];
			p.life += vdt;
			p.x += p.vx * vsec;
			p.y += p.vy * vsec;
			p.vy += 26 * vsec;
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
		...(typeof s.bossHp === 'number' ? { bossHp: s.bossHp } : {}),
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
					.map((r) => ({
						id: r.id,
						templateId: typeof r.templateId === 'string' ? r.templateId : r.id,
						name: r.name,
						perk: typeof r.perk === 'string' ? r.perk : '',
						rarity: VALID_RARITIES.has(r.rarity) ? r.rarity : 'common',
						forgedAt: typeof r.forgedAt === 'number' ? r.forgedAt : Date.now()
					}))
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
						rewarded: q.rewarded !== undefined ? Boolean(q.rewarded) : Boolean(q.done),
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
			...(typeof raw.bossHp === 'number' && Number.isFinite(raw.bossHp) && raw.bossHp > 0
				? { bossHp: Math.floor(raw.bossHp) }
				: {}),
			upgrades,
			relics,
			customQuests
		};
	} catch {
		return base;
	}
}
