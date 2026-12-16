import { beforeEach, describe, expect, it, vi } from 'vitest';
import { agentFeed } from './agentFeed';

describe('agentFeed', () => {
	beforeEach(() => {
		agentFeed.reset();
	});

	it('merges rosters across sources with cloud agents first and clears cleanly', () => {
		const snapshots: string[][] = [];
		const off = agentFeed.onRoster((list) =>
			snapshots.push(list.map((a) => `${a.source}:${a.id}`))
		);

		agentFeed.setRoster('local', [{ id: 'local:openai', name: 'OpenAI', source: 'local' }]);
		agentFeed.setRoster('cloud', [
			{ id: 'main', name: 'Main', source: 'cloud' },
			{ id: 'coder', name: 'Coder', role: 'Writes code', source: 'cloud' }
		]);

		expect(agentFeed.list().map((a) => a.id)).toEqual(['main', 'coder', 'local:openai']);
		expect(snapshots).toEqual([
			['local:local:openai'],
			['cloud:main', 'cloud:coder', 'local:local:openai']
		]);

		agentFeed.clearRoster('cloud');
		expect(agentFeed.list().map((a) => a.id)).toEqual(['local:openai']);
		off();
	});

	it('broadcasts live events, keeps bounded recent history, and isolates throwing subscribers', () => {
		const received: string[] = [];
		const bad = vi.fn(() => {
			throw new Error('boom');
		});
		const offBad = agentFeed.onEvent(bad);
		const offGood = agentFeed.onEvent((e) => received.push(`${e.kind}:${e.agentId}`));

		agentFeed.emit({
			kind: 'run.started',
			runId: 'r1',
			agentId: 'main',
			at: 1000
		});
		agentFeed.emit({
			kind: 'tool.started',
			runId: 'r1',
			agentId: 'main',
			tool: 'read_note',
			at: 1100
		});

		expect(bad).toHaveBeenCalledTimes(2);
		expect(received).toEqual(['run.started:main', 'tool.started:main']);
		expect(agentFeed.recentEvents()).toHaveLength(2);

		for (let i = 0; i < 100; i++) {
			agentFeed.emit({ kind: 'text.delta', runId: 'r1', agentId: 'main', at: 2000 + i });
		}
		expect(agentFeed.recentEvents().length).toBeLessThanOrEqual(80);

		offBad();
		offGood();
	});
});
