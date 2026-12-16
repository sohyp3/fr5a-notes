import type { ExtAgentEvent, ExtAgentInfo } from '../../../../src/shared/extApi';
import type {
	ActivityEntry,
	AgentRole,
	CompanyConfig,
	Courier,
	CustomEmployee,
	DeskSlot,
	HairStyle,
	OfficeTheme,
	Particle,
	PixelAgent,
	SkyMode,
	ToolCategory
} from './types';

export const SCENE_W = 320;
export const SCENE_H = 200;
export const MARKER = '<!-- fr5a-pixel-hq: 1 -->';

export const COFFEE_SPOT = { x: 42, y: 122 };
export const COOLER_SPOT = { x: 52, y: 84 };
export const BELL_SPOT = { x: 44, y: 168 };
export const CAT_SPOT = { x: 252, y: 158 };
export const WHITEBOARD_RECT = { x: 232, y: 10, w: 44, h: 32 };

const AISLE_X = 68;
const LOUNGE_SPOTS = [
	{ x: 64, y: 146 },
	{ x: 64, y: 102 },
	{ x: 274, y: 150 },
	{ x: 274, y: 112 }
] as const;

export const DESKS: readonly DeskSlot[] = [
	{ index: 0, x: 90, y: 76, seatX: 102, seatY: 94 },
	{ index: 1, x: 152, y: 76, seatX: 164, seatY: 94 },
	{ index: 2, x: 214, y: 76, seatX: 226, seatY: 94 },
	{ index: 3, x: 90, y: 134, seatX: 102, seatY: 152 },
	{ index: 4, x: 152, y: 134, seatX: 164, seatY: 152 },
	{ index: 5, x: 214, y: 134, seatX: 226, seatY: 152 },
	{ index: 6, x: 120, y: 170, seatX: 132, seatY: 184 },
	{ index: 7, x: 188, y: 170, seatX: 200, seatY: 184 }
];

export const MAX_DESKS = DESKS.length;

export const SHIRT_PALETTE = [
	'#4e79e8',
	'#e56b55',
	'#38a87c',
	'#b86ee6',
	'#e09f2d',
	'#2ea3b8',
	'#de5d91',
	'#5f6ee0'
] as const;

export const SKIN_PALETTE = ['#ffd5b8', '#f2bd94', '#d89b6e', '#b6784d', '#8c5535'] as const;

const CONFETTI_COLORS = ['#ff6b6b', '#ffd93d', '#6bcb77', '#4d96ff', '#c77dff', '#ff9f1c'];
const VALID_ROLES = new Set<AgentRole>([
	'lead',
	'coder',
	'researcher',
	'writer',
	'ops',
	'designer'
]);
const VALID_THEMES = new Set<OfficeTheme>(['loft', 'studio', 'cyber', 'bunker']);
const VALID_SKY_MODES = new Set<SkyMode>(['auto', 'day', 'night']);

const DEFAULT_CUSTOM: CustomEmployee[] = [
	{
		id: 'custom-lead',
		name: 'Chief',
		role: 'lead',
		hair: 0,
		shirt: '#4e79e8',
		skin: '#f2bd94',
		glasses: true
	},
	{
		id: 'custom-coder',
		name: 'Pixel Dev',
		role: 'coder',
		hair: 5,
		shirt: '#38a87c',
		skin: '#ffd5b8',
		glasses: false
	},
	{
		id: 'custom-scout',
		name: 'Scout',
		role: 'researcher',
		hair: 2,
		shirt: '#b86ee6',
		skin: '#d89b6e',
		glasses: true
	}
];

export function defaultConfig(): CompanyConfig {
	return {
		name: 'FR5A STUDIO',
		tagline: 'Tiny agents shipping big things',
		theme: 'loft',
		skyMode: 'auto',
		shipped: 0,
		customEmployees: DEFAULT_CUSTOM.map((e) => ({ ...e })),
		overrides: {}
	};
}

function hashStr(text: string): number {
	let h = 2166136261;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 16777619) >>> 0;
	}
	return h;
}

export function inferRole(name: string, roleHint?: string): AgentRole {
	const raw = `${name} ${roleHint ?? ''}`.toLowerCase();
	if (/\b(main|chief|boss|lead|manager|orchestr|pm)\b/.test(raw)) return 'lead';
	if (/\b(code|dev|eng|hack|build|debug|script|git|tech)\b/.test(raw)) return 'coder';
	if (/\b(research|scout|search|analy|data|web|fact)\b/.test(raw)) return 'researcher';
	if (/\b(writ|edit|doc|blog|note|copy|journal)\b/.test(raw)) return 'writer';
	if (/\b(design|pixel|art|ui|ux|brand)\b/.test(raw)) return 'designer';
	if (/\b(ops|mail|cal|admin|finance|money|inbox)\b/.test(raw)) return 'ops';
	const roles: AgentRole[] = ['coder', 'researcher', 'writer', 'ops', 'designer'];
	return roles[hashStr(name) % roles.length];
}

export function classifyTool(tool?: string): ToolCategory {
	const t = (tool ?? '').toLowerCase();
	if (!t) return 'general';
	if (/note|vault|read_file|write_file|edit_file|list_notes|search_notes|map/.test(t))
		return 'notes';
	if (/web|search|fetch|url|http|browse|exa|tavily|brave|ddg/.test(t)) return 'web';
	if (/code|bash|shell|exec|run|task|python|git|build|test|terminal/.test(t)) return 'code';
	if (/mcp|slack|mail|cal|linear|github|jira|notion|app/.test(t)) return 'app';
	if (/read|write|edit|file|md|doc/.test(t)) return 'notes';
	return 'general';
}

