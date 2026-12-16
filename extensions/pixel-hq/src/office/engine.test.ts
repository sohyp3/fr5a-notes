import { describe, expect, it } from 'vitest';
import {
	MAX_DESKS,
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

		for (let i = 0; i < 60; i++) engine.tick(80);
		expect(engine.couriers).toHaveLength(0);
		expect(boss.mood).toBe('idle');
	});

	it('avoids double-counting child runs and preserves child task text across Pro spawn + run lifecycle', () => {
		const engine = new OfficeEngine();
		engine.syncRoster([{ id: 'main', name: 'fr5a', source: 'cloud' }]);

		engine.handleEvent({
			kind: 'run.started',
			runId: 'root',
			agentId: 'main',
			text: 'Launch brief',
			at: 1000
		});
		engine.handleEvent({
			kind: 'spawn.started',
			runId: 'root',
			agentId: 'main',
			childRunId: 'c1',
			childAgentId: 'research',
			text: 'Check pricing',
			at: 1100
		});
		// Follow-up run.started on child run without text should not clobber taskText.
		engine.handleEvent({
			kind: 'run.started',
			runId: 'c1',
			parentRunId: 'root',
			agentId: 'research',
			agentName: 'Research',
			at: 1150
		});
		const scout = engine.agents.find((a) => a.id === 'research')!;
		expect(scout.taskText).toBe('Check pricing');
		expect(scout.name).toBe('Research');

		// Both run.finished and spawn.finished arrive for c1; should count once and not inflate shipped.
		engine.handleEvent({
			kind: 'run.finished',
			runId: 'c1',
			parentRunId: 'root',
			agentId: 'research',
			status: 'done',
			at: 1400
		});
		engine.handleEvent({
			kind: 'spawn.finished',
			runId: 'root',
			agentId: 'main',
			childRunId: 'c1',
			childAgentId: 'research',
			status: 'done',
			at: 1450
		});
		expect(scout.runsDone).toBe(1);
		expect(engine.config.shipped).toBe(0);

		engine.handleEvent({
			kind: 'run.finished',
			runId: 'root',
			agentId: 'main',
			status: 'done',
			at: 1600
		});
		expect(engine.config.shipped).toBe(1);
	});

	it('does not inflate persisted shipped count during simulated demos and enforces desk cap', () => {
		const engine = new OfficeEngine();
		const queued: (() => void)[] = [];
		engine.scheduleDemo('party', (fn) => queued.push(fn));
		for (const fn of queued) fn();
		expect(engine.config.shipped).toBe(0);
		expect(engine.activity.every((a) => a.simulated)).toBe(true);

		// Hiring respects MAX_DESKS.
		while (engine.agents.length < MAX_DESKS) {
			expect(engine.addCustomEmployee(`Dev ${engine.agents.length}`, 'coder')).not.toBeNull();
		}
		expect(engine.canHire()).toBe(false);
		expect(engine.addCustomEmployee('Overflow', 'ops')).toBeNull();

		// Interactive coffee break routes through waypoints, cat purrs with hearts.
		const target = engine.agents[0];
		target.mood = 'idle';
		target.activeRuns = [];
		expect(engine.sendForCoffee(target.id)).not.toBeNull();
		expect(target.waypoints.length).toBeGreaterThanOrEqual(2);
		engine.petCat();
		expect(engine.particles.some((p) => p.kind === 'heart')).toBe(true);
	});

	it('classifies tools and infers roles accurately', () => {
		expect(classifyTool('run_terminal_command')).toBe('code');
		expect(classifyTool('search_notes')).toBe('notes');
		expect(classifyTool('web_fetch')).toBe('web');
		expect(classifyTool('slack_post')).toBe('app');
		expect(inferRole('Research Bot')).toBe('researcher');
		expect(inferRole('Designer')).toBe('designer');
	});

	it('round-trips company config including skyMode through Markdown cleanly', () => {
		const cfg = defaultConfig();
		cfg.name = 'ORBIT LABS';
		cfg.tagline = 'Agents shipping overnight';
		cfg.theme = 'cyber';
		cfg.skyMode = 'day';
		cfg.shipped = 17;
		cfg.overrides.main = { hair: 5, glasses: true, shirt: '#38a87c' };

		const md = serializeCompanyMarkdown(cfg);
		const parsed = parseCompanyMarkdown(md);
		expect(parsed.name).toBe('ORBIT LABS');
		expect(parsed.tagline).toBe('Agents shipping overnight');
		expect(parsed.theme).toBe('cyber');
		expect(parsed.skyMode).toBe('day');
		expect(parsed.shipped).toBe(17);
		expect(parsed.overrides.main).toEqual({ hair: 5, glasses: true, shirt: '#38a87c' });
		expect(parsed.customEmployees).toHaveLength(cfg.customEmployees.length);
	});
});
