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
	ToolCategory
} from './types';

export const SCENE_W = 320;
export const SCENE_H = 200;
export const MARKER = '<!-- fr5a-pixel-hq: 1 -->';

export const COFFEE_SPOT = { x: 42, y: 122 };
export const COOLER_SPOT = { x: 52, y: 84 };
export const BELL_SPOT = { x: 44, y: 168 };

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
 * Pure simulation engine for Pixel HQ. Drives pixel agents, desks, couriers,
 * particles, coffee breaks, and live reactions to `ExtAgentEvent` streams.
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
	stickyNotes: { x: number; y: number; color: string }[] = [];

	private runOwners = new Map<string, string>();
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

	/** Apply updated company config (name, theme, custom crew, appearance overrides). */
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
			return next.length % DESKS.length;
		};

		const pushAgent = (
			id: string,
			name: string,
			source: 'cloud' | 'local' | 'custom',
			baseRole: AgentRole,
			baseLook: { hair: HairStyle; shirt: string; skin: string; glasses: boolean },
			model?: string
		) => {
			if (next.length >= DESKS.length) return;
			const old = prev.get(id);
			const ov = this.config.overrides[id];
			const deskIndex = takeDesk(old?.deskIndex);
			const desk = DESKS[deskIndex];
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
					old.x = desk.seatX;
					old.y = desk.seatY;
					old.targetX = desk.seatX;
					old.targetY = desk.seatY;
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
				x: desk.seatX,
				y: desk.seatY,
				targetX: desk.seatX,
				targetY: desk.seatY,
				facing: 'up',
				seated: true,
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

		// 2. Custom company employees fill remaining desks (or default starter crew when no live agents).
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
			if (agentName && existing.name === existing.id) existing.name = agentName;
			return existing;
		}
		const role = inferRole(agentName || agentId);
		const look = appearanceFor(agentId, role);
		const used = new Set(this.agents.map((a) => a.deskIndex));
		let deskIndex = 0;
		for (let i = 0; i < DESKS.length; i++) {
			if (!used.has(i)) {
				deskIndex = i;
				break;
			}
		}
		const desk = DESKS[deskIndex];
		const agent: PixelAgent = {
			id: agentId,
			name: agentName || agentId,
			role,
			source: agentId.startsWith('local:') ? 'local' : 'cloud',
			deskIndex,
			x: desk.seatX,
			y: desk.seatY,
			targetX: desk.seatX,
			targetY: desk.seatY,
			facing: 'up',
			seated: true,
			hasMug: false,
			mood: 'idle',
			toolKind: 'general',
			moodUntil: 0,
			idleTimer: 5000,
			walkPhase: 0,
			runsDone: 0,
			toolsUsed: 0,
			activeRuns: [],
			...look
		};
		this.agents.push(agent);
		return agent;
	}

	private sendToDesk(agent: PixelAgent): void {
		const desk = DESKS[agent.deskIndex] ?? DESKS[0];
		agent.targetX = desk.seatX;
		agent.targetY = desk.seatY;
		agent.hasMug = false;
	}

	private logActivity(
		agent: PixelAgent,
		summary: string,
		tone: ActivityEntry['tone'],
		at: number
	): void {
		this.activity.unshift({
			id: `a-${++actSeq}`,
			at,
			agentId: agent.id,
			agentName: agent.name,
			summary,
			tone
		});
		if (this.activity.length > 40) this.activity.length = 40;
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
			this.particles.push({
				x,
				y,
				vx:
					kind === 'steam' || kind === 'smoke'
						? (Math.random() - 0.5) * 6
						: Math.cos(angle) * speed,
				vy:
					kind === 'steam' || kind === 'smoke'
						? -10 - Math.random() * 10
						: -Math.abs(Math.sin(angle) * speed) - (kind === 'confetti' ? 14 : 6),
				life: 0,
				maxLife: kind === 'confetti' ? 1200 + Math.random() * 500 : 750 + Math.random() * 350,
				color:
					colorOverride ??
					(kind === 'confetti'
						? CONFETTI_COLORS[i % CONFETTI_COLORS.length]
						: kind === 'smoke'
							? '#ff6b6b'
							: kind === 'steam'
								? '#ffffff'
								: '#ffd93d'),
				size: kind === 'confetti' ? 3 : 2,
				kind
			});
		}
		if (this.particles.length > 140) {
			this.particles.splice(0, this.particles.length - 140);
		}
	}

	/** React to one live `ExtAgentEvent` from host or simulator. */
	handleEvent(ev: ExtAgentEvent): void {
		const now = this.clock;
		const at = ev.at || Date.now();
		const agent = this.ensureAgent(ev.agentId, ev.agentName);
		this.runOwners.set(ev.runId, agent.id);

		switch (ev.kind) {
			case 'run.started': {
				if (!agent.activeRuns.includes(ev.runId)) agent.activeRuns.push(ev.runId);
				this.sendToDesk(agent);
				agent.mood = 'thinking';
				agent.taskText = ev.text || 'Working on a request';
				agent.bubbleText = ev.text ? ev.text.slice(0, 26) : 'On it!';
				agent.moodUntil = 0;
				this.logActivity(
					agent,
					ev.text ? `Started: ${ev.text.slice(0, 64)}` : 'Started a new run',
					'work',
					at
				);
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
				this.logActivity(agent, `Using ${ev.tool ?? 'tool'}`, 'work', at);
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
					at
				);
				break;
			}
			case 'spawn.started': {
				const childId = ev.childAgentId || `sub-${(ev.childRunId ?? '1').slice(-4)}`;
				const child = this.ensureAgent(childId, ev.childAgentId || 'Helper');
				if (ev.childRunId) {
					this.runOwners.set(ev.childRunId, child.id);
					if (!child.activeRuns.includes(ev.childRunId)) child.activeRuns.push(ev.childRunId);
				}
				this.sendToDesk(child);
				child.mood = 'thinking';
				child.taskText = ev.text || 'Helping teammate';
				child.bubbleText = ev.text ? ev.text.slice(0, 22) : 'On it!';
				child.moodUntil = 0;
				const childDesk = DESKS[child.deskIndex] ?? DESKS[0];
				this.couriers.push({
					id: `c-${++actSeq}`,
					fromX: agent.x,
					fromY: agent.y - 10,
					toX: childDesk.seatX,
					toY: childDesk.seatY - 10,
					progress: 0,
					color: '#ffd93d',
					label: ev.text?.slice(0, 14) || 'task'
				});
				this.logActivity(
					agent,
					`Handed task to ${child.name}${ev.text ? `: ${ev.text.slice(0, 48)}` : ''}`,
					'work',
					at
				);
				break;
			}
			case 'spawn.finished': {
				const childOwnerId = ev.childRunId ? this.runOwners.get(ev.childRunId) : ev.childAgentId;
				const child = childOwnerId ? this.agents.find((a) => a.id === childOwnerId) : undefined;
				if (child) {
					if (ev.childRunId) child.activeRuns = child.activeRuns.filter((r) => r !== ev.childRunId);
					const ok = ev.status !== 'failed' && ev.status !== 'cancelled';
					child.mood = ok ? 'celebrate' : 'error';
					child.bubbleText = ok ? 'Done!' : 'Stopped';
					child.moodUntil = now + 2600;
					if (ok) {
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
						at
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
					at
				);
				break;
			}
			case 'question.asked': {
				agent.mood = 'waiting';
				agent.bubbleText = ev.text ? `? ${ev.text.slice(0, 20)}` : 'Quick question?';
				agent.moodUntil = 0;
				this.bellPulse = 1;
				this.logActivity(
					agent,
					`Asked: ${ev.text ? ev.text.slice(0, 60) : 'Waiting for answer'}`,
					'warn',
					at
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
					at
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
					at
				);
				break;
			}
			case 'run.finished': {
				agent.activeRuns = agent.activeRuns.filter((r) => r !== ev.runId);
				const failed = ev.status === 'failed' || ev.status === 'budget';
				const cancelled = ev.status === 'cancelled';
				if (failed) {
					agent.mood = 'error';
					agent.bubbleText = ev.status === 'budget' ? 'Out of budget!' : 'Run failed';
					agent.moodUntil = now + 3200;
					this.burstParticles(agent.x, agent.y - 18, 'smoke', 7, '#ff6b6b');
					this.logActivity(agent, `Run ${ev.status}`, 'err', at);
				} else if (cancelled) {
					agent.mood = 'idle';
					agent.bubbleText = 'Paused';
					agent.moodUntil = now + 1500;
					this.logActivity(agent, 'Run stopped', 'neutral', at);
				} else {
					agent.runsDone++;
					this.config.shipped++;
					agent.mood = 'celebrate';
					agent.bubbleText = 'Shipped!';
					agent.moodUntil = now + 3400;
					this.burstParticles(agent.x, agent.y - 20, 'confetti', 14);
					this.seedStickyNotes();
					this.logActivity(
						agent,
						ev.text ? `Shipped: ${ev.text.slice(0, 56)}` : 'Finished run!',
						'ok',
						at
					);
				}
				break;
			}
		}
	}

	/** Advance animation physics, coffee breaks, couriers, and particles by `dtMs`. */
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
			const dx = a.targetX - a.x;
			const dy = a.targetY - a.y;
			const dist = Math.hypot(dx, dy);
			if (dist > 1.2) {
				const speed = a.activeRuns.length > 0 ? 78 : 34;
				const step = Math.min(dist, speed * sec);
				a.x += (dx / dist) * step;
				a.y += (dy / dist) * step;
				a.seated = false;
				a.walkPhase += sec * (a.activeRuns.length > 0 ? 12 : 7);
				if (Math.abs(dx) > Math.abs(dy)) a.facing = dx > 0 ? 'right' : 'left';
				else a.facing = dy > 0 ? 'down' : 'up';
			} else {
				a.x = a.targetX;
				a.y = a.targetY;
				const desk = DESKS[a.deskIndex] ?? DESKS[0];
				const atDesk = Math.hypot(a.x - desk.seatX, a.y - desk.seatY) < 2;
				a.seated = atDesk;
				a.facing = atDesk ? 'up' : 'down';
				if (!atDesk && Math.hypot(a.x - COFFEE_SPOT.x, a.y - COFFEE_SPOT.y) < 10) {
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
					if (!a.seated) this.sendToDesk(a);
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
						a.targetX = spot.x + (Math.random() - 0.5) * 14;
						a.targetY = spot.y + (Math.random() - 0.5) * 8;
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

	/** Add a custom pixel employee to the company. */
	addCustomEmployee(name: string, role: AgentRole): CustomEmployee {
		const trimmed = name.trim() || 'Teammate';
		const id = `custom-${Date.now().toString(36)}-${Math.floor(Math.random() * 999)}`;
		const look = appearanceFor(id, role);
		const emp: CustomEmployee = { id, name: trimmed, role, ...look };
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

	/** Customize appearance or role for any agent (live or custom). */
	customizeAgent(
		id: string,
		patch: Partial<Pick<CustomEmployee, 'name' | 'role' | 'hair' | 'shirt' | 'skin' | 'glasses'>>
	): void {
		const custom = this.config.customEmployees.find((e) => e.id === id);
		if (custom) {
			Object.assign(custom, patch);
		} else {
			const lookPatch = { ...patch };
			delete lookPatch.name;
			this.config.overrides[id] = { ...(this.config.overrides[id] ?? {}), ...lookPatch };
		}
		this.rebuildAgents();
	}

	/** Trigger an interactive demo sequence so users can test reactions anytime. */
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

		if (kind === 'sprint') {
			this.handleEvent({
				kind: 'run.started',
				runId,
				agentId: lead.id,
				agentName: lead.name,
				text: 'Ship Q4 roadmap update',
				at: Date.now()
			});
			schedule(
				() =>
					this.handleEvent({
						kind: 'tool.started',
						runId,
						agentId: lead.id,
						tool: 'read_note',
						at: Date.now()
					}),
				700
			);
			schedule(
				() =>
					this.handleEvent({
						kind: 'tool.finished',
						runId,
						agentId: lead.id,
						tool: 'read_note',
						at: Date.now()
					}),
				1700
			);
			schedule(
				() =>
					this.handleEvent({
						kind: 'text.delta',
						runId,
						agentId: lead.id,
						text: 'Drafting summary...',
						at: Date.now()
					}),
				2000
			);
			schedule(
				() =>
					this.handleEvent({
						kind: 'run.finished',
						runId,
						agentId: lead.id,
						status: 'done',
						text: 'Roadmap updated',
						at: Date.now()
					}),
				3600
			);
			return;
		}

		if (kind === 'spawn') {
			const childRun1 = `${runId}-c1`;
			const childRun2 = `${runId}-c2`;
			this.handleEvent({
				kind: 'run.started',
				runId,
				agentId: lead.id,
				text: 'Coordinate launch prep',
				at: Date.now()
			});
			schedule(
				() =>
					this.handleEvent({
						kind: 'spawn.started',
						runId,
						agentId: lead.id,
						childRunId: childRun1,
						childAgentId: second.id,
						text: 'Audit build & tests',
						at: Date.now()
					}),
				500
			);
			schedule(
				() =>
					this.handleEvent({
						kind: 'spawn.started',
						runId,
						agentId: lead.id,
						childRunId: childRun2,
						childAgentId: third.id,
						text: 'Research market notes',
						at: Date.now()
					}),
				900
			);
			schedule(
				() =>
					this.handleEvent({
						kind: 'tool.started',
						runId: childRun1,
						agentId: second.id,
						tool: 'run_tests',
						at: Date.now()
					}),
				1400
			);
			schedule(
				() =>
					this.handleEvent({
						kind: 'tool.started',
						runId: childRun2,
						agentId: third.id,
						tool: 'web_search',
						at: Date.now()
					}),
				1600
			);
			schedule(
				() =>
					this.handleEvent({
						kind: 'spawn.finished',
						runId,
						agentId: lead.id,
						childRunId: childRun1,
						childAgentId: second.id,
						status: 'done',
						at: Date.now()
					}),
				3100
			);
			schedule(
				() =>
					this.handleEvent({
						kind: 'spawn.finished',
						runId,
						agentId: lead.id,
						childRunId: childRun2,
						childAgentId: third.id,
						status: 'done',
						at: Date.now()
					}),
				3600
			);
			schedule(
				() =>
					this.handleEvent({
						kind: 'run.finished',
						runId,
						agentId: lead.id,
						status: 'done',
						text: 'Launch prep complete!',
						at: Date.now()
					}),
				4300
			);
			return;
		}

		if (kind === 'approval') {
			this.handleEvent({
				kind: 'run.started',
				runId,
				agentId: second.id,
				text: 'Update client proposal',
				at: Date.now()
			});
			schedule(
				() =>
					this.handleEvent({
						kind: 'approval.requested',
						runId,
						agentId: second.id,
						tool: 'write_note',
						at: Date.now()
					}),
				600
			);
			schedule(
				() =>
					this.handleEvent({
						kind: 'approval.decided',
						runId,
						agentId: second.id,
						tool: 'write_note',
						at: Date.now()
					}),
				3600
			);
			schedule(
				() =>
					this.handleEvent({
						kind: 'run.finished',
						runId,
						agentId: second.id,
						status: 'done',
						text: 'Proposal saved',
						at: Date.now()
					}),
				4500
			);
			return;
		}

		// Party: everyone ships and celebrates!
		for (let i = 0; i < crew.length; i++) {
			const a = crew[i];
			schedule(
				() =>
					this.handleEvent({
						kind: 'run.finished',
						runId: `${runId}-${i}`,
						agentId: a.id,
						status: 'done',
						text: 'Release shipped!',
						at: Date.now()
					}),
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
		shipped: c.shipped,
		customEmployees: c.customEmployees.map((e) => ({ ...e })),
		overrides: Object.fromEntries(Object.entries(c.overrides).map(([k, v]) => [k, { ...v }]))
	};
}

const THEMES = new Set<OfficeTheme>(['loft', 'studio', 'cyber', 'bunker']);

export function serializeCompanyMarkdown(config: CompanyConfig): string {
	const json = JSON.stringify(config, null, 2);
	return [
		MARKER,
		`# ${config.name || 'Pixel HQ'}`,
		'',
		config.tagline || 'Virtual pixel-art agent headquarters.',
		'',
		`- Theme: \`${config.theme}\``,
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
			typeof raw.theme === 'string' && THEMES.has(raw.theme as OfficeTheme)
				? (raw.theme as OfficeTheme)
				: base.theme;
		const customEmployees = Array.isArray(raw.customEmployees)
			? raw.customEmployees
					.filter((e): e is CustomEmployee =>
						Boolean(e && typeof e.id === 'string' && typeof e.name === 'string')
					)
					.slice(0, 8)
					.map((e) => ({
						id: e.id,
						name: e.name.slice(0, 28),
						role: e.role || 'coder',
						hair: ((Number(e.hair) || 0) % 6) as HairStyle,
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