function appearanceFor(id: string, role: AgentRole) {
	const h = hashStr(id);
	const hair = (role === 'coder' ? 5 : h % 6) as HairStyle;
	const shirt = SHIRT_PALETTE[h % SHIRT_PALETTE.length];
	const skin = SKIN_PALETTE[(h >>> 4) % SKIN_PALETTE.length];
	const glasses = role === 'lead' || role === 'researcher' ? true : (h & 8) !== 0;
	return { hair, shirt, skin, glasses };
}

let actSeq = 0;

/**
 * Pure simulation engine for Pixel HQ. Drives pixel agents, desks, aisle routing,
 * couriers, particles, office cat, coffee breaks, and live reactions to `ExtAgentEvent`.
 */
export class OfficeEngine {
	config: CompanyConfig;
	agents: PixelAgent[] = [];
	couriers: Courier[] = [];
	particles: Particle[] = [];
	activity: ActivityEntry[] = [];
	clock = 0;
	serverPulse = 0;
	bellPulse = 0;
	catPurrUntil = 0;
	stickyNotes: { x: number; y: number; color: string }[] = [];

	private runOwners = new Map<string, string>();
	private childRuns = new Map<string, string>();
	private settledChildRuns = new Set<string>();
	private liveRoster: ExtAgentInfo[] = [];

	constructor(config?: CompanyConfig) {
		this.config = config ? cloneConfig(config) : defaultConfig();
		this.rebuildAgents();
		this.seedStickyNotes();
	}

	private seedStickyNotes(): void {
		const count = Math.min(12, Math.max(3, this.config.shipped + 3));
		const palette = ['#ffe066', '#ff8fa3', '#8ce99a', '#74c0fc', '#e599f7'];
		this.stickyNotes = [];
		for (let i = 0; i < count; i++) {
			this.stickyNotes.push({
				x: 237 + (i % 4) * 9,
				y: 28 + Math.floor(i / 4) * 8,
				color: palette[i % palette.length]
			});
		}
	}

	private homeSpot(deskIndex: number, id: string): { x: number; y: number; hasDesk: boolean } {
		if (deskIndex >= 0 && deskIndex < DESKS.length) {
			const d = DESKS[deskIndex];
			return { x: d.seatX, y: d.seatY, hasDesk: true };
		}
		const spot = LOUNGE_SPOTS[hashStr(id) % LOUNGE_SPOTS.length];
		return { x: spot.x, y: spot.y, hasDesk: false };
	}

	/** Apply updated company config (name, theme, skyMode, custom crew, appearance overrides). */
	setConfig(next: CompanyConfig): void {
		this.config = cloneConfig(next);
		this.rebuildAgents();
		this.seedStickyNotes();
	}

	/** Sync live agents reported by `host.agents`. */
	syncRoster(roster: readonly ExtAgentInfo[]): void {
		this.liveRoster = roster.map((a) => ({ ...a }));
		this.rebuildAgents();
	}

	private rebuildAgents(): void {
		const prev = new Map(this.agents.map((a) => [a.id, a]));
		const next: PixelAgent[] = [];
		const usedDesks = new Set<number>();

		const takeDesk = (preferred?: number): number => {
			if (
				preferred !== undefined &&
				preferred >= 0 &&
				preferred < DESKS.length &&
				!usedDesks.has(preferred)
			) {
				usedDesks.add(preferred);
				return preferred;
			}
			for (let i = 0; i < DESKS.length; i++) {
				if (!usedDesks.has(i)) {
					usedDesks.add(i);
					return i;
				}
			}
			return -1;
		};

		const pushAgent = (
			id: string,
			name: string,
			source: 'cloud' | 'local' | 'custom',
			baseRole: AgentRole,
			baseLook: { hair: HairStyle; shirt: string; skin: string; glasses: boolean },
			model?: string
		) => {
			if (next.length >= MAX_DESKS) return;
			const old = prev.get(id);
			const ov = this.config.overrides[id];
			const deskIndex = takeDesk(old?.deskIndex);
			const home = this.homeSpot(deskIndex, id);
			const role = ov?.role ?? baseRole;
			const hair = ov?.hair ?? baseLook.hair;
			const shirt = ov?.shirt ?? baseLook.shirt;
			const skin = ov?.skin ?? baseLook.skin;
			const glasses = ov?.glasses ?? baseLook.glasses;

			if (old) {
				old.name = name;
				old.role = role;
				old.source = source;
				old.model = model;
				old.deskIndex = deskIndex;
				old.hair = hair;
				old.shirt = shirt;
				old.skin = skin;
				old.glasses = glasses;
				if (old.seated) {
					old.x = home.x;
					old.y = home.y;
					old.targetX = home.x;
					old.targetY = home.y;
					old.waypoints = [];
				}
				next.push(old);
				return;
			}
			next.push({
				id,
				name,
				role,
				source,
				model,
				deskIndex,
				x: home.x,
				y: home.y,
				targetX: home.x,
				targetY: home.y,
				waypoints: [],
				facing: home.hasDesk ? 'up' : 'down',
				seated: home.hasDesk,
				hasMug: false,
				mood: 'idle',
				toolKind: 'general',
				moodUntil: 0,
				idleTimer: 4000 + (hashStr(id) % 8000),
				walkPhase: 0,
				runsDone: 0,
				toolsUsed: 0,
				activeRuns: [],
				hair,
				shirt,
				skin,
				glasses
			});
		};

		// 1. Real host agents (cloud + local) take priority desks.
		for (const info of this.liveRoster) {
			const role = inferRole(info.name || info.id, info.role);
			pushAgent(
				info.id,
				info.name || info.id,
				info.source,
				role,
				appearanceFor(info.id, role),
				info.model
			);
		}

		// 2. Custom company employees fill remaining desks.
		for (const emp of this.config.customEmployees) {
			if (next.some((a) => a.id === emp.id)) continue;
			pushAgent(emp.id, emp.name, 'custom', emp.role, {
				hair: emp.hair,
				shirt: emp.shirt,
				skin: emp.skin,
				glasses: emp.glasses
			});
		}

		// 3. Keep any dynamically spawned agents that currently have active runs.
		for (const old of prev.values()) {
			if (old.activeRuns.length > 0 && !next.some((a) => a.id === old.id)) {
				const deskIndex = takeDesk(old.deskIndex);
				old.deskIndex = deskIndex;
				next.push(old);
			}
		}

		this.agents = next;
	}

