import { describe, expect, it } from 'vitest';
import {
	MAX_DESKS,
	OfficeEngine,
	classifyTool,
	defaultConfig,
	parseCompanyMarkdown,
	serializeCompanyMarkdown
} from './engine';
import {
	agentProfileFileName,
	extractInlineBlueprint,
	formatInlineSnippet,
	inferBlueprint,
	parseAgentProfileMarkdown,
	resolveAgentBlueprint,
	serializeAgentProfileMarkdown
} from './profile';

describe('Pixel HQ OfficeEngine & Visual Blueprints', () => {
	it('starts completely empty with zero fake agents when no real host agents exist', () => {
		const engine = new OfficeEngine();
		expect(engine.agents).toEqual([]);
		expect(engine.summary()).toEqual({ working: 0, waiting: 0, total: 0 });

		// Demo triggers are safe no-ops when HQ is empty (never spawn fake crew).
		const queued: (() => void)[] = [];
		engine.scheduleDemo('party', (fn) => queued.push(fn));
		expect(queued).toHaveLength(0);
		expect(engine.agents).toEqual([]);
	});

	it('ignores legacy v1 customEmployees when loading older company.md files', () => {
		const legacyMd = `<!-- fr5a-pixel-hq: 1 -->
# OLD CO

\`\`\`json
{
  "name": "OLD CO",
  "theme": "loft",
  "skyMode": "day",
  "shipped": 4,
  "customEmployees": [
    { "id": "custom-lead", "name": "Chief", "role": "lead", "hair": 0, "shirt": "#4e79e8", "skin": "#f2bd94", "glasses": true }
  ],
  "overrides": {
    "main": { "role": "coder", "shirt": "#38a87c", "hair": 5, "glasses": true }
  }
}
\`\`\`
`;
		const parsed = parseCompanyMarkdown(legacyMd);
		expect(parsed.name).toBe('OLD CO');
		expect(parsed.shipped).toBe(4);
		expect(parsed.overrides.main).toEqual({
			archetype: 'coder',
			outfitColor: '#38a87c',
			headwear: 'headset',
			glasses: true
		});

		const engine = new OfficeEngine(parsed);
		expect(engine.agents).toEqual([]);
	});

	it('infers rich role-authentic visuals including cyber security (general, red-team, blue-team) from job & instructions', () => {
		const cyber = inferBlueprint({
			id: 'sec-1',
			name: 'Cipher',
			role: 'Cybersecurity specialist',
			instructions: 'Audit vulnerabilities, inspect CVEs, harden endpoints.',
			source: 'cloud'
		});
		expect(cyber.archetype).toBe('security');
		expect(cyber.badge).toBe('CYBER SEC');
		expect(cyber.headwear).toBe('hood');
		expect(cyber.visor).toBe(true);
		expect(cyber.desk).toBe('stealth');
		expect(cyber.monitors).toBe('triple');
		expect(cyber.screen).toBe('matrix');
		expect(cyber.props).toContain('shield');

		const redTeam = inferBlueprint({
			id: 'rt',
			name: 'Phantom',
			role: 'Offensive pentest agent',
			instructions: 'Run red team exploit checks and CTF recon.',
			source: 'cloud'
		});
		expect(redTeam.archetype).toBe('security');
		expect(redTeam.badge).toBe('RED TEAM');
		expect(redTeam.aura).toBe('crimson');
		expect(redTeam.props).toContain('skull');

		const blueTeam = inferBlueprint({
			id: 'bt',
			name: 'Aegis',
			role: 'SOC defender',
			instructions: 'Monitor SIEM alerts and firewall rules for blue team defense.',
			source: 'cloud'
		});
		expect(blueTeam.archetype).toBe('security');
		expect(blueTeam.badge).toBe('BLUE TEAM');
		expect(blueTeam.screen).toBe('radar');

		const videoMaker = inferBlueprint({
			id: 'vid',
			name: 'Reel',
			role: 'Creates short clips',
			apps: ['vido'],
			source: 'cloud'
		});
		expect(videoMaker.archetype).toBe('designer');
		expect(videoMaker.badge).toBe('VIDEO');
		expect(videoMaker.props).toContain('camera');
	});

	it('parses inline code blueprints in AGENT.md instructions and self-written agent profile notes', () => {
		const inlineInstructions = `
You are a stealth incident responder.

\`\`\`pixel-hq
{
  "archetype": "security",
  "badge": "ZERO DAY",
  "headwear": "visor",
  "monitors": "triple",
  "screen": "radar",
  "props": ["skull", "shield", "lock"],
  "accent": "#ff4d6d",
  "emblem": [
    "..####..",
    ".######.",
    "##1##1##",
    "########",
    ".######.",
    "..#..#..",
    "..####..",
    "........"
  ]
}
\`\`\`
`;
		const inline = extractInlineBlueprint(inlineInstructions);
		expect(inline?.badge).toBe('ZERO DAY');
		expect(inline?.emblem).toHaveLength(8);

		const info = {
			id: 'ghost',
			name: 'Ghost',
			role: 'Helper',
			instructions: inlineInstructions,
			source: 'cloud' as const
		};

		const fromInstructions = resolveAgentBlueprint(info);
		expect(fromInstructions.source).toBe('instructions');
		expect(fromInstructions.blueprint.badge).toBe('ZERO DAY');
		expect(fromInstructions.blueprint.emblem?.[0]).toBe('..####..');

		// Comment syntax also works cleanly.
		const commentSnippet = formatInlineSnippet({
			archetype: 'data',
			badge: 'ALPHA',
			monitors: 'triple'
		});
		expect(extractInlineBlueprint(`Notes\n${commentSnippet}`)).toEqual({
			archetype: 'data',
			badge: 'ALPHA',
			monitors: 'triple'
		});

		// Per-agent self-written markdown file (`PixelHQ/agents/ghost.md`) overrides inline code.
		const md = serializeAgentProfileMarkdown('ghost', 'Ghost', {
			badge: 'SELF MADE',
			accent: '#22d3ee',
			props: ['radar', 'terminal']
		});
		const filePatch = parseAgentProfileMarkdown(md);
		const fromFile = resolveAgentBlueprint(info, filePatch);
		expect(fromFile.source).toBe('file');
		expect(fromFile.blueprint.badge).toBe('SELF MADE');
		expect(fromFile.blueprint.accent).toBe('#22d3ee');
		expect(agentProfileFileName('local:OpenAI / Dev')).toBe('local-openai-dev.md');
	});

	it('syncs ONLY real host roster agents, preserves desk continuity, and handles removals', () => {
		const engine = new OfficeEngine();
		engine.syncRoster([
			{ id: 'main', name: 'fr5a', role: 'Lead orchestrator', source: 'cloud' },
			{
				id: 'cyber-sec',
				name: 'Cipher',
				role: 'Cybersecurity auditor',
				instructions: 'Harden servers and scan for CVEs',
				source: 'cloud'
			}
		]);
		expect(engine.agents).toHaveLength(2);
		expect(engine.agents[0].blueprint.archetype).toBe('lead');
		expect(engine.agents[1].blueprint.archetype).toBe('security');
		const firstDesk = engine.agents[0].deskIndex;

		engine.syncRoster([
			{ id: 'main', name: 'fr5a', role: 'Lead orchestrator', source: 'cloud' },
			{ id: 'cyber-sec', name: 'Cipher', role: 'Cybersecurity auditor', source: 'cloud' },
			{ id: 'scout', name: 'Web Scout', role: 'Researcher', source: 'cloud' }
		]);
		expect(engine.agents.find((a) => a.id === 'main')?.deskIndex).toBe(firstDesk);
		expect(engine.agents.find((a) => a.id === 'scout')?.blueprint.archetype).toBe('researcher');

		// Removing all agents from host roster empties HQ completely.
		engine.syncRoster([]);
		expect(engine.agents).toEqual([]);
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
			tool: 'nmap_scan',
			at: 1100
		});
		expect(boss.mood).toBe('tool');
		expect(boss.toolKind).toBe('security');
		expect(engine.serverPulse).toBeGreaterThan(0);

		engine.handleEvent({
			kind: 'tool.finished',
			runId: 'r1',
			agentId: 'main',
			tool: 'nmap_scan',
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

	it('scales beyond MAX_DESKS via lounge overflow without dropping real agents and supports interactive controls', () => {
		const engine = new OfficeEngine();
		const roster = Array.from({ length: MAX_DESKS + 2 }, (_, i) => ({
			id: `agent-${i}`,
			name: `Agent ${i}`,
			role: i === 0 ? 'Cybersecurity engineer' : 'Software developer',
			source: 'cloud' as const
		}));
		engine.syncRoster(roster);
		expect(engine.agents).toHaveLength(MAX_DESKS + 2);
		expect(engine.agents.filter((a) => a.deskIndex >= 0)).toHaveLength(MAX_DESKS);
		expect(engine.agents.filter((a) => a.deskIndex === -1)).toHaveLength(2);

		const queued: (() => void)[] = [];
		engine.scheduleDemo('party', (fn) => queued.push(fn));
		for (const fn of queued) fn();
		expect(engine.config.shipped).toBe(0);
		expect(engine.activity.every((a) => a.simulated)).toBe(true);

		const target = engine.agents[0];
		target.mood = 'idle';
		target.activeRuns = [];
		expect(engine.sendForCoffee(target.id)).not.toBeNull();
		expect(target.waypoints.length).toBeGreaterThanOrEqual(2);
		engine.petCat();
		expect(engine.particles.some((p) => p.kind === 'heart')).toBe(true);
	});

	it('classifies tools accurately including security tools', () => {
		expect(classifyTool('nmap_port_scan')).toBe('security');
		expect(classifyTool('audit_firewall')).toBe('security');
		expect(classifyTool('run_terminal_command')).toBe('code');
		expect(classifyTool('search_notes')).toBe('notes');
		expect(classifyTool('web_fetch')).toBe('web');
		expect(classifyTool('slack_post')).toBe('app');
	});

	it('round-trips company config and blueprint overrides through Markdown cleanly', () => {
		const cfg = defaultConfig();
		cfg.name = 'ZERO TRUST HQ';
		cfg.tagline = 'Agents guarding the perimeter';
		cfg.theme = 'cyber';
		cfg.skyMode = 'night';
		cfg.shipped = 17;
		cfg.overrides.cipher = {
			archetype: 'security',
			badge: 'RED TEAM',
			headwear: 'hood',
			visor: true,
			monitors: 'triple',
			screen: 'matrix',
			props: ['skull', 'radar'],
			accent: '#ff4d6d'
		};

		const md = serializeCompanyMarkdown(cfg);
		const parsed = parseCompanyMarkdown(md);
		expect(parsed.name).toBe('ZERO TRUST HQ');
		expect(parsed.tagline).toBe('Agents guarding the perimeter');
		expect(parsed.theme).toBe('cyber');
		expect(parsed.skyMode).toBe('night');
		expect(parsed.shipped).toBe(17);
		expect(parsed.overrides.cipher).toEqual(cfg.overrides.cipher);
	});
});
