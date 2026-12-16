export type OfficeTheme = 'loft' | 'studio' | 'cyber' | 'bunker';

export type SkyMode = 'auto' | 'day' | 'night';

export type AgentArchetype =
	| 'security'
	| 'coder'
	| 'researcher'
	| 'data'
	| 'designer'
	| 'writer'
	| 'ops'
	| 'lead'
	| 'science'
	| 'support';

export type OutfitStyle = 'hoodie' | 'blazer' | 'vest' | 'coat' | 'cardigan' | 'tee';

export type HeadwearStyle =
	'hood' | 'visor' | 'headset' | 'cap' | 'beanie' | 'beret' | 'crown' | 'spiky' | 'bob' | 'bun';

export type DeskStyle = 'stealth' | 'tech' | 'wood' | 'studio' | 'industrial' | 'lab';

export type MonitorSetup = 'triple' | 'dual' | 'ultrawide' | 'single';

export type ScreenStyle =
	'matrix' | 'code' | 'radar' | 'charts' | 'canvas' | 'docs' | 'telemetry' | 'globe';

export type DeskProp =
	| 'shield'
	| 'radar'
	| 'skull'
	| 'terminal'
	| 'duck'
	| 'books'
	| 'palette'
	| 'camera'
	| 'notepad'
	| 'rack'
	| 'ticker'
	| 'flask'
	| 'trophy'
	| 'lamp'
	| 'plant'
	| 'lock';

export type AuraStyle = 'none' | 'matrix' | 'cyber' | 'crimson' | 'warm' | 'violet' | 'emerald';

export type BlueprintSource = 'auto' | 'instructions' | 'file' | 'override';

/**
 * Full resolved visual identity and workstation setup for a Pixel HQ agent.
 * Can be auto-inferred from the agent's job/instructions/tools or declared in code
 * (inline `pixel-hq` block in `AGENT.md`, `PixelHQ/agents/<id>.md`, or UI overrides).
 */
export interface AgentBlueprint {
	archetype: AgentArchetype;
	/** Short station badge, e.g. `"CYBER SEC"`, `"RED TEAM"`, `"DEV"`, `"QUANT"`. */
	badge: string;
	outfit: OutfitStyle;
	outfitColor: string;
	headwear: HeadwearStyle;
	visor: boolean;
	glasses: boolean;
	skin: string;
	/** Primary glow/LED/emblem color for this agent's workstation. */
	accent: string;
	desk: DeskStyle;
	monitors: MonitorSetup;
	screen: ScreenStyle;
	/** Up to 3 distinct props displayed on the agent's workstation. */
	props: DeskProp[];
	aura: AuraStyle;
	/** Optional idle motto/status shown on hover or in inspector. */
	idleText?: string;
	/**
	 * Optional custom 8x8 pixel-art emblem (8 strings of 8 chars:
	 * `.` transparent, `#` accent, `1` white, `2` dark, `3` red, `4` cyan, `5` amber, `6` green).
	 * Allows users or agents themselves to draw custom holographic icons in code.
	 */
	emblem?: string[];
}

export type AgentBlueprintPatch = Partial<AgentBlueprint>;

export type AgentMood =
	'idle' | 'coffee' | 'thinking' | 'typing' | 'tool' | 'waiting' | 'error' | 'celebrate';

export type ToolCategory = 'code' | 'notes' | 'web' | 'app' | 'security' | 'general';

export interface CompanyConfig {
	name: string;
	tagline: string;
	theme: OfficeTheme;
	skyMode: SkyMode;
	shipped: number;
	/** Per-agent blueprint overrides keyed by agent id (also supports legacy override fields). */
	overrides: Record<string, AgentBlueprintPatch>;
}

export interface DeskSlot {
	index: number;
	x: number;
	y: number;
	seatX: number;
	seatY: number;
}

export interface Waypoint {
	x: number;
	y: number;
}

export interface PixelAgent {
	id: string;
	name: string;
	source: 'cloud' | 'local';
	/** Original description/job from host agent roster. */
	roleText?: string;
	/** Original instructions snippet from host agent roster. */
	instructions?: string;
	model?: string;
	company?: string;
	access?: 'read' | 'write';
	tools?: string[];
	apps?: string[];
	/** Resolved visual look & workstation configuration. */
	blueprint: AgentBlueprint;
	blueprintSource: BlueprintSource;
	/** Desk slot index (0..15), or -1 if standing in the lounge when all desks are full. */
	deskIndex: number;
	x: number;
	y: number;
	targetX: number;
	targetY: number;
	waypoints: Waypoint[];
	facing: 'down' | 'up' | 'left' | 'right';
	seated: boolean;
	hasMug: boolean;
	mood: AgentMood;
	toolKind: ToolCategory;
	toolName?: string;
	taskText?: string;
	bubbleText?: string;
	lastLog?: string;
	moodUntil: number;
	idleTimer: number;
	walkPhase: number;
	runsDone: number;
	toolsUsed: number;
	activeRuns: string[];
}

export interface Courier {
	id: string;
	fromX: number;
	fromY: number;
	toX: number;
	toY: number;
	progress: number;
	color: string;
	label: string;
}

export interface Particle {
	x: number;
	y: number;
	vx: number;
	vy: number;
	life: number;
	maxLife: number;
	color: string;
	size: number;
	kind: 'confetti' | 'spark' | 'steam' | 'smoke' | 'star' | 'heart' | 'matrix';
}

export interface ActivityEntry {
	id: string;
	at: number;
	agentId: string;
	agentName: string;
	summary: string;
	tone: 'neutral' | 'work' | 'warn' | 'ok' | 'err';
	simulated?: boolean;
}