	private ensureAgent(agentId: string, agentName?: string): PixelAgent {
		const existing = this.agents.find((a) => a.id === agentId);
		if (existing) {
			if (
				agentName &&
				agentName !== 'Helper' &&
				(existing.name === existing.id || existing.name === 'Helper')
			) {
				existing.name = agentName;
			}
			return existing;
		}
		const role = inferRole(agentName || agentId);
		const ov = this.config.overrides[agentId];
		const baseLook = appearanceFor(agentId, role);
		const used = new Set(this.agents.map((a) => a.deskIndex).filter((d) => d >= 0));
		let deskIndex = -1;
		for (let i = 0; i < DESKS.length; i++) {
			if (!used.has(i)) {
				deskIndex = i;
				break;
			}
		}
		const home = this.homeSpot(deskIndex, agentId);
		const agent: PixelAgent = {
			id: agentId,
			name: agentName || agentId,
			role: ov?.role ?? role,
			source: agentId.startsWith('local:') ? 'local' : 'cloud',
			deskIndex,
			x: home.x,
			y: home.y,
			targetX: home.x,
			targetY: home.y,
			waypoints: [],
			facing: home.hasDesk ? 'up' : 'down',
			seated: home.hasDesk,
			hasMug: false,
			mood: 'idle',
			toolKind: 'general',
			moodUntil: 0,
			idleTimer: 5000,
			walkPhase: 0,
			runsDone: 0,
			toolsUsed: 0,
			activeRuns: [],
			hair: ov?.hair ?? baseLook.hair,
			shirt: ov?.shirt ?? baseLook.shirt,
			skin: ov?.skin ?? baseLook.skin,
			glasses: ov?.glasses ?? baseLook.glasses
		};
		this.agents.push(agent);
		return agent;
	}

	/** Route an agent smoothly using the office aisle so they walk around desks instead of through them. */
	private routeTo(agent: PixelAgent, tx: number, ty: number): void {
		const path: { x: number; y: number }[] = [];
		const fromDeskArea = agent.x > AISLE_X + 6;
		const toDeskArea = tx > AISLE_X + 6;
		if (fromDeskArea && !toDeskArea) {
			path.push({ x: AISLE_X, y: agent.y });
			if (Math.abs(ty - agent.y) > 8) path.push({ x: AISLE_X, y: ty });
		} else if (!fromDeskArea && toDeskArea) {
			if (Math.abs(ty - agent.y) > 8) path.push({ x: AISLE_X, y: ty });
		}
		path.push({ x: tx, y: ty });
		agent.waypoints = path;
		agent.targetX = path[0].x;
		agent.targetY = path[0].y;
	}

	private sendToDesk(agent: PixelAgent): void {
		const home = this.homeSpot(agent.deskIndex, agent.id);
		this.routeTo(agent, home.x, home.y);
		agent.hasMug = false;
	}

	private logActivity(
		agent: PixelAgent,
		summary: string,
		tone: ActivityEntry['tone'],
		at: number,
		simulated = false
	): void {
		this.activity.unshift({
			id: `a-${++actSeq}`,
			at,
			agentId: agent.id,
			agentName: agent.name,
			summary,
			tone,
			...(simulated ? { simulated: true } : {})
		});
		if (this.activity.length > 50) this.activity.length = 50;
	}

	private burstParticles(
		x: number,
		y: number,
		kind: Particle['kind'],
		count: number,
		colorOverride?: string
	): void {
		for (let i = 0; i < count; i++) {
			const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
			const speed = kind === 'confetti' ? 22 + Math.random() * 28 : 10 + Math.random() * 14;
			const rises = kind === 'steam' || kind === 'smoke' || kind === 'heart';
			this.particles.push({
				x,
				y,
				vx: rises ? (Math.random() - 0.5) * 8 : Math.cos(angle) * speed,
				vy: rises
					? -10 - Math.random() * 10
					: -Math.abs(Math.sin(angle) * speed) - (kind === 'confetti' ? 14 : 6),
				life: 0,
				maxLife:
					kind === 'confetti'
						? 1200 + Math.random() * 500
						: kind === 'heart'
							? 1000
							: 750 + Math.random() * 350,
				color:
					colorOverride ??
					(kind === 'confetti'
						? CONFETTI_COLORS[i % CONFETTI_COLORS.length]
						: kind === 'heart'
							? '#ff6b9d'
							: kind === 'smoke'
								? '#ff6b6b'
								: kind === 'steam'
									? '#ffffff'
									: '#ffd93d'),
				size: kind === 'confetti' || kind === 'heart' ? 3 : 2,
				kind
			});
		}
		if (this.particles.length > 140) {
			this.particles.splice(0, this.particles.length - 140);
		}
	}

