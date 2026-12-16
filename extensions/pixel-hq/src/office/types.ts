export type OfficeTheme = 'loft' | 'studio' | 'cyber' | 'bunker';

export type SkyMode = 'auto' | 'day' | 'night';

export type AgentRole = 'lead' | 'coder' | 'researcher' | 'writer' | 'ops' | 'designer';

export type AgentMood =
	'idle' | 'coffee' | 'thinking' | 'typing' | 'tool' | 'waiting' | 'error' | 'celebrate';

export type ToolCategory = 'code' | 'notes' | 'web' | 'app' | 'general';

export type HairStyle = 0 | 1 | 2 | 3 | 4 | 5;

export interface CustomEmployee {
	id: string;
	name: string;
	role: AgentRole;
	hair: HairStyle;
	shirt: string;
	skin: string;
	glasses: boolean;
}

export interface CompanyConfig {
	name: string;
	tagline: string;
	theme: OfficeTheme;
	skyMode: SkyMode;
	shipped: number;
	customEmployees: CustomEmployee[];
	/** Per-agent appearance overrides keyed by agent id (for real synced agents too). */
	overrides: Record<
		string,
		Partial<Pick<CustomEmployee, 'role' | 'hair' | 'shirt' | 'skin' | 'glasses'>>
	>;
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
	role: AgentRole;
	source: 'cloud' | 'local' | 'custom';
	model?: string;
	/** Desk slot index (0..7), or -1 if standing in the lounge when all desks are full. */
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
	moodUntil: number;
	idleTimer: number;
	walkPhase: number;
	runsDone: number;
	toolsUsed: number;
	activeRuns: string[];
	hair: HairStyle;
	shirt: string;
	skin: string;
	glasses: boolean;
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
	kind: 'confetti' | 'spark' | 'steam' | 'smoke' | 'star' | 'heart';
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
