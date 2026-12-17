import { describe, expect, it } from 'vitest';
import type { ExtensionHost, ExtToolDef } from '../../../../shared/extApi';
import type { Tool } from '../harness/tools';
import { aiContext, bridgeExtTools, parseNoteList, toolPrefix, validateExtTools } from './extTools';

const tool = (name: string, run: ExtToolDef['run'] = async () => 'ok'): ExtToolDef => ({
	name,
	description: 'd',
	parameters: { type: 'object', properties: {} },
	run
});

const host = {} as ExtensionHost;
const runtime = {
	forTool: (name: string) => ({
		localProvider: false,
		aiReadsEncrypted: false,
		canAccessFolder: () => null,
		markSensitive: () => {},
		propose: async () => `asked for ${name}`
	})
};
const base = { host, runtime };

/** Host tools over a fixed set of readable notes, recording what was read. */
function hostTools(readable: Record<string, string>, reads: string[] = []): Tool[] {
	return [
		{
			def: { name: 'list_notes', description: '', parameters: {} },
			run: async (a) => {
				const folder = String(a.folder ?? '');
				const rows = Object.keys(readable)
					.filter((id) => !folder || id.startsWith(`${folder}/`))
					.map((id) => `- ${id} — ${id.split('/').pop()}`);
				return rows.length ? rows.join('\n') : 'No notes.';
			}
		},
		{
			def: { name: 'read_note', description: '', parameters: {} },
			run: async (a) => {
				reads.push(String(a.id));
				return readable[String(a.id)] ?? 'nope';
			}
		}
	];
}

describe('extension AI tools', () => {
	it('names tools under the extension id', () => {
		expect(toolPrefix('my-ext')).toBe('my_ext_');
		expect(validateExtTools([tool('money_add')], 'money')).toHaveLength(1);
		expect(() => validateExtTools([tool('read_note')], 'money')).toThrow(/money_<name>/);
		expect(() => validateExtTools([tool('money_')], 'money')).toThrow();
		expect(() => validateExtTools([tool('money_a'), tool('money_a')], 'money')).toThrow(
			/Duplicate/
		);
		expect(() => validateExtTools([{ name: 'money_x' }], 'money')).toThrow(/Invalid/);
		expect(() => validateExtTools('x', 'money')).toThrow(/array/);
	});

	it('parses list_notes rows inside a folder', () => {
		const text = '- Money/A/log-1.md — Money log · A\n- Money/AB/log.md — x\n- Other.md — y';
		expect(parseNoteList(text, 'Money/A')).toEqual(['Money/A/log-1.md']);
		expect(parseNoteList('No notes.', 'Money')).toEqual([]);
		expect(parseNoteList('- a — b.md — c', '')).toEqual(['a — b.md']);
	});

	it('reads only what the chat may read, through read_note', async () => {
		const reads: string[] = [];
		const ai = aiContext(hostTools({ 'Money/P/log-1.md': 'LOG' }, reads));
		expect(await ai.readable('/Money/P/')).toEqual(['Money/P/log-1.md']);
		expect(await ai.read('Money/P/log-1.md')).toBe('LOG');
		expect(await ai.read('Money/Hidden/log-1.md')).toBeNull();
		expect(reads).toEqual(['Money/P/log-1.md']);
		expect(await aiContext([]).read('x.md')).toBeNull();
	});

	it('bridges runs and turns errors into text for the model', async () => {
		const [ok, bad] = bridgeExtTools(
			[
				tool('money_ok', async (a, ai) => `${String(a.x)}:${(await ai.readable('')).length}`),
				tool('money_bad', async () => {
					throw new Error('boom');
				})
			],
			hostTools({ 'n.md': '' }),
			base
		);
		expect(ok.def.name).toBe('money_ok');
		expect(await ok.run({ x: 1 })).toBe('1:1');
		expect(await bad.run({})).toBe('money_bad failed: boom');
		expect(bridgeExtTools([], [], base)).toEqual([]);
	});

	it('hands a tool the run context, the chat context and its host', async () => {
		const [t] = bridgeExtTools(
			[
				tool(
					'money_x',
					async (_a, ctx, h) =>
						`${await ctx.propose({ label: '', apply: async () => '' })} ${ctx.access} ${h === host}`
				)
			],
			[],
			base
		);
		expect(await t.run({})).toBe('asked for money_x all true');
		const [none] = bridgeExtTools([tool('money_x')], [], { host });
		expect(await none.run({})).toBe('Extension tool runtime is unavailable.');
	});

	it('offers only read tools when read only, none when off, plus a docs tool', async () => {
		const defs: ExtToolDef[] = [{ ...tool('money_look'), access: 'read' }, tool('money_change')];
		const names = (t: Tool[]) => t.map((x) => x.def.name);
		const docs = async (ai: { access: string }) => `docs:${ai.access}`;
		const all = bridgeExtTools(defs, [], { ...base, docs, prefix: 'money_' });
		expect(names(all)).toEqual(['money_docs', 'money_look', 'money_change']);
		expect(await all[0].run({})).toBe('docs:all');
		const read = bridgeExtTools(defs, [], { ...base, access: 'read', docs, prefix: 'money_' });
		expect(names(read)).toEqual(['money_docs', 'money_look']);
		expect(await read[0].run({})).toMatch(/^docs:read\n\nThe user set .* read only/);
		expect(bridgeExtTools(defs, [], { ...base, access: 'none', docs, prefix: 'money_' })).toEqual(
			[]
		);
		expect(() => validateExtTools([tool('money_docs')], 'money')).toThrow(/docs/);
		expect(() => validateExtTools([{ ...tool('money_x'), access: 'all' }], 'money')).toThrow(
			/access/
		);
	});

	it('keeps a view only when the extension draws that kind, namespaced', async () => {
		const views = { bars: () => () => {} };
		const [t] = bridgeExtTools(
			[tool('money_c', async (a) => ({ text: 'T', view: { kind: String(a.k), data: { n: 1 } } }))],
			[],
			{ ...base, views, viewPrefix: 'ext.money' }
		);
		expect(await t.runWithView?.({ k: 'bars' })).toEqual({
			text: 'T',
			view: { kind: 'ext.money.bars', data: { n: 1 } }
		});
		expect(await t.runWithView?.({ k: 'pie' })).toEqual({ text: 'T' });
		expect(await t.run({ k: 'bars' })).toBe('T');
	});
});