	private rememberSettledChild(runId: string): void {
		this.settledChildRuns.add(runId);
		if (this.settledChildRuns.size > 64) {
			const first = this.settledChildRuns.values().next().value;
			if (first !== undefined) this.settledChildRuns.delete(first);
		}
	}

	/** React to one live `ExtAgentEvent` from host or simulator. */
	handleEvent(ev: ExtAgentEvent, opts?: { simulated?: boolean }): void {
		const now = this.clock;
		const at = ev.at || Date.now();
		const simulated = Boolean(opts?.simulated);
		const agent = this.ensureAgent(ev.agentId, ev.agentName);
		this.runOwners.set(ev.runId, agent.id);
		if (ev.parentRunId) this.childRuns.set(ev.runId, agent.id);

		switch (ev.kind) {
			case 'run.started': {
				const alreadyActive = agent.activeRuns.includes(ev.runId);
				if (!alreadyActive) agent.activeRuns.push(ev.runId);
				this.sendToDesk(agent);
				agent.mood = 'thinking';
				if (ev.text) {
					agent.taskText = ev.text;
					agent.bubbleText = ev.text.slice(0, 26);
				} else if (!alreadyActive || !agent.taskText) {
					agent.taskText = 'Working on a request';
					agent.bubbleText = 'On it!';
				}
				agent.moodUntil = 0;
				// Avoid logging a duplicate generic line when spawn.started already logged this child run.
				if (!alreadyActive || ev.text) {
					this.logActivity(
						agent,
						ev.text ? `Started: ${ev.text.slice(0, 64)}` : 'Started a new run',
						'work',
						at,
						simulated
					);
				}
				break;
			}
			case 'text.delta': {
				if (!agent.activeRuns.includes(ev.runId)) agent.activeRuns.push(ev.runId);
				this.sendToDesk(agent);
				agent.mood = 'typing';
				agent.moodUntil = now + 2200;
				if (Math.random() < 0.35) {
					this.burstParticles(agent.x, agent.y - 18, 'spark', 2, '#74c0fc');
				}
				break;
			}
			case 'tool.started': {
				if (!agent.activeRuns.includes(ev.runId)) agent.activeRuns.push(ev.runId);
				this.sendToDesk(agent);
				agent.mood = 'tool';
				agent.toolKind = classifyTool(ev.tool);
				agent.toolName = ev.tool || 'tool';
				agent.bubbleText = ev.tool ? ev.tool.replace(/_/g, ' ').slice(0, 22) : 'Running tool';
				agent.moodUntil = 0;
				this.serverPulse = 1;
				this.burstParticles(agent.x, agent.y - 18, 'spark', 4, '#6bcb77');
				this.logActivity(agent, `Using ${ev.tool ?? 'tool'}`, 'work', at, simulated);
				break;
			}
			case 'tool.finished': {
				agent.toolsUsed++;
				agent.toolName = undefined;
				if (agent.mood === 'tool') {
					agent.mood = 'thinking';
					agent.bubbleText = 'Got it';
				}
				this.burstParticles(agent.x, agent.y - 16, 'star', 2, '#ffd93d');
				break;
			}
			case 'tool.error': {
				agent.mood = 'error';
				agent.bubbleText = ev.text ? ev.text.slice(0, 22) : 'Tool error!';
				agent.moodUntil = now + 2600;
				this.burstParticles(agent.x, agent.y - 18, 'smoke', 5, '#ff6b6b');
				this.logActivity(
					agent,
					`Error in ${ev.tool ?? 'tool'}${ev.text ? `: ${ev.text.slice(0, 50)}` : ''}`,
					'err',
					at,
					simulated
				);
				break;
			}
			case 'spawn.started': {
				const childId = ev.childAgentId || `sub-${(ev.childRunId ?? '1').slice(-4)}`;
				const child = this.ensureAgent(childId, ev.childAgentId || 'Helper');
				if (ev.childRunId) {
					this.runOwners.set(ev.childRunId, child.id);
					this.childRuns.set(ev.childRunId, child.id);
					if (!child.activeRuns.includes(ev.childRunId)) child.activeRuns.push(ev.childRunId);
				}
				this.sendToDesk(child);
				child.mood = 'thinking';
				child.taskText = ev.text || 'Helping teammate';
				child.bubbleText = ev.text ? ev.text.slice(0, 26) : 'On it!';
				child.moodUntil = 0;
				const childHome = this.homeSpot(child.deskIndex, child.id);
				this.couriers.push({
					id: `c-${++actSeq}`,
					fromX: agent.x,
					fromY: agent.y - 10,
					toX: childHome.x,
					toY: childHome.y - 10,
					progress: 0,
					color: '#ffd93d',
					label: ev.text?.slice(0, 14) || 'task'
				});
				this.logActivity(
					agent,
					`Handed task to ${child.name}${ev.text ? `: ${ev.text.slice(0, 48)}` : ''}`,
					'work',
					at,
					simulated
				);
				break;
			}
			case 'spawn.finished': {
				const childOwnerId =
					ev.childAgentId ||
					(ev.childRunId
						? (this.childRuns.get(ev.childRunId) ?? this.runOwners.get(ev.childRunId))
						: undefined);
				const child = childOwnerId ? this.agents.find((a) => a.id === childOwnerId) : undefined;
				const alreadyCounted = Boolean(ev.childRunId && this.settledChildRuns.has(ev.childRunId));
				if (ev.childRunId) {
					this.childRuns.delete(ev.childRunId);
					this.runOwners.delete(ev.childRunId);
					this.settledChildRuns.delete(ev.childRunId);
				}
				if (child) {
					if (ev.childRunId) child.activeRuns = child.activeRuns.filter((r) => r !== ev.childRunId);
					const ok = ev.status !== 'failed' && ev.status !== 'cancelled';
					child.mood = ok ? 'celebrate' : 'error';
					child.bubbleText = ok ? 'Done!' : 'Stopped';
					child.moodUntil = now + 2600;
					if (ok && !alreadyCounted) {
						child.runsDone++;
						this.burstParticles(child.x, child.y - 18, 'confetti', 8);
					}
					this.couriers.push({
						id: `c-${++actSeq}`,
						fromX: child.x,
						fromY: child.y - 10,
						toX: agent.x,
						toY: agent.y - 10,
						progress: 0,
						color: ok ? '#6bcb77' : '#ff6b6b',
						label: ok ? 'done' : 'err'
					});
					this.logActivity(
						child,
						ok ? `Finished subtask for ${agent.name}` : `Subtask ${ev.status ?? 'stopped'}`,
						ok ? 'ok' : 'err',
						at,
						simulated
					);
				}
				break;
			}
			case 'approval.requested': {
				agent.mood = 'waiting';
				agent.bubbleText = ev.tool ? `Approve ${ev.tool.slice(0, 14)}?` : 'Needs approval!';
				agent.moodUntil = 0;
				this.bellPulse = 1;
				this.burstParticles(BELL_SPOT.x, BELL_SPOT.y - 8, 'star', 5, '#ffd93d');
				this.logActivity(
					agent,
					`Waiting for approval${ev.tool ? ` (${ev.tool})` : ''}`,
					'warn',
					at,
					simulated
				);
				break;
			}
			case 'question.asked': {
				agent.mood = 'waiting';
				agent.bubbleText = ev.text ? `? ${ev.text.slice(0, 22)}` : 'Quick question?';
				agent.moodUntil = 0;
				this.bellPulse = 1;
				this.logActivity(
					agent,
					`Asked: ${ev.text ? ev.text.slice(0, 60) : 'Waiting for answer'}`,
					'warn',
					at,
					simulated
				);
				break;
			}
			case 'approval.decided':
			case 'question.answered': {
				if (agent.mood === 'waiting') {
					agent.mood = 'thinking';
					agent.bubbleText = 'Thanks!';
					agent.moodUntil = now + 1400;
				}
				this.logActivity(
					agent,
					ev.kind === 'approval.decided' ? 'Approval handled — resuming' : 'Question answered',
					'ok',
					at,
					simulated
				);
				break;
			}
			case 'task.log': {
				this.serverPulse = Math.max(this.serverPulse, 0.7);
				this.burstParticles(agent.x, agent.y - 18, 'spark', 2, '#6bcb77');
				break;
			}
			case 'task.output': {
				this.burstParticles(agent.x, agent.y - 18, 'star', 6, '#ffd93d');
				this.logActivity(
					agent,
					`Created output${ev.text ? `: ${ev.text.slice(0, 48)}` : ''}`,
					'ok',
					at,
					simulated
				);
				break;
			}
			case 'run.finished': {
				agent.activeRuns = agent.activeRuns.filter((r) => r !== ev.runId);
				this.runOwners.delete(ev.runId);
				const isChild = Boolean(ev.parentRunId) || this.childRuns.has(ev.runId);
				const failed = ev.status === 'failed' || ev.status === 'budget';
				const cancelled = ev.status === 'cancelled';
				if (failed) {
					agent.mood = 'error';
					agent.bubbleText = ev.status === 'budget' ? 'Out of budget!' : 'Run failed';
					agent.moodUntil = now + 3200;
					this.burstParticles(agent.x, agent.y - 18, 'smoke', 7, '#ff6b6b');
					this.logActivity(agent, `Run ${ev.status}`, 'err', at, simulated);
				} else if (cancelled) {
					agent.mood = 'idle';
					agent.bubbleText = 'Paused';
					agent.moodUntil = now + 1500;
					this.logActivity(agent, 'Run stopped', 'neutral', at, simulated);
				} else {
					agent.runsDone++;
					if (isChild) {
						this.rememberSettledChild(ev.runId);
					} else if (!simulated) {
						this.config.shipped++;
						this.seedStickyNotes();
					}
					agent.mood = 'celebrate';
					agent.bubbleText = isChild ? 'Subtask done!' : 'Shipped!';
					agent.moodUntil = now + 3400;
					this.burstParticles(agent.x, agent.y - 20, 'confetti', isChild ? 8 : 14);
					if (!isChild) {
						this.logActivity(
							agent,
							ev.text ? `Shipped: ${ev.text.slice(0, 56)}` : 'Finished run!',
							'ok',
							at,
							simulated
						);
					}
				}
				break;
			}
		}
	}

