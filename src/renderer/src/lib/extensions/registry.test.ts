import { describe, expect, it, vi } from 'vitest';
import type { Component } from 'svelte';
import {
	ExtensionRegistry,
	extensions,
	loadExtState,
	runExtensionHarness,
	saveExtState,
	type DocumentContext,
	type ExtStateStore,
	type ExtensionToolRuntime,
	type MountFn
} from './registry';
import type { ExtRunContext } from '../../../../shared/extApi';
import type { LoopOptions } from '../harness/loop';
import { toolsForRun, type Tool, type ToolDeps } from '../harness/tools';

const component = (() => {}) as unknown as Component<{ document: DocumentContext }>;
const tool = (name: string): Tool => ({
	def: { name, description: name, parameters: { type: 'object', properties: {} } },
	run: async () => 'ok'
});

describe('trusted extension registry', () => {
	it('validates atomically, notifies and disposes once', () => {
		const registry = new ExtensionRegistry();
		const dispose = vi.fn();
		const changed = vi.fn();
		const stop = registry.subscribe(changed);
		const unregister = registry.register({
			id: 'example',
			tabs: [{ id: 'summary', label: 'Summary', component }],
			activate: () => dispose
		});
		expect(() =>
			registry.register({ id: 'second', tabs: [{ id: 'summary', label: 'Other', component }] })
		).toThrow('Duplicate');
		expect(registry.all()).toHaveLength(1);
		unregister();
		unregister();
		stop();
		expect(dispose).toHaveBeenCalledTimes(1);
		expect(changed).toHaveBeenCalledTimes(2);
		expect(registry.all()).toEqual([]);
	});
	it('lists Settings sections and rejects duplicate ids', () => {
		const registry = new ExtensionRegistry();
		const section = (id: string) => ({
			id,
			label: 'Account',
			icon: 'settings' as const,
			desc: 'Plan and billing',
			component: component as unknown as Component
		});
		const unregister = registry.register({ id: 'example', settings: [section('account')] });
		expect(registry.settingsSections().map((s) => s.id)).toEqual(['account']);
		expect(() => registry.register({ id: 'second', settings: [section('account')] })).toThrow(
			'Duplicate settings'
		);
		expect(registry.all()).toHaveLength(1);
		unregister();
		expect(registry.settingsSections()).toEqual([]);
	});
	it('lists primary views and the shell; rejects duplicates, a second shell and "notes"', () => {
		const registry = new ExtensionRegistry();
		const view = (id: string) => ({
			id,
			label: 'Agent',
			icon: 'ai' as const,
			component: component as unknown as Component
		});
		const shell = { labs: () => false, startView: () => 'agent' };
		expect(registry.shell()).toBeUndefined();
		const unregister = registry.register({ id: 'example', views: [view('agent')], shell });
		expect(registry.views().map((v) => v.id)).toEqual(['agent']);
		expect(registry.shell()).toBe(shell);
		expect(() => registry.register({ id: 'second', views: [view('agent')] })).toThrow(
			'Duplicate views'
		);
		expect(() => registry.register({ id: 'third', shell })).toThrow('second extension');
		expect(() => registry.register({ id: 'fourth', views: [view('notes')] })).toThrow('notes');
		expect(registry.all()).toHaveLength(1);
		unregister();
		expect(registry.views()).toEqual([]);
		expect(registry.shell()).toBeUndefined();
	});
	it('accepts mount-based views and settings sections, and rejects both or neither', () => {
		const registry = new ExtensionRegistry();
		const mount: MountFn = () => () => {};
		const svelteComponent = component as unknown as Component;
		const activate = vi.fn();

		const unregister = registry.register({
			id: 'mounted',
			views: [{ id: 'money', label: 'Money', icon: 'ai', mount }],
			settings: [
				{ id: 'money-set', label: 'Money', icon: 'settings', desc: 'Ledger settings', mount }
			]
		});
		expect(registry.views().map((v) => v.id)).toEqual(['money']);
		expect(registry.settingsSections().map((s) => s.id)).toEqual(['money-set']);

		// View with both or neither throws atomically.
		expect(() =>
			registry.register({
				id: 'view-both',
				views: [{ id: 'v1', label: 'V1', icon: 'ai', component: svelteComponent, mount }],
				activate
			})
		).toThrow('component or mount');
		expect(() =>
			registry.register({
				id: 'view-neither',
				views: [{ id: 'v2', label: 'V2', icon: 'ai' }],
				activate
			})
		).toThrow('component or mount');

		// Settings section with both or neither throws atomically.
		expect(() =>
			registry.register({
				id: 'sec-both',
				settings: [
					{
						id: 's1',
						label: 'S1',
						icon: 'settings',
						desc: 'Desc',
						component: svelteComponent,
						mount
					}
				],
				activate
			})
		).toThrow('component or mount');
		expect(() =>
			registry.register({
				id: 'sec-neither',
				settings: [{ id: 's2', label: 'S2', icon: 'settings', desc: 'Desc' }],
				activate
			})
		).toThrow('component or mount');

		expect(activate).not.toHaveBeenCalled();
		expect(registry.all()).toHaveLength(1);
		unregister();
		expect(registry.views()).toEqual([]);
		expect(registry.settingsSections()).toEqual([]);
	});
	it('registers sidePanels with mount or component, rejects duplicates or invalid ones, and cleans up', () => {
		const registry = new ExtensionRegistry();
		const mount: MountFn = () => () => {};
		const svelteComponent = component as unknown as Component;

		const unregister = registry.register({
			id: 'side-demo',
			sidePanels: [{ id: 'office', label: 'Office', icon: 'building', width: 380, mount }]
		});
		expect(registry.sidePanels().map((p) => p.id)).toEqual(['office']);

		expect(() =>
			registry.register({
				id: 'side-dup',
				sidePanels: [{ id: 'office', label: 'Other', icon: 'building', mount }]
			})
		).toThrow('Duplicate sidePanels');
		expect(() =>
			registry.register({
				id: 'side-bad',
				sidePanels: [
					{ id: 'bad', label: 'Bad', icon: 'building', component: svelteComponent, mount }
				]
			})
		).toThrow('component or mount');

		unregister();
		expect(registry.sidePanels()).toEqual([]);
	});
	it('collects ownedFolders across extensions and empties on unregister', () => {
		const registry = new ExtensionRegistry();
		expect(registry.ownedFolders()).toEqual([]);
		let moneyFolders = ['Money'];
		const offA = registry.register({
			id: 'a',
			ownedFolders: () => moneyFolders
		});
		const offB = registry.register({
			id: 'b',
			ownedFolders: () => ['/Work/', '', 'Archive/2026']
		});
		expect(registry.ownedFolders()).toEqual(['Money', 'Work', 'Archive/2026']);

		// Live updates from reactive getters are observed.
		moneyFolders = ['Ledger'];
		expect(registry.ownedFolders()).toEqual(['Ledger', 'Work', 'Archive/2026']);

		offA();
		expect(registry.ownedFolders()).toEqual(['Work', 'Archive/2026']);
		offB();
		expect(registry.ownedFolders()).toEqual([]);
	});
	it("keeps each extension's state in its own entry of the ext key", async () => {
		const state: Record<string, unknown> = {};
		const store = {
			getState: async (key: string) => state[key] ?? null,
			setState: async (key: string, value: unknown) => {
				state[key] = value;
			}
		} as ExtStateStore;
		expect(await loadExtState('a', store)).toBeNull();
		await Promise.all([
			saveExtState('a', { plan: 'pro' }, store),
			saveExtState('b', [1, 2], store)
		]);
		expect(state.ext).toEqual({ a: { plan: 'pro' }, b: [1, 2] });
		await saveExtState('a', { plan: 'free' }, store);
		expect(await loadExtState<{ plan: string }>('a', store)).toEqual({ plan: 'free' });
		expect(await loadExtState('b', store)).toEqual([1, 2]);
		await saveExtState('b', null, store);
		expect(state.ext).toEqual({ a: { plan: 'free' } });
	});
	it('matches custom file types and Markdown flags without executing metadata', () => {
		const registry = new ExtensionRegistry();
		registry.register({
			id: 'example',
			documentTypes: [
				{
					id: 'report',
					matches: (d) => d.id.endsWith('.report') || d.frontmatter.kind === 'report'
				}
			],
			tabs: [{ id: 'review', label: 'Review', component, documentTypes: ['report'] }]
		});
		expect(registry.tabs(registry.document('plain.md', '# Hello'))).toEqual([]);
		expect(registry.tabs(registry.document('x.md', '---\nkind: report\n---\nHello'))).toHaveLength(
			1
		);
		expect(registry.tabs(registry.document('x.report', 'Hello'))).toHaveLength(1);
	});
	it('preserves tools and rejects shadowing', () => {
		const registry = new ExtensionRegistry();
		const host = tool('read_note');
		registry.register({
			id: 'example',
			tools: (builtins) => {
				expect(builtins).toEqual([host]);
				return [tool('example_task')];
			}
		});
		expect(registry.tools([host]).map((t) => t.def.name)).toEqual(['read_note', 'example_task']);
		registry.register({ id: 'collision', tools: () => [tool('read_note')] });
		expect(() => registry.tools([host])).toThrow('Duplicate tool');
	});
	it('forwards ExtensionToolRuntime through tools() and toolsForRun()', async () => {
		const registry = new ExtensionRegistry();
		const seen: string[] = [];
		const makeRuntime = (): ExtensionToolRuntime => ({
			forTool: (name: string): ExtRunContext => {
				seen.push(name);
				return {
					localProvider: true,
					aiReadsEncrypted: false,
					canAccessFolder: () => null,
					markSensitive: () => {},
					propose: async (p) => p.apply()
				};
			}
		});
		registry.register({
			id: 'ext.demo',
			tools: (_hostTools, runtime) => [
				{
					def: { name: 'demo_ping', description: 'Ping', parameters: { type: 'object' } },
					run: async () => (runtime ? String(runtime.forTool('demo_ping').localProvider) : 'none')
				}
			]
		});
		const runtime = makeRuntime();
		const list = registry.tools([], runtime);
		expect(await list[0].run({})).toBe('true');
		expect(seen).toEqual(['demo_ping']);

		const unregister = extensions.register({
			id: 'ext.forwarded',
			tools: (_hostTools, rt) => [
				{
					def: { name: 'forwarded_run', description: 'Run', parameters: { type: 'object' } },
					run: async () => (rt ? `local:${rt.forTool('forwarded_run').localProvider}` : 'missing')
				}
			]
		});
		try {
			const runTools = toolsForRun(null, { profile: { tools: true }, ext: runtime } as ToolDeps);
			const forwarded = runTools.find((t) => t.def.name === 'forwarded_run')!;
			expect(await forwarded.run({})).toBe('local:true');
			expect(seen).toEqual(['demo_ping', 'forwarded_run']);
		} finally {
			unregister();
		}
	});
	it('collects agentDocs across extensions and drops them on unregister', () => {
		const registry = new ExtensionRegistry();
		expect(registry.agentDocs()).toEqual([]);

		let folders: string[] = ['NotesExt'];
		const offA = registry.register({
			id: 'ext.a',
			agentDoc: () => ({
				id: 'a',
				name: 'Ext A',
				folders,
				marker: '<!-- ext-a: 1 -->',
				doc: '# Ext A'
			})
		});
		const offB = registry.register({
			id: 'ext.b',
			agentDoc: () => null
		});
		const offC = registry.register({
			id: 'ext.c',
			agentDoc: () => ({ id: 'c', name: 'Ext C', folders: [], doc: '   ' })
		});

		expect(registry.agentDocs()).toEqual([
			{ id: 'a', name: 'Ext A', folders: ['NotesExt'], marker: '<!-- ext-a: 1 -->', doc: '# Ext A' }
		]);

		folders = ['Renamed'];
		expect(registry.agentDocs()[0].folders).toEqual(['Renamed']);

		offA();
		expect(registry.agentDocs()).toEqual([]);
		offB();
		offC();
	});
	it('lets extensions hold back a sync, a move, paths and images', async () => {
		const r = new ExtensionRegistry();
		const seen: string[] = [];
		r.register({ id: 'plain' });
		expect(await r.noteMoving('a.md', 'b.md')).toBe(true);
		expect(r.imageFolder('x')).toBeUndefined();
		r.register({
			id: 'guard',
			beforeSync: async (quiet) => {
				if (quiet) throw new Error('Not now.');
			},
			noteMoving: async (_from, to) => to !== 'no.md',
			folderMoving: async (from, to) => void seen.push(`${from}>${to}`),
			aiBlocksPath: (p) => p.startsWith('Secret/'),
			imageFolder: (dir) => (dir === 'bad' ? '../out' : '.fr5a/assets/private'),
			folderMenu: () => [{ label: 'Mine', action: () => {} }],
			folderBadge: (p) => (p === 'Secret' ? { icon: 'lock', label: 'Secret' } : undefined)
		});
		await expect(r.beforeSync(true)).rejects.toThrow('Not now.');
		await r.beforeSync(false);
		expect(await r.noteMoving('a.md', 'no.md')).toBe(false);
		await r.folderMoving('a', 'b');
		expect(seen).toEqual(['a>b']);
		expect([r.aiBlocksPath('Secret/a.md'), r.aiBlocksPath('a.md')]).toEqual([true, false]);
		expect(r.imageFolder('x')).toBe('.fr5a/assets/private');
		expect(r.imageFolder('bad')).toBeUndefined();
		expect(r.folderMenu('x').map((i) => i.label)).toEqual(['Mine']);
		expect(r.folderBadge('Secret')?.label).toBe('Secret');
	});
	it('adds extension tasks through existing skill tool restrictions', () => {
		const unregister = extensions.register({
			id: 'test-tools',
			tools: () => [tool('example_task')]
		});
		try {
			const deps = { profile: { tools: true } } as ToolDeps;
			const skill = {
				name: 'task',
				description: '',
				prompt: '',
				provider: '',
				output: 'chat' as const,
				tools: ['example_task']
			};
			expect(toolsForRun(skill, deps).map((t) => t.def.name)).toEqual(['example_task']);
			expect(toolsForRun(skill, { profile: { tools: false } } as ToolDeps)).toEqual([]);
		} finally {
			unregister();
		}
	});
	it('uses a selected server orchestrator and returns to local loop after disposal', async () => {
		const complete = vi.fn(async () => ({
			content: 'hello',
			toolCalls: [],
			finishReason: 'stop',
			usage: null
		}));
		const run = vi.fn(async () => 'max-steps' as const);
		const unregister = extensions.register({
			id: 'test-server',
			harnesses: [{ id: 'server', complete, run, ownsAuthentication: true }]
		});
		const options = {
			profile: { id: 'server', tools: false, contextTokens: 4000 },
			messages: [],
			tools: [],
			maxSteps: 1,
			complete
		} as unknown as LoopOptions;
		expect(await runExtensionHarness(options)).toBe('max-steps');
		expect(run).toHaveBeenCalledWith(options);
		unregister();
		expect(await runExtensionHarness(options)).toBe('done');
		expect(complete).toHaveBeenCalledTimes(1);
	});
});
