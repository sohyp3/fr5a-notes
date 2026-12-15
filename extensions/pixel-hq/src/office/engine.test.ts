import { describe, expect, it } from 'vitest';
import {
	OfficeEngine,
	classifyTool,
	defaultConfig,
	inferRole,
	parseCompanyMarkdown,
	serializeCompanyMarkdown
} from './engine';

describe('Pixel HQ OfficeEngine', () => {
	it('syncs live host roster ahead of custom crew and preserves desk continuity', () => {
		const engine = new OfficeEngine();
		engine.syncRoster([
			{ id: 'main', name: 'Lead Agent', role: 'Chief orchestrator', source: 'cloud' },
			{ id: 'coder', name: 'Code Ninja', role: 'Builds software', source: 'cloud' }
		]);
		expect(engine.agents[0].id).toBe('main');
		expect(engine.agents[0].role).toBe('lead');
		expect(engine.agents[1].id).toBe('coder');
		expect(engine.agents[1].role).toBe('coder');
		const firstDesk = engine.agents[0].deskIndex;

		// Re-syncing keeps the same desk slot.
		engine.syncRoster([
			{ id: 'main', name: 'Lead Agent', source: 'cloud' },
			{ id: 'coder', name: 'Code Ninja', source: 'cloud' },
			{ id: 'scout', name: 'Web Scout', role: 'Researcher', source: 'cloud' }
		]);
		expect(engine.agents.find((a) => a.id === 'main')?.deskIndex).toBe(firstDesk);
		expect(engine.agents.find((a) => a.id === 'scout')?.role).toBe('researcher');
	});

	it('reacts to multi-agent runs, tools, subagent spawns, approvals, and shipping', () => {
		const engine = new OfficeEngine();
		engine.syncRoster([{ id: 'main', name: 'Boss', source: 'cloud' }]);

		engine.handleEvent({
			kind: 'run.started',
			runId: 'r1',
			agentId: 'main',
			text: 'Prepare release notes',
			at: 1000
		});
		const boss = engine.agents.find((a) => a.id === 'main')!;
		expect(boss.mood).toBe('thinking');
		expect(engine.summary().working).toBe(1);

		// Tool use lights up server rack & categorizes tool.
		engine.handleEvent({
			kind: 'tool.started',
			runId: 'r1',
			agentId: 'main',
			tool: 'web_search',
			at: 1100
		});
		expect(boss.mood).toBe('tool');
		expect(boss.toolKind).toBe('web');
		expect(engine.serverPulse).toBeGreaterThan(0);

		engine.handleEvent({
			kind: 'tool.finished',
			runId: 'r1',
			agentId: 'main',
			tool: 'web_search',
			at: 1200
		});
		expect(boss.toolsUsed).toBe(1);

		// Subagent spawn creates a flying courier and activates child agent.
		engine.handleEvent({
			kind: 'spawn.started',
			runId: 'r1',
			agentId: 'main',
			childRunId: 'r2',
			childAgentId: 'writer',
			text: 'Draft changelog',
			at: 1300
		});
		expect(engine.couriers).toHaveLength(1);
		const writer = engine.agents.find((a) => a.id === 'writer')!;
		expect(writer.mood).toBe('thinking');

		// Approval rings the office bell.
		engine.handleEvent({
			kind: 'approval.requested',
			runId: 'r2',
			agentId: 'writer',
			tool: 'write_note',
			at: 1400
		});
		expect(writer.mood).toBe('waiting');
		expect(engine.bellPulse).toBeGreaterThan(0);
		expect(engine.summary().waiting).toBe(1);

		engine.handleEvent({
			kind: 'approval.decided',
			runId: 'r2',
			agentId: 'writer',
			at: 1500
		});
		expect(writer.mood).toBe('thinking');

		// Child finishes and sends courier back; parent finishes and ships!
		engine.handleEvent({
			kind: 'spawn.finished',
			runId: 'r1',
			agentId: 'main',
			childRunId: 'r2',
			childAgentId: 'writer',
			status: 'done',
			at: 1600
		});
		expect(writer.mood).toBe('celebrate');
		expect(writer.runsDone).toBe(1);

		engine.handleEvent({
			kind: 'run.finished',
			runId: 'r1',
			agentId: 'main',
			status: 'done',
			text: 'Release notes ready',
			at: 1700
		});
		expect(boss.mood).toBe('celebrate');
		expect(engine.config.shipped).toBe(1);
		expect(engine.particles.some((p) => p.kind === 'confetti')).toBe(true);

		// Advancing clock settles timed moods and couriers.
		for (let i = 0; i < 60; i++) engine.tick(80);
		expect(engine.couriers).toHaveLength(0);
		expect(boss.mood).toBe('idle');
	});

	it('classifies tools and infers roles accurately', () => {
		expect(classifyTool('run_terminal_command')).toBe('code');
		expect(classifyTool('search_notes')).toBe('notes');
		expect(classifyTool('web_fetch')).toBe('web');
		expect(classifyTool('slack_post')).toBe('app');
		expect(inferRole('Research Bot')).toBe('researcher');
		expect(inferRole('Designer')).toBe('designer');
	});

	it('round-trips company config through Markdown cleanly', () => {
		const cfg = defaultConfig();
		cfg.name = 'ORBIT LABS';
		cfg.tagline = 'Agents shipping overnight';
		cfg.theme = 'cyber';
		cfg.shipped = 17;
		cfg.overrides.main = { hair: 5, glasses: true, shirt: '#38a87c' };

		const md = serializeCompanyMarkdown(cfg);
		const parsed = parseCompanyMarkdown(md);
		expect(parsed.name).toBe('ORBIT LABS');
		expect(parsed.tagline).toBe('Agents shipping overnight');
		expect(parsed.theme).toBe('cyber');
		expect(parsed.shipped).toBe(17);
		expect(parsed.overrides.main).toEqual({ hair: 5, glasses: true, shirt: '#38a87c' });
		expect(parsed.customEmployees).toHaveLength(cfg.customEmployees.length);
	});
});