	/** Advance animation physics, aisle walking, coffee breaks, couriers, and particles by `dtMs`. */
	tick(dtMs: number): void {
		const dt = Math.min(100, Math.max(0, dtMs));
		this.clock += dt;
		const sec = dt / 1000;

		this.serverPulse = Math.max(0, this.serverPulse - sec * 0.65);
		const anyWaiting = this.agents.some((a) => a.mood === 'waiting');
		if (anyWaiting) this.bellPulse = 0.65 + 0.35 * Math.sin(this.clock * 0.01);
		else this.bellPulse = Math.max(0, this.bellPulse - sec * 1.2);

		// Ambient coffee machine steam.
		if (Math.random() < sec * 2.2) {
			this.particles.push({
				x: 34 + (Math.random() - 0.5) * 4,
				y: 108,
				vx: (Math.random() - 0.5) * 3,
				vy: -9 - Math.random() * 5,
				life: 0,
				maxLife: 900,
				color: 'rgba(255,255,255,0.75)',
				size: 2,
				kind: 'steam'
			});
		}

		// Update agents.
		for (const a of this.agents) {
			let remain = (a.activeRuns.length > 0 ? 78 : 36) * sec;
			let moved = false;

			while (remain > 0) {
				const dx = a.targetX - a.x;
				const dy = a.targetY - a.y;
				const dist = Math.hypot(dx, dy);
				if (dist > 1.2) {
					const step = Math.min(dist, remain);
					a.x += (dx / dist) * step;
					a.y += (dy / dist) * step;
					remain -= step;
					moved = true;
					a.seated = false;
					if (Math.abs(dx) > Math.abs(dy)) a.facing = dx > 0 ? 'right' : 'left';
					else a.facing = dy > 0 ? 'down' : 'up';
					if (dist - step <= 1.2 && a.waypoints.length > 1) {
						a.waypoints.shift();
						a.targetX = a.waypoints[0].x;
						a.targetY = a.waypoints[0].y;
						continue;
					}
					break;
				}
				a.x = a.targetX;
				a.y = a.targetY;
				if (a.waypoints.length > 1) {
					a.waypoints.shift();
					a.targetX = a.waypoints[0].x;
					a.targetY = a.waypoints[0].y;
					continue;
				}
				a.waypoints = [];
				break;
			}

			if (moved) {
				a.walkPhase += sec * (a.activeRuns.length > 0 ? 12 : 7);
			} else {
				const home = this.homeSpot(a.deskIndex, a.id);
				const atDesk = home.hasDesk && Math.hypot(a.x - home.x, a.y - home.y) < 2;
				a.seated = atDesk;
				a.facing = atDesk ? 'up' : 'down';
				if (!atDesk && Math.hypot(a.x - COFFEE_SPOT.x, a.y - COFFEE_SPOT.y) < 12) {
					a.hasMug = true;
				}
			}

			// Timed mood expiry.
			if (a.moodUntil > 0 && this.clock >= a.moodUntil) {
				a.moodUntil = 0;
				if (a.activeRuns.length > 0) {
					a.mood = 'thinking';
					a.bubbleText = undefined;
				} else {
					a.mood = 'idle';
					a.bubbleText = undefined;
					const home = this.homeSpot(a.deskIndex, a.id);
					if (Math.hypot(a.x - home.x, a.y - home.y) > 2) this.sendToDesk(a);
				}
			}

			// Cozy idle autonomy: occasional coffee break or water-cooler stroll.
			if (a.mood === 'idle' && a.activeRuns.length === 0 && a.seated) {
				a.idleTimer -= dt;
				if (a.idleTimer <= 0) {
					a.idleTimer = 9000 + Math.random() * 12000;
					const othersAtCoffee = this.agents.filter((o) => o.mood === 'coffee').length;
					if (othersAtCoffee < 2 && Math.random() < 0.55) {
						a.mood = 'coffee';
						a.bubbleText = Math.random() < 0.6 ? 'Coffee break' : 'Stretching';
						a.moodUntil = this.clock + 5500;
						const spot = Math.random() < 0.6 ? COFFEE_SPOT : COOLER_SPOT;
						this.routeTo(
							a,
							spot.x + (Math.random() - 0.5) * 12,
							spot.y + (Math.random() - 0.5) * 8
						);
					}
				}
			}
		}

		// Update couriers.
		for (let i = this.couriers.length - 1; i >= 0; i--) {
			const c = this.couriers[i];
			c.progress += sec * 1.45;
			if (c.progress >= 1) {
				this.burstParticles(c.toX, c.toY, 'star', 4, c.color);
				this.couriers.splice(i, 1);
			}
		}

		// Update particles.
		for (let i = this.particles.length - 1; i >= 0; i--) {
			const p = this.particles[i];
			p.life += dt;
			if (p.life >= p.maxLife) {
				this.particles.splice(i, 1);
				continue;
			}
			p.x += p.vx * sec;
			p.y += p.vy * sec;
			if (p.kind === 'confetti') p.vy += 42 * sec;
		}
	}

