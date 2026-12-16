import type { ExtAgentEvent, ExtAgentInfo } from '../../../../src/shared/extApi';
import { hashStr, resolveAgentBlueprint, sanitizeBlueprintPatch } from './profile';
import type {
	ActivityEntry,
	AgentBlueprintPatch,
	CompanyConfig,
	Courier,
	DeskSlot,
	OfficeTheme,
	Particle,
	PixelAgent,
	SkyMode,
	ToolCategory
} from './types';

export const SCENE_W = 480;
export const SCENE_H = 270;
export const MARKER = '<!-- fr5a-pixel-hq: 1 -->';

export const COFFEE_SPOT = { x: 58, y: 162 };
export const COOLER_SPOT = { x: 58, y: 112 };
export const BELL_SPOT = { x: 38, y: 224 };
export const CAT_SPOT = { x: 446, y: 226 };
export const WHITEBOARD_RECT = { x: 404, y: 8, w: 64, h: 40 };

const AISLE_X = 76;
const LOUNGE_SPOTS = [
	{ x: 64, y: 190 },
	{ x: 64, y: 136 },
	{ x: 422, y: 186 },
	{ x: 422, y: 142 },
	{ x: 422, y: 236 },
	{ x: 64, y: 244 },
	{ x: 422, y: 98 },
	{ x: 64, y: 84 }
] as const;

/**
 * 12 roomy workstations ordered center-first so small teams sit in the visual focal area
 * while larger teams (up to 12 seated + lounge overflow) fill out the full 16:9 floorplan.
 */
export const DESKS: readonly DeskSlot[] = [
	// Center focal quad (desks 0..3)
	{ index: 0, x: 178, y: 92, seatX: 209, seatY: 117 },
	{ index: 1, x: 262, y: 92, seatX: 293, seatY: 117 },
	{ index: 2, x: 178, y: 159, seatX: 209, seatY: 184 },
	{ index: 3, x: 262, y: 159, seatX: 293, seatY: 184 },
	// Wing desks rows 0..1 (desks 4..7)
	{ index: 4, x: 94, y: 92, seatX: 125, seatY: 117 },
	{ index: 5, x: 346, y: 92, seatX: 377, seatY: 117 },
	{ index: 6, x: 94, y: 159, seatX: 125, seatY: 184 },
	{ index: 7, x: 346, y: 159, seatX: 377, seatY: 184 },
	// Bottom row (desks 8..11)
	{ index: 8, x: 178, y: 222, seatX: 209, seatY: 247 },
	{ index: 9, x: 262, y: 222, seatX: 293, seatY: 247 },
	{ index: 10, x: 94, y: 222, seatX: 125, seatY: 247 },
	{ index: 11, x: 346, y: 222, seatX: 377, seatY: 247 }
];

export const MAX_DESKS = DESKS.length;

const CONFETTI_COLORS = ['#ff6b6b', '#ffd93d', '#6bcb77', '#4d96ff', '#c77dff', '#ff9f1c'];
const VALID_THEMES = new Set<OfficeTheme>(['loft', 'studio', 'cyber', 'bunker']);
const VALID_SKY_MODES = new Set<SkyMode>(['auto', 'day', 'night']);

export function defaultConfig(): CompanyConfig {
	return {
		name: 'PIXEL HQ',
		tagline: 'Live view of your agents at work',
		theme: 'cyber',
		skyMode: 'auto',
		shipped: 0,
		overrides: {}
	};
}

export function classifyTool(tool?: string): ToolCategory {
	const t = (tool ?? '').toLowerCase();
	if (!t) return 'general';
	if (
		/sec|scan|vuln|nmap|burp|audit|firewall|pentest|exploit|cve|threat|siem|hash|crypt|auth/.test(t)
	)
		return 'security';
	if (/note|vault|read_file|write_file|edit_file|list_notes|search_notes|map/.test(t))
		return 'notes';
	if (/web|search|fetch|url|http|browse|exa|tavily|brave|ddg/.test(t)) return 'web';
	if (/code|bash|shell|exec|run|task|python|git|build|test|terminal/.test(t)) return 'code';
	if (/mcp|slack|mail|cal|linear|github|jira|notion|vido|app/.test(t)) return 'app';
	if (/read|write|edit|file|md|doc/.test(t)) return 'notes';
	return 'general';
}

