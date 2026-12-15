export type CampUpgradeId = 'campfire' | 'cat' | 'bonsai' | 'espresso' | 'bookshelf' | 'telescope';

export type RelicRarity = 'common' | 'rare' | 'epic' | 'legendary';

export type BossKind = 'slime' | 'bat' | 'golem' | 'wraith' | 'hydra';

export interface ForgedRelic {
	id: string;
	templateId: string;
	name: string;
	perk: string;
	rarity: RelicRarity;
	forgedAt: number;
}

export interface CustomQuest {
	id: string;
	text: string;
	done: boolean;
	createdAt: number;
}

export interface NoteQuest {
	/** Stable key `<noteId>:<lineIndex>` */
	key: string;
	noteId: string;
	noteTitle: string;
	lineIndex: number;
	text: string;
	done: boolean;
}

export interface BossState {
	kind: BossKind;
	name: string;
	title: string;
	hp: number;
	maxHp: number;
	level: number;
	hitFlash: number;
}

export interface ForgeSave {
	xp: number;
	sparks: number;
	ore: number;
	streakDays: number;
	lastActiveDay: string | null;
	sprintsCompleted: number;
	bossesDefeated: number;
	tasksCompleted: number;
	upgrades: CampUpgradeId[];
	relics: ForgedRelic[];
	customQuests: CustomQuest[];
}

export interface SprintState {
	active: boolean;
	paused: boolean;
	totalSec: number;
	remainingSec: number;
	label: string;
	combo: number;
	damageDealt: number;
}

export interface FloatingNumber {
	id: number;
	x: number;
	y: number;
	vy: number;
	text: string;
	color: string;
	life: number;
	maxLife: number;
}

export interface ForgeParticle {
	x: number;
	y: number;
	vx: number;
	vy: number;
	color: string;
	size: number;
	life: number;
	maxLife: number;
}

export interface AnvilRound {
	active: boolean;
	strikesLeft: number;
	maxStrikes: number;
	/** Cursor position in 0..1 */
	cursor: number;
	dir: 1 | -1;
	speed: number;
	/** Sweet-spot bounds in 0..1 */
	zoneStart: number;
	zoneEnd: number;
	/** Accumulated heat score 0..300 */
	score: number;
	strikeResults: ('perfect' | 'good' | 'miss')[];
	lastResult: ForgedRelic | null;
}