	/** Summary counts for the header status pill. */
	summary(): { working: number; waiting: number; total: number } {
		let working = 0;
		let waiting = 0;
		for (const a of this.agents) {
			if (a.mood === 'waiting') waiting++;
			else if (a.mood === 'thinking' || a.mood === 'typing' || a.mood === 'tool') working++;
		}
		return { working, waiting, total: this.agents.length };
	}

	/** True when at least one desk slot is free for hiring a custom employee. */
	canHire(): boolean {
		return this.agents.length < MAX_DESKS;
	}

	/** Send an idle agent (or the specified idle agent) for a coffee break. */
	sendForCoffee(agentId?: string): PixelAgent | null {
		const target = agentId
			? this.agents.find((a) => a.id === agentId && a.activeRuns.length === 0)
			: this.agents.find((a) => a.mood === 'idle' && a.activeRuns.length === 0);
		if (!target) return null;
		target.mood = 'coffee';
		target.bubbleText = 'Coffee break';
		target.moodUntil = this.clock + 6000;
		this.routeTo(
			target,
			COFFEE_SPOT.x + (Math.random() - 0.5) * 10,
			COFFEE_SPOT.y + (Math.random() - 0.5) * 6
		);
		this.burstParticles(COFFEE_SPOT.x - 6, COFFEE_SPOT.y - 12, 'steam', 4);
		return target;
	}

