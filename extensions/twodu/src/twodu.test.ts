import { describe, expect, it, vi } from 'vitest';
import { callTool, checkConnection, KeyError, mcpUrl } from './client';
import { clock, lineDiff, shownFields, valueText, type Change } from './diff';
import type { ExtensionHost, ExtToolContext } from './host';
import { tools } from './tools';

const conn = { url: 'https://2du.test/mcp', key: 'k' };

function fakeHost(answer: (name: string, args: unknown) => unknown, status = 200) {
	const request = vi.fn(async (req: { body?: string }) => {
		const { method, params } = JSON.parse(req.body!);
		const value = answer(method === 'tools/call' ? params.name : method, params.arguments);
		const result =
			method !== 'tools/call'
				? value
				: value instanceof Error
					? { isError: true, content: [{ text: value.message }] }
					: { content: [{ text: JSON.stringify(value) }] };
		return { status, headers: {}, body: JSON.stringify({ result }) };
	});
	const host = {
		http: { request },
		secrets: { get: async () => 'k', set: async () => {} },
		state: { load: async () => ({ url: conn.url }), save: async () => {} }
	} as unknown as ExtensionHost;
	return { host, request };
}

describe('client', () => {
	it('completes the address', () => {
		expect(mcpUrl('2du.hyp3.cafe')).toBe('https://2du.hyp3.cafe/mcp');
		expect(mcpUrl(' https://a.test/api/mcp ')).toBe('https://a.test/api/mcp');
		expect(() => mcpUrl('https://')).toThrow('2du address');
	});

	it('returns data, the server’s refusal, or a key error', async () => {
		const ok = fakeHost(() => ({ a: 1 }));
		expect(await callTool(ok.host, conn, 'get_focus')).toEqual({ a: 1 });
		const refused = fakeHost(() => new Error('No focus session is running'));
		await expect(callTool(refused.host, conn, 'stop_focus')).rejects.toThrow('No focus session');
		await expect(callTool(fakeHost(() => 0, 401).host, conn, 'x')).rejects.toBeInstanceOf(KeyError);
	});

	it('tells a read-only key from an old server', async () => {
		const list = (...names: string[]) =>
			checkConnection(fakeHost(() => ({ tools: names.map((name) => ({ name })) })).host, conn);
		await expect(list('list_goals', 'update_task', 'start_focus')).resolves.toBeUndefined();
		await expect(list('list_goals')).rejects.toThrow('Read & write');
		await expect(list('list_goals', 'update_task')).rejects.toThrow('too old');
	});
});

describe('diff', () => {
	it('shows removed and added lines with their surroundings', () => {
		expect(lineDiff('a\nb\nc\nd\ne', 'a\nb\nX\nd\ne')).toEqual([
			{ kind: 'skip', text: '…' },
			{ kind: 'same', text: 'b' },
			{ kind: 'del', text: 'c' },
			{ kind: 'add', text: 'X' },
			{ kind: 'same', text: 'd' },
			{ kind: 'skip', text: '…' }
		]);
		expect(lineDiff('', 'new')).toEqual([{ kind: 'add', text: 'new' }]);
	});

	it('names values', () => {
		const names = new Map([['g1', 'Run 10k']]);
		expect(valueText('goal_id', 'g1', names)).toBe('Run 10k');
		expect(valueText('goal_id', null, names)).toBe('none');
		expect(valueText('remind_me', 1, names)).toBe('on');
		expect(valueText('status', 'in_progress', names)).toBe('in progress');
	});

	it('a new record lists only what was filled in', () => {
		const change = {
			action: 'created',
			fields: [
				{ field: 'name', before: null, after: 'x' },
				{ field: 'description', before: null, after: '' },
				{ field: 'importance', before: null, after: 5 }
			]
		} as unknown as Change;
		expect(shownFields(change).map((f) => f.field)).toEqual(['importance']);
	});

	it('counts down to zero', () => {
		expect(clock(25 * 60_000)).toBe('25:00');
		expect(clock(3_900_000)).toBe('1:05:00');
		expect(clock(-5)).toBe('00:00');
	});
});

describe('AI tools', () => {
	const tool = (name: string) => tools.find((t) => t.name === name)!;

	it('a change reaches 2du only after approval', async () => {
		const { host, request } = fakeHost((name) =>
			name === 'list_goals' ? [{ id: 'g', name: 'Run', importance: 5 }] : { ok: true }
		);
		const called = () => request.mock.calls.map(([r]) => JSON.parse(r.body!).params.name as string);
		const propose = vi.fn<ExtToolContext['propose']>(async () => 'Declined');
		const ctx = { propose } as unknown as ExtToolContext;
		const args = { action: 'update_goal', args: { id: 'g', importance: 9 } };
		expect(await tool('twodu_change').run(args, ctx, host)).toBe('Declined');
		expect(called()).toEqual(['list_goals']);
		expect(propose.mock.calls[0][0]).toMatchObject({
			summary: ['Run', 'importance: 9'],
			before: 'importance: 5',
			after: 'importance: 9'
		});
		propose.mockImplementation((p) => p.apply());
		expect(await tool('twodu_change').run(args, ctx, host)).toBe('{"ok":true}');
		expect(called()).toContain('update_goal');
	});

	it('a read cannot be used to change something', async () => {
		const { host, request } = fakeHost(() => ({}));
		const out = await tool('twodu_read').run({ what: 'delete_goal' }, {} as ExtToolContext, host);
		expect(out).toContain('Unknown lookup');
		expect(request).not.toHaveBeenCalled();
	});
});