let actSeq = 0;

/**
 * Pure simulation engine for Pixel HQ.
 * Renders ONLY real agents synced from `host.agents` (plus live spawned subagents while active) —
 * never injects fake starter employees.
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
	private fileProfiles: Record<string, AgentBlueprintPatch> = {};

	constructor(config?: CompanyConfig) {
		this.config = config ? cloneConfig(config) : defaultConfig();
		this.rebuildAgents();
		this.seedStickyNotes();
	}

	private seedStickyNotes(): void {
		const count = Math.min(18, Math.max(0, this.config.shipped));
		const palette = ['#ffe066', '#ff8fa3', '#8ce99a', '#74c0fc', '#e599f7'];
		this.stickyNotes = [];
		for (let i = 0; i < count; i++) {
			this.stickyNotes.push({
				x: 410 + (i % 6) * 9,
				y: 23 + Math.floor(i / 6) * 7,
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

	/** Apply updated company config (name, theme, skyMode, overrides). */
	setConfig(next: CompanyConfig): void {
		this.config = cloneConfig(next);
		this.rebuildAgents();
		this.seedStickyNotes();
	}

	/** Apply per-agent blueprint files loaded from `PixelHQ/agents/*.md`. */
	setFileProfiles(profiles: Record<string, AgentBlueprintPatch>): void {
		this.fileProfiles = Object.fromEntries(
			Object.entries(profiles).map(([k, v]) => [k, sanitizeBlueprintPatch(v)])
		);
		this.rebuildAgents();
	}

	/** Sync real agents reported by `host.agents`. */
	syncRoster(roster: readonly ExtAgentInfo[]): void {
		this.liveRoster = roster.map((a) => ({
			...a,
			tools: a.tools ? [...a.tools] : undefined,
			apps: a.apps ? [...a.apps] : undefined
		}));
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

		// 1. Real host agents (cloud teammates + configured local providers).
		for (const info of this.liveRoster) {
			const old = prev.get(info.id);
			const deskIndex = takeDesk(old?.deskIndex);
			const home = this.homeSpot(deskIndex, info.id);
			const resolved = resolveAgentBlueprint(
				info,
				this.fileProfiles[info.id],
				this.config.overrides[info.id]
			);

			if (old) {
				old.name = info.name || info.id;
				old.source = info.source;
				old.roleText = info.role;
				old.instructions = info.instructions;
				old.model = info.model;
				old.company = info.company;
				old.access = info.access;
				old.tools = info.tools ? [...info.tools] : undefined;
				old.apps = info.apps ? [...info.apps] : undefined;
				old.blueprint = resolved.blueprint;
				old.blueprintSource = resolved.source;
				old.deskIndex = deskIndex;
				if (old.seated) {
					old.x = home.x;
					old.y = home.y;
					old.targetX = home.x;
					old.targetY = home.y;
					old.waypoints = [];
				}
				next.push(old);
				continue;
			}

			next.push({
				id: info.id,
				name: info.name || info.id,
				source: info.source,
				roleText: info.role,
				instructions: info.instructions,
				model: info.model,
				company: info.company,
				access: info.access,
				tools: info.tools ? [...info.tools] : undefined,
				apps: info.apps ? [...info.apps] : undefined,
				blueprint: resolved.blueprint,
				blueprintSource: resolved.source,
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
				idleTimer: 5000 + (hashStr(info.id) % 9000),
				walkPhase: 0,
				runsDone: 0,
				toolsUsed: 0,
				activeRuns: []
			});
		}

		// 2. Keep any dynamically spawned real subagents while they have active runs or are still celebrating.
		for (const old of prev.values()) {
			const alive = old.activeRuns.length > 0 || (old.moodUntil > 0 && this.clock < old.moodUntil);
			if (alive && !next.some((a) => a.id === old.id)) {
				const deskIndex = takeDesk(old.deskIndex);
				old.deskIndex = deskIndex;
				const resolved = resolveAgentBlueprint(
					{
						id: old.id,
						name: old.name,
						role: old.roleText,
						instructions: old.instructions,
						model: old.model,
						company: old.company,
						access: old.access,
						tools: old.tools,
						apps: old.apps,
						source: old.source
					},
					this.fileProfiles[old.id],
					this.config.overrides[old.id]
				);
				old.blueprint = resolved.blueprint;
				old.blueprintSource = resolved.source;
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
				const resolved = resolveAgentBlueprint(
					{
						id: existing.id,
						name: existing.name,
						role: existing.roleText,
						instructions: existing.instructions,
						model: existing.model,
						company: existing.company,
						access: existing.access,
						tools: existing.tools,
						apps: existing.apps,
						source: existing.source
					},
					this.fileProfiles[existing.id],
					this.config.overrides[existing.id]
				);
				existing.blueprint = resolved.blueprint;
				existing.blueprintSource = resolved.source;
			}
			return existing;
		}

		const source: 'cloud' | 'local' = agentId.startsWith('local:') ? 'local' : 'cloud';
		const info: ExtAgentInfo = {
			id: agentId,
			name: agentName || agentId,
			source
		};
		const resolved = resolveAgentBlueprint(
			info,
			this.fileProfiles[agentId],
			this.config.overrides[agentId]
		);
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
			source,
			blueprint: resolved.blueprint,
			blueprintSource: resolved.source,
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
			idleTimer: 6000,
			walkPhase: 0,
			runsDone: 0,
			toolsUsed: 0,
			activeRuns: []
		};
		this.agents.push(agent);
		return agent;
	}

	/** Route an agent smoothly using the office aisle so they walk around desks instead of through them. */
	private routeTo(agent: PixelAgent, tx: number, ty: number): void {
		const path: { x: number; y: number }[] = [];
		const fromDeskArea = agent.x > AISLE_X + 8;
		const toDeskArea = tx > AISLE_X + 8;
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
		if (this.activity.length > 80) this.activity.length = 80;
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
			const speed = kind === 'confetti' ? 26 + Math.random() * 32 : 12 + Math.random() * 16;
			const rises = kind === 'steam' || kind === 'smoke' || kind === 'heart' || kind === 'matrix';
			this.particles.push({
				x,
				y,
				vx: rises ? (Math.random() - 0.5) * 8 : Math.cos(angle) * speed,
				vy: rises
					? -10 - Math.random() * 12
					: -Math.abs(Math.sin(angle) * speed) - (kind === 'confetti' ? 16 : 6),
				life: 0,
				maxLife:
					kind === 'confetti'
						? 1300 + Math.random() * 500
						: kind === 'heart'
							? 1000
							: 800 + Math.random() * 350,
				color:
					colorOverride ??
					(kind === 'confetti'
						? CONFETTI_COLORS[i % CONFETTI_COLORS.length]
						: kind === 'heart'
							? '#ff6b9d'
							: kind === 'smoke'
								? '#ff6b6b'
								: kind === 'matrix'
									? '#00e676'
									: kind === 'steam'
										? '#ffffff'
										: '#ffd93d'),
				size: kind === 'confetti' || kind === 'heart' ? 3 : 2,
				kind
			});
		}
		if (this.particles.length > 180) {
			this.particles.splice(0, this.particles.length - 180);
		}
	}

	private rememberSettledChild(runId: string): void {
		this.settledChildRuns.add(runId);
		if (this.settledChildRuns.size > 64) {
			const first = this.settledChildRuns.values().next().value;
			if (first !== undefined) this.settledChildRuns.delete(first);
		}
	}

	/** React to one live `ExtAgentEvent` from host or preview. */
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
					agent.bubbleText = ev.text.slice(0, 34);
				} else if (!alreadyActive || !agent.taskText) {
					agent.taskText = 'Working on a request';
					agent.bubbleText = 'On it!';
				}
				agent.moodUntil = 0;
				if (!alreadyActive || ev.text) {
					this.logActivity(
						agent,
						ev.text ? `Started: ${ev.text.slice(0, 80)}` : 'Started a new run',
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
				if (ev.text?.trim()) {
					agent.lastLog = ev.text.trim().slice(0, 64);
					if (!agent.taskText) agent.bubbleText = ev.text.trim().slice(0, 32);
				}
				if (Math.random() < 0.35) {
					this.burstParticles(
						agent.x,
						agent.y - 22,
						agent.blueprint.archetype === 'security' ? 'matrix' : 'spark',
						2,
						agent.blueprint.accent
					);
				}
				break;
			}
			case 'tool.started': {
				if (!agent.activeRuns.includes(ev.runId)) agent.activeRuns.push(ev.runId);
				this.sendToDesk(agent);
				agent.mood = 'tool';
				agent.toolKind = classifyTool(ev.tool);
				agent.toolName = ev.tool || 'tool';
				agent.bubbleText = ev.tool
					? `⚡ ${ev.tool.replace(/_/g, ' ').slice(0, 26)}`
					: 'Running tool';
				agent.moodUntil = 0;
				this.serverPulse = 1;
				this.burstParticles(
					agent.x,
					agent.y - 22,
					agent.toolKind === 'security' ? 'matrix' : 'spark',
					4,
					agent.blueprint.accent
				);
				this.logActivity(agent, `Using ${ev.tool ?? 'tool'}`, 'work', at, simulated);
				break;
			}
			case 'tool.finished': {
				agent.toolsUsed++;
				agent.toolName = undefined;
				if (agent.mood === 'tool') {
					agent.mood = 'thinking';
					agent.bubbleText = agent.taskText ? agent.taskText.slice(0, 32) : 'Processing…';
				}
				this.burstParticles(agent.x, agent.y - 20, 'star', 2, '#ffd93d');
				break;
			}
			case 'tool.error': {
				agent.mood = 'error';
				agent.bubbleText = ev.text ? ev.text.slice(0, 28) : 'Tool error!';
				agent.lastLog = ev.text?.slice(0, 80);
				agent.moodUntil = now + 2800;
				this.burstParticles(agent.x, agent.y - 22, 'smoke', 5, '#ff6b6b');
				this.logActivity(
					agent,
					`Error in ${ev.tool ?? 'tool'}${ev.text ? `: ${ev.text.slice(0, 60)}` : ''}`,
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
				child.bubbleText = ev.text ? ev.text.slice(0, 34) : 'On it!';
				child.moodUntil = 0;
				const childHome = this.homeSpot(child.deskIndex, child.id);
				this.couriers.push({
					id: `c-${++actSeq}`,
					fromX: agent.x,
					fromY: agent.y - 12,
					toX: childHome.x,
					toY: childHome.y - 12,
					progress: 0,
					color: agent.blueprint.accent || '#ffd93d',
					label: ev.text?.slice(0, 18) || 'task'
				});
				this.logActivity(
					agent,
					`Handed task to ${child.name}${ev.text ? `: ${ev.text.slice(0, 56)}` : ''}`,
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
						this.burstParticles(child.x, child.y - 22, 'confetti', 8);
					}
					this.couriers.push({
						id: `c-${++actSeq}`,
						fromX: child.x,
						fromY: child.y - 12,
						toX: agent.x,
						toY: agent.y - 12,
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
				agent.bubbleText = ev.tool ? `Approve ${ev.tool.slice(0, 18)}?` : 'Needs approval!';
				agent.moodUntil = 0;
				this.bellPulse = 1;
				this.burstParticles(BELL_SPOT.x, BELL_SPOT.y - 10, 'star', 5, '#ffd93d');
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
				agent.bubbleText = ev.text ? `? ${ev.text.slice(0, 28)}` : 'Quick question?';
				agent.moodUntil = 0;
				this.bellPulse = 1;
				this.logActivity(
					agent,
					`Asked: ${ev.text ? ev.text.slice(0, 70) : 'Waiting for answer'}`,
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
					agent.bubbleText = 'Thanks — resuming!';
					agent.moodUntil = now + 1500;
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
				if (ev.text?.trim()) {
					agent.lastLog = ev.text.trim().slice(0, 80);
					agent.bubbleText = ev.text.trim().slice(0, 32);
				}
				this.serverPulse = Math.max(this.serverPulse, 0.7);
				this.burstParticles(agent.x, agent.y - 22, 'spark', 2, agent.blueprint.accent);
				break;
			}
			case 'task.output': {
				this.burstParticles(agent.x, agent.y - 22, 'star', 6, '#ffd93d');
				this.logActivity(
					agent,
					`Created output${ev.text ? `: ${ev.text.slice(0, 56)}` : ''}`,
					'ok',
					at,
					simulated
				);
				break;
			}
			case 'run.finished': {
				agent.activeRuns = agent.activeRuns.filter((r) => r !== ev.runId);
				if (agent.activeRuns.length === 0) agent.toolName = undefined;
				this.runOwners.delete(ev.runId);
				const isChild = Boolean(ev.parentRunId) || this.childRuns.has(ev.runId);
				const failed = ev.status === 'failed' || ev.status === 'budget';
				const cancelled = ev.status === 'cancelled';
				if (failed) {
					agent.mood = 'error';
					agent.bubbleText = ev.status === 'budget' ? 'Out of budget!' : 'Run failed';
					agent.moodUntil = now + 3200;
					this.burstParticles(agent.x, agent.y - 22, 'smoke', 7, '#ff6b6b');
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
					this.burstParticles(agent.x, agent.y - 24, 'confetti', isChild ? 8 : 14);
					if (!isChild) {
						this.logActivity(
							agent,
							ev.text ? `Shipped: ${ev.text.slice(0, 64)}` : 'Finished run!',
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

		// Ambient coffee machine steam only when HQ has agents present.
		if (this.agents.length > 0 && Math.random() < sec * 2.0) {
			this.particles.push({
				x: 34 + (Math.random() - 0.5) * 4,
				y: 142,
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
			let remain = (a.activeRuns.length > 0 ? 92 : 44) * sec;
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
				if (!atDesk && Math.hypot(a.x - COFFEE_SPOT.x, a.y - COFFEE_SPOT.y) < 14) {
					a.hasMug = true;
				}
			}

			// Timed mood expiry.
			if (a.moodUntil > 0 && this.clock >= a.moodUntil) {
				a.moodUntil = 0;
				if (a.activeRuns.length > 0) {
					a.mood = 'thinking';
					a.bubbleText = a.taskText?.slice(0, 32);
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
					a.idleTimer = 11000 + Math.random() * 14000;
					const othersAtCoffee = this.agents.filter((o) => o.mood === 'coffee').length;
					if (othersAtCoffee < 2 && Math.random() < 0.45) {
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
			c.progress += sec * 1.35;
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
		this.burstParticles(COFFEE_SPOT.x - 16, COFFEE_SPOT.y - 16, 'steam', 4);
		return target;
	}

	/** Give an agent a quick morale cheer without altering persisted stats. */
	cheerAgent(agentId: string): boolean {
		const a = this.agents.find((x) => x.id === agentId);
		if (!a) return false;
		if (a.activeRuns.length === 0) {
			a.mood = 'celebrate';
			a.bubbleText = 'Let’s go!';
			a.moodUntil = this.clock + 2400;
		}
		this.burstParticles(a.x, a.y - 24, 'confetti', 10);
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

	/** Apply visual blueprint override patch for a real agent (stored in `config.overrides[id]`). */
	customizeAgent(id: string, patch: AgentBlueprintPatch, replace = false): void {
		const clean = sanitizeBlueprintPatch(patch);
		if (replace) {
			if (Object.keys(clean).length === 0) delete this.config.overrides[id];
			else this.config.overrides[id] = clean;
		} else {
			this.config.overrides[id] = { ...(this.config.overrides[id] ?? {}), ...clean };
		}
		this.rebuildAgents();
	}

	/** Clear manual override so an agent returns to its auto-inferred or code/file blueprint. */
	resetAgentOverride(id: string): void {
		delete this.config.overrides[id];
		this.rebuildAgents();
	}

	/** Trigger an interactive preview using ONLY real agents currently in HQ (no-op if empty). */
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
			const tool =
				lead.blueprint.archetype === 'security'
					? 'scan_vulnerabilities'
					: lead.blueprint.archetype === 'coder'
						? 'run_tests'
						: 'read_note';
			this.handleEvent(
				{
					kind: 'run.started',
					runId,
					agentId: lead.id,
					agentName: lead.name,
					text:
						lead.blueprint.archetype === 'security'
							? 'Audit firewall & auth routes'
							: 'Ship sprint update',
					at: Date.now()
				},
				sim
			);
			schedule(
				() =>
					this.handleEvent(
						{ kind: 'tool.started', runId, agentId: lead.id, tool, at: Date.now() },
						sim
					),
				700
			);
			schedule(
				() =>
					this.handleEvent(
						{ kind: 'tool.finished', runId, agentId: lead.id, tool, at: Date.now() },
						sim
					),
				1800
			);
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'text.delta',
							runId,
							agentId: lead.id,
							text: 'Drafting findings...',
							at: Date.now()
						},
						sim
					),
				2100
			);
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'run.finished',
							runId,
							agentId: lead.id,
							status: 'done',
							text: 'Sprint check complete',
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
					text: 'Coordinate team run',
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
							text: 'Inspect targets',
							at: Date.now()
						},
						sim
					),
				500
			);
			if (third.id !== second.id) {
				schedule(
					() =>
						this.handleEvent(
							{
								kind: 'spawn.started',
								runId,
								agentId: lead.id,
								childRunId: childRun2,
								childAgentId: third.id,
								text: 'Gather intel',
								at: Date.now()
							},
							sim
						),
					900
				);
			}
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
				2900
			);
			if (third.id !== second.id) {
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
					3400
				);
			}
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'run.finished',
							runId,
							agentId: lead.id,
							status: 'done',
							text: 'Team run complete!',
							at: Date.now()
						},
						sim
					),
				4100
			);
			return;
		}

		if (kind === 'approval') {
			this.handleEvent(
				{
					kind: 'run.started',
					runId,
					agentId: second.id,
					text: 'Propose update',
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
				3200
			);
			schedule(
				() =>
					this.handleEvent(
						{
							kind: 'run.finished',
							runId,
							agentId: second.id,
							status: 'done',
							text: 'Update approved',
							at: Date.now()
						},
						sim
					),
				4100
			);
			return;
		}

		// Party: every real agent celebrates!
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
				i * 200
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
		overrides: Object.fromEntries(
			Object.entries(c.overrides).map(([k, v]) => [k, sanitizeBlueprintPatch(v)])
		)
	};
}

export function serializeCompanyMarkdown(config: CompanyConfig): string {
	const json = JSON.stringify(config, null, 2);
	const customCount = Object.keys(config.overrides).length;
	return [
		MARKER,
		`# ${config.name || 'Pixel HQ'}`,
		'',
		config.tagline || 'Live pixel-art headquarters for your agents.',
		'',
		`- Theme: \`${config.theme}\` · Sky: \`${config.skyMode}\``,
		`- Tasks shipped: **${config.shipped}**`,
		`- Custom agent blueprints: **${customCount}**`,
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
		const overrides: Record<string, AgentBlueprintPatch> = {};
		if (raw.overrides && typeof raw.overrides === 'object' && !Array.isArray(raw.overrides)) {
			for (const [id, patch] of Object.entries(raw.overrides)) {
				const clean = sanitizeBlueprintPatch(patch);
				if (Object.keys(clean).length > 0) overrides[id] = clean;
			}
		}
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
			overrides
		};
	} catch {
		return base;
	}
}