	/** Give an agent a quick morale cheer without altering persisted stats. */
	cheerAgent(agentId: string): boolean {
		const a = this.agents.find((x) => x.id === agentId);
		if (!a) return false;
		if (a.activeRuns.length === 0) {
			a.mood = 'celebrate';
			a.bubbleText = 'Woohoo!';
			a.moodUntil = this.clock + 2400;
		}
		this.burstParticles(a.x, a.y - 20, 'confetti', 10);
		return true;
	}

	/** Ring the approval bell and return the first waiting agent id (if any). */
	ringBell(): string | null {
		this.bellPulse = 1;
		this.burstParticles(BELL_SPOT.x, BELL_SPOT.y - 10, 'star', 6, '#ffd93d');
		return this.agents.find((a) => a.mood === 'waiting')?.id ?? null;
	}

	/** Pet the office cat curled on the rug corner! */
	petCat(): void {
		this.catPurrUntil = this.clock + 2800;
		this.burstParticles(CAT_SPOT.x, CAT_SPOT.y - 10, 'heart', 4, '#ff6b9d');
	}

	/** Add a custom pixel employee to the company (returns null if all 8 desks are full). */
	addCustomEmployee(name: string, role: AgentRole): CustomEmployee | null {
		if (!this.canHire()) return null;
		const trimmed = name.trim() || 'Teammate';
		const id = `custom-${Date.now().toString(36)}-${Math.floor(Math.random() * 999)}`;
		const look = appearanceFor(id, role);
		const emp: CustomEmployee = { id, name: trimmed.slice(0, 28), role, ...look };
		this.config.customEmployees = [...this.config.customEmployees, emp];
		this.rebuildAgents();
		return emp;
	}

	/** Remove a custom employee (live host agents remain synced). */
	removeCustomEmployee(id: string): void {
		this.config.customEmployees = this.config.customEmployees.filter((e) => e.id !== id);
		delete this.config.overrides[id];
		this.rebuildAgents();
	}

	/** Customize appearance, role, or (for custom crew) name for any agent. */
	customizeAgent(
		id: string,
		patch: Partial<Pick<CustomEmployee, 'name' | 'role' | 'hair' | 'shirt' | 'skin' | 'glasses'>>
	): void {
		const custom = this.config.customEmployees.find((e) => e.id === id);
		if (custom) {
			const clean: typeof patch = { ...patch };
			if (typeof clean.name === 'string') {
				const trimmed = clean.name.trim().slice(0, 28);
				if (trimmed) clean.name = trimmed;
				else delete clean.name;
			}
			Object.assign(custom, clean);
		} else {
			const lookPatch = { ...patch };
			delete lookPatch.name;
			this.config.overrides[id] = { ...(this.config.overrides[id] ?? {}), ...lookPatch };
		}
		this.rebuildAgents();
	}

	/** Trigger an interactive demo sequence without inflating real persisted shipped stats. */
	scheduleDemo(
		kind: 'sprint' | 'spawn' | 'approval' | 'party',
		schedule: (fn: () => void, ms: number) => void
	): void {
		const crew = this.agents;
		if (!crew.length) return;
		const lead = crew[0];
		const second = crew[1] ?? lead;
		const third = crew[2] ?? second;
		const runId = `demo-${Date.now().toString(36)}`;
		const sim = { simulated: true } as const;

		if (kind === 'sprint') {
			this.handleEvent(
				{
					kind: 'run.started',
					runId,
					agentId: lead.id,
					agentName: lead.name,
					text: 'Ship Q4 roadmap update',
					at: Date.now()
				},
				sim
			);
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'tool.started',
							runId,
							agentId: lead.id,
							tool: 'read_note',
							at: Date.now()
						},
						sim
					),
				700
			);
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'tool.finished',
							runId,
							agentId: lead.id,
							tool: 'read_note',
							at: Date.now()
						},
						sim
					),
				1700
			);
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'text.delta',
							runId,
							agentId: lead.id,
							text: 'Drafting summary...',
							at: Date.now()
						},
						sim
					),
				2000
			);
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'run.finished',
							runId,
							agentId: lead.id,
							status: 'done',
							text: 'Roadmap updated',
							at: Date.now()
						},
						sim
					),
				3600
			);
			return;
		}

		if (kind === 'spawn') {
			const childRun1 = `${runId}-c1`;
			const childRun2 = `${runId}-c2`;
			this.handleEvent(
				{
					kind: 'run.started',
					runId,
					agentId: lead.id,
					text: 'Coordinate launch prep',
					at: Date.now()
				},
				sim
			);
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'spawn.started',
							runId,
							agentId: lead.id,
							childRunId: childRun1,
							childAgentId: second.id,
							text: 'Audit build & tests',
							at: Date.now()
						},
						sim
					),
				500
			);
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'spawn.started',
							runId,
							agentId: lead.id,
							childRunId: childRun2,
							childAgentId: third.id,
							text: 'Research market notes',
							at: Date.now()
						},
						sim
					),
				900
			);
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'tool.started',
							runId: childRun1,
							agentId: second.id,
							tool: 'run_tests',
							at: Date.now()
						},
						sim
					),
				1400
			);
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'tool.started',
							runId: childRun2,
							agentId: third.id,
							tool: 'web_search',
							at: Date.now()
						},
						sim
					),
				1600
			);
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'spawn.finished',
							runId,
							agentId: lead.id,
							childRunId: childRun1,
							childAgentId: second.id,
							status: 'done',
							at: Date.now()
						},
						sim
					),
				3100
			);
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'spawn.finished',
							runId,
							agentId: lead.id,
							childRunId: childRun2,
							childAgentId: third.id,
							status: 'done',
							at: Date.now()
						},
						sim
					),
				3600
			);
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'run.finished',
							runId,
							agentId: lead.id,
							status: 'done',
							text: 'Launch prep complete!',
							at: Date.now()
						},
						sim
					),
				4300
			);
			return;
		}

		if (kind === 'approval') {
			this.handleEvent(
				{
					kind: 'run.started',
					runId,
					agentId: second.id,
					text: 'Update client proposal',
					at: Date.now()
				},
				sim
			);
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'approval.requested',
							runId,
							agentId: second.id,
							tool: 'write_note',
							at: Date.now()
						},
						sim
					),
				600
			);
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'approval.decided',
							runId,
							agentId: second.id,
							tool: 'write_note',
							at: Date.now()
						},
						sim
					),
				3600
			);
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'run.finished',
							runId,
							agentId: second.id,
							status: 'done',
							text: 'Proposal saved',
							at: Date.now()
						},
						sim
					),
				4500
			);
			return;
		}

		// Party: everyone celebrates!
		for (let i = 0; i < crew.length; i++) {
			const a = crew[i];
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'run.finished',
							runId: `${runId}-${i}`,
							agentId: a.id,
							status: 'done',
							text: 'Release shipped!',
							at: Date.now()
						},
						sim
					),
				i * 220
			);
		}
	}
}

function cloneConfig(c: CompanyConfig): CompanyConfig {
	return {
		name: c.name,
		tagline: c.tagline,
		theme: c.theme,
		skyMode: c.skyMode,
		shipped: c.shipped,
		customEmployees: c.customEmployees.map((e) => ({ ...e })),
		overrides: Object.fromEntries(Object.entries(c.overrides).map(([k, v]) => [k, { ...v }]))
	};
}

export function serializeCompanyMarkdown(config: CompanyConfig): string {
	const json = JSON.stringify(config, null, 2);
	return [
		MARKER,
		`# ${config.name || 'Pixel HQ'}`,
		'',
		config.tagline || 'Virtual pixel-art agent headquarters.',
		'',
		`- Theme: \`${config.theme}\` · Sky: \`${config.skyMode}\``,
		`- Tasks shipped: **${config.shipped}**`,
		`- Custom crew: ${config.customEmployees.map((e) => `${e.name} (${e.role})`).join(', ') || 'none'}`,
		'',
		'```json',
		json,
		'```',
		''
	].join('\n');
}

export function parseCompanyMarkdown(text: string): CompanyConfig {
	const base = defaultConfig();
	const match = /```json\s*([\s\S]*?)\s*```/.exec(text);
	if (!match) return base;
	try {
		const raw = JSON.parse(match[1]) as Partial<CompanyConfig>;
		const theme: OfficeTheme =
			typeof raw.theme === 'string' && VALID_THEMES.has(raw.theme as OfficeTheme)
				? (raw.theme as OfficeTheme)
				: base.theme;
		const skyMode: SkyMode =
			typeof raw.skyMode === 'string' && VALID_SKY_MODES.has(raw.skyMode as SkyMode)
				? (raw.skyMode as SkyMode)
				: base.skyMode;
		const customEmployees = Array.isArray(raw.customEmployees)
			? raw.customEmployees
					.filter((e): e is CustomEmployee =>
						Boolean(e && typeof e.id === 'string' && typeof e.name === 'string')
					)
					.slice(0, MAX_DESKS)
					.map((e) => ({
						id: e.id,
						name: e.name.slice(0, 28),
						role:
							typeof e.role === 'string' && VALID_ROLES.has(e.role as AgentRole) ? e.role : 'coder',
						hair: ((((Math.floor(Number(e.hair)) || 0) % 6) + 6) % 6) as HairStyle,
						shirt: typeof e.shirt === 'string' ? e.shirt : SHIRT_PALETTE[0],
						skin: typeof e.skin === 'string' ? e.skin : SKIN_PALETTE[0],
						glasses: Boolean(e.glasses)
					}))
			: base.customEmployees;
		return {
			name:
				typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 32) : base.name,
			tagline: typeof raw.tagline === 'string' ? raw.tagline.trim().slice(0, 80) : base.tagline,
			theme,
			skyMode,
			shipped:
				typeof raw.shipped === 'number' && Number.isFinite(raw.shipped)
					? Math.max(0, Math.floor(raw.shipped))
					: 0,
			customEmployees,
			overrides: raw.overrides && typeof raw.overrides === 'object' ? { ...raw.overrides } : {}
		};
	} catch {
		return base;
	}
}
