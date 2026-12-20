import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Vitest does not compile Svelte 5 runes in `.svelte.ts` files; stub them before module evaluation.
const mocks = vi.hoisted(() => {
	const state = Object.assign(<T>(value: T) => value, {
		raw: <T>(value: T) => value,
		snapshot: <T>(value: T) => value
	});
	const effect = Object.assign((fn: () => void) => fn(), {
		root: (fn: () => void) => {
			fn();
			return () => {};
		}
	});
	(globalThis as Record<string, unknown>).$state = state;
	(globalThis as Record<string, unknown>).$effect = effect;

	const platform = {
		platform: 'linux',
		readNote: vi.fn(async () => ''),
		writeNote: vi.fn(async () => {}),
		createNote: vi.fn(async (title: string, folder = '') => ({
			id: folder ? `${folder}/${title}.md` : `${title}.md`,
			absPath: '',
			title,
			snippet: '',
			mtime: 1,
			tags: [],
			pinned: false,
			locked: false,
			aiLocal: false,
			encrypted: false
		})),
		createFolder: vi.fn(async () => ''),
		httpFetch: vi.fn(async () => ({ status: 200, headers: {}, body: '' })),
		getSecret: vi.fn(async () => null),
		setSecret: vi.fn(async () => {}),
		getState: vi.fn(async () => null),
		setState: vi.fn(async () => {}),
		readMeta: vi.fn<(rel: string) => Promise<string | null>>(async () => null),
		writeMeta: vi.fn<(rel: string, content: string) => Promise<void>>(async () => {}),
		deleteMeta: vi.fn<(rel: string) => Promise<void>>(async () => {}),
		listExtensions: vi.fn<() => Promise<unknown[]>>(async () => []),
		installExtension: vi.fn(),
		removeExtension: vi.fn(async () => {}),
		extensionFileUrl: vi.fn(async (id: string, file: string) => `fr5a://ext/${id}/${file}`)
	};

	const dismissers: (() => boolean | void)[] = [];
	const app = {
		workspace: null as string | null,
		notes: [] as {
			id: string;
			title: string;
			mtime: number;
			encrypted: boolean;
			aiLocal: boolean;
		}[],
		activeId: null as string | null,
		draft: false,
		layout: 'desktop' as 'phone' | 'tablet' | 'desktop',
		touch: false,
		view: 'editor' as 'editor' | 'settings' | 'changes' | 'graph',
		primaryView: 'notes',
		activeView: undefined as { id: string } | undefined,
		sidePanelId: null as string | null,
		get activeSidePanel(): { id: string } | undefined {
			return this.sidePanelId ? { id: this.sidePanelId } : undefined;
		},
		sidePanels: [] as { id: string }[],
		labs: true,
		settings: { encryption: false },
		vault: null as null | {
			hasKey: boolean;
			unlocked: boolean;
			encrypt(s: string): Promise<string>;
		},
		replaceActiveContent: vi.fn(),
		refresh: vi.fn(async () => {}),
		folderExists: vi.fn(() => false),
		folderEncrypted: vi.fn(() => false),
		sealsNew: vi.fn(() => false),
		setFolderEncrypted: vi.fn(async () => true),
		hideFolderFromAi: vi.fn(async () => true),
		unhideFolderFromAi: vi.fn(async () => {}),
		aiHideBlocked: vi.fn(() => null as string | null),
		ensureUnlocked: vi.fn(async () => true),
		notify: vi.fn(),
		confirm: vi.fn(async () => true),
		prompt: vi.fn(async () => 'typed'),
		setPrimaryView: vi.fn(),
		openSidePanel: vi.fn((id: string) => {
			app.sidePanelId = id;
		}),
		closeSidePanel: vi.fn(() => {
			app.sidePanelId = null;
		}),
		onRefreshed: vi.fn(() => () => {}),
		onDismiss: vi.fn((cb: () => boolean | void) => {
			dismissers.push(cb);
			return () => {
				const i = dismissers.indexOf(cb);
				if (i >= 0) dismissers.splice(i, 1);
			};
		}),
		dismissers
	};

	const aiConfig = { localOnlyFolders: [] as string[] };
	return { platform, app, aiConfig };
});

vi.mock('../icons', () => ({
	ICONS: { ai: {}, settings: {}, puzzle: {}, folder: {}, building: {}, flame: {} }
}));
vi.mock('../platform', () => ({
	platform: mocks.platform,
	hostPlatform: mocks.platform,
	isMobile: false
}));
vi.mock('../stores/app.svelte', () => ({
	getAppState: () => mocks.app
}));
vi.mock('../harness/config.svelte', () => ({
	getAiSettings: () => ({ config: mocks.aiConfig })
}));

import {
	EXT_API,
	type ExtManifest,
	type ExtRunContext,
	type ExtensionHost,
	type InstalledExt
} from '../../../../shared/extApi';
import { reviewProposal, type Approval, type ChangeHost } from '../harness/approval';
import { parseFrontmatter } from '../harness/frontmatter';
import { ExtensionRegistry, extensions, type ExtensionToolRuntime } from './registry';
import { agentFeed } from './agentFeed';
import {
	createHost,
	formatAgentDocFile,
	installedAgentDocs,
	installedExtensions,
	installNow,
	loadAllInstalled,
	loadErrors,
	onInstalledChanged,
	reload,
	resolveExtIcon,
	runScript,
	setEnabled,
	toAppExtension,
	turnedOff,
	uninstall,
	type InstalledExtEvent
} from './installed.svelte';

const manifest: ExtManifest = {
	id: 'money',
	name: 'Money',
	version: '1.0.0',
	api: EXT_API,
	main: 'main.js'
};

interface FakeScriptEl {
	src: string;
	async: boolean;
	onload: (() => void) | null;
	onerror: (() => void) | null;
	removed: boolean;
	remove(): void;
}

function mockDocument(onAppend: (el: FakeScriptEl) => void) {
	const scripts: FakeScriptEl[] = [];
	const doc = {
		createElement: vi.fn(() => {
			const el: FakeScriptEl = {
				src: '',
				async: true,
				onload: null,
				onerror: null,
				removed: false,
				remove() {
					el.removed = true;
				}
			};
			scripts.push(el);
			return el;
		}),
		head: {
			appendChild: vi.fn((el: FakeScriptEl) => {
				onAppend(el);
				return el;
			})
		}
	};
	vi.stubGlobal('document', doc);
	return { doc, scripts };
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.app.workspace = null;
	mocks.app.notes = [];
	mocks.platform.readMeta.mockResolvedValue(null);
	mocks.platform.writeMeta.mockResolvedValue(undefined);
	mocks.platform.deleteMeta.mockResolvedValue(undefined);
	mocks.app.activeId = null;
	mocks.app.draft = false;
	mocks.app.view = 'editor';
	mocks.app.primaryView = 'notes';
	mocks.app.activeView = undefined;
	mocks.app.vault = null;
	mocks.app.dismissers.length = 0;
	mocks.app.folderEncrypted.mockReturnValue(false);
	mocks.app.folderExists.mockReturnValue(false);
	mocks.aiConfig.localOnlyFolders = [];
	for (const key of Object.keys(loadErrors)) delete loadErrors[key];
});

afterEach(() => {
	vi.unstubAllGlobals();
	// Re-restore rune stubs after unstubAllGlobals.
	(globalThis as Record<string, unknown>).$state = Object.assign(<T>(v: T) => v, {
		raw: <T>(v: T) => v
	});
	(globalThis as Record<string, unknown>).$effect = Object.assign((fn: () => void) => fn(), {
		root: (fn: () => void) => {
			fn();
			return () => {};
		}
	});
});

describe('resolveExtIcon', () => {
	it('keeps known host icon names and falls back to puzzle for unknown or prototype keys', () => {
		expect(resolveExtIcon('ai')).toBe('ai');
		expect(resolveExtIcon('settings')).toBe('settings');
		expect(resolveExtIcon('unknown-icon')).toBe('puzzle');
		expect(resolveExtIcon('')).toBe('puzzle');
		expect(resolveExtIcon('toString')).toBe('puzzle');
		expect(resolveExtIcon('__proto__')).toBe('puzzle');
	});
});

describe('toAppExtension', () => {
	it('namespaces extension, view and settings ids, maps icons, and wraps mount/activate cleanup', () => {
		const host = {} as ExtensionHost;
		const viewMount = vi.fn(() => () => {});
		const settingsMount = vi.fn(() => () => {});
		const extCleanup = vi.fn();
		const hostDispose = vi.fn();
		const activate = vi.fn(() => extCleanup);

		const appExt = toAppExtension(
			manifest,
			{
				views: [{ id: 'home', label: 'Money', icon: 'not-real', mount: viewMount }],
				settings: [
					{ id: 'prefs', label: 'Money', icon: 'settings', desc: 'Books', mount: settingsMount }
				],
				activate
			},
			host,
			() => ['Money'],
			hostDispose
		);

		expect(appExt.id).toBe('ext.money');
		expect(appExt.views).toHaveLength(1);
		expect(appExt.views![0]).toMatchObject({
			id: 'ext.money.home',
			label: 'Money',
			icon: 'puzzle'
		});
		expect(appExt.settings).toHaveLength(1);
		expect(appExt.settings![0]).toMatchObject({
			id: 'ext.money.prefs',
			label: 'Money',
			icon: 'settings',
			desc: 'Books'
		});
		expect(appExt.ownedFolders?.()).toEqual(['Money']);

		const fakeEl = {} as HTMLElement;
		appExt.views![0].mount!(fakeEl);
		expect(viewMount).toHaveBeenCalledWith(fakeEl, host);
		appExt.settings![0].mount!(fakeEl);
		expect(settingsMount).toHaveBeenCalledWith(fakeEl, host);

		const stop = appExt.activate!() as () => void;
		expect(activate).toHaveBeenCalledWith(host);
		stop();
		expect(extCleanup).toHaveBeenCalledTimes(1);
		expect(hostDispose).toHaveBeenCalledTimes(1);
	});

	it('disposes the host even if activate() throws', () => {
		const hostDispose = vi.fn();
		const appExt = toAppExtension(
			manifest,
			{
				activate() {
					throw new Error('init failed');
				}
			},
			{} as ExtensionHost,
			() => [],
			hostDispose
		);
		expect(() => appExt.activate!()).toThrow('init failed');
		expect(hostDispose).toHaveBeenCalledTimes(1);
	});

	it('enforces <extId>_ tool prefix (hyphens as underscores) and bridges tools, modes, and agentDoc', async () => {
		const hyphenManifest: ExtManifest = {
			id: 'my-ledger',
			name: 'My Ledger',
			version: '1.0.0',
			api: EXT_API,
			main: 'main.js',
			agent: {
				doc: '  # Ledger Guide\n\nUse tools only.  ',
				folders: ['Ledger'],
				marker: '<!-- ledger: 1 -->'
			}
		};
		const host = { extId: 'my-ledger' } as ExtensionHost;

		// Wrong prefixes and duplicate names are rejected.
		expect(() =>
			toAppExtension(
				hyphenManifest,
				{
					tools: [
						{
							name: 'read_note',
							description: 'Shadow',
							parameters: { type: 'object' },
							run: async () => 'no'
						}
					]
				},
				host
			)
		).toThrow(/must be named my_ledger_<name>/);

		expect(() =>
			toAppExtension(
				hyphenManifest,
				{
					tools: [
						{
							name: 'my-ledger_add',
							description: 'Hyphen prefix not allowed',
							parameters: { type: 'object' },
							run: async () => 'no'
						}
					]
				},
				host
			)
		).toThrow(/must be named my_ledger_<name>/);

		expect(() =>
			toAppExtension(
				hyphenManifest,
				{
					tools: [
						{
							name: 'my_ledger_add',
							description: 'First',
							parameters: { type: 'object' },
							run: async () => '1'
						},
						{
							name: 'my_ledger_add',
							description: 'Dup',
							parameters: { type: 'object' },
							run: async () => '2'
						}
					]
				},
				host
			)
		).toThrow(/Duplicate extension tool/);

		let owned: string[] = [];
		const seenHosts: ExtensionHost[] = [];
		const appExt = toAppExtension(
			hyphenManifest,
			{
				tools: [
					{
						name: 'my_ledger_add',
						description: 'Add a ledger entry',
						parameters: { type: 'object', properties: { folder: { type: 'string' } } },
						run: async (args, ctx, extHost) => {
							seenHosts.push(extHost);
							const denied = ctx.canAccessFolder(String(args.folder ?? 'Ledger'));
							if (denied) return denied;
							return ctx.propose({
								label: 'Ledger · Personal',
								summary: ['Add $12 Coffee'],
								apply: async () => 'Added $12 Coffee'
							});
						}
					}
				],
				modes: [
					{
						name: 'ledger-review',
						description: 'Review spending',
						tools: ['my_ledger_add'],
						prompt: 'Check spending carefully.'
					},
					{
						name: 'ledger-all',
						description: 'All tools',
						prompt: 'Full access.'
					}
				]
			},
			host,
			() => owned
		);

		// Modes map into Skill entries.
		expect(appExt.modes).toEqual([
			{
				name: 'ledger-review',
				description: 'Review spending',
				tools: ['my_ledger_add'],
				output: 'chat',
				provider: '',
				prompt: 'Check spending carefully.'
			},
			{
				name: 'ledger-all',
				description: 'All tools',
				tools: null,
				output: 'chat',
				provider: '',
				prompt: 'Full access.'
			}
		]);

		// agentDoc uses manifest defaults initially, then live ownedFolders().
		expect(appExt.agentDoc?.()).toEqual({
			id: 'my-ledger',
			name: 'My Ledger',
			folders: ['Ledger'],
			marker: '<!-- ledger: 1 -->',
			doc: '# Ledger Guide\n\nUse tools only.'
		});
		owned = ['CustomLedger'];
		expect(appExt.agentDoc?.()?.folders).toEqual(['CustomLedger']);
		expect(toAppExtension(manifest, {}, host).agentDoc?.()).toBeNull();

		// Without a runtime, extension tools fail safely.
		const noRuntimeTool = appExt.tools!([])[0];
		expect(await noRuntimeTool.run({})).toBe('Extension tool runtime is unavailable.');

		// With a runtime wired to reviewProposal, privacy and approval cards work end-to-end.
		const approvals: Approval[] = [];
		let approveNext = true;
		const changeHost: ChangeHost = {
			approval: null,
			entries: [{ kind: 'tool', name: 'my_ledger_add', result: null }],
			confirm: async (a) => {
				approvals.push(a);
				return approveNext;
			}
		};
		const runtime: ExtensionToolRuntime = {
			forTool: (toolName: string): ExtRunContext => ({
				localProvider: false,
				aiReadsEncrypted: false,
				canAccessFolder: (folder) =>
					folder === 'Private' ? '"Private" is hidden from cloud AI.' : null,
				markSensitive: () => {},
				propose: (p) =>
					reviewProposal(changeHost, toolName, 'ext-action', async () => ({
						label: p.label,
						summary: p.summary,
						before: p.before ?? '',
						after: p.after ?? '',
						apply: () => p.apply()
					}))
			})
		};

		const bridgedTool = appExt.tools!([], runtime)[0];
		expect(await bridgedTool.run({ folder: 'Private' })).toMatch(/hidden from cloud AI/);
		expect(approvals).toHaveLength(0);

		approveNext = false;
		expect(await bridgedTool.run({ folder: 'Ledger' })).toMatch(/rejected this change/);
		expect(approvals).toHaveLength(1);
		expect(approvals[0]).toMatchObject({
			mode: 'ext-action',
			label: 'Ledger · Personal',
			summary: ['Add $12 Coffee'],
			diff: [],
			added: 0,
			removed: 0
		});

		approveNext = true;
		expect(await bridgedTool.run({ folder: 'Ledger' })).toBe('Added $12 Coffee');
		expect(seenHosts).toEqual([host, host, host]);
	});
});

describe('runScript', () => {
	it('serializes scripts strictly one at a time, removes tags, and cleans __fr5a', async () => {
		const order: string[] = [];
		const pending: FakeScriptEl[] = [];
		mockDocument((el) => {
			order.push(`append:${el.src}`);
			pending.push(el);
		});

		const p1 = runScript('blob:one');
		const p2 = runScript('blob:two');

		// Queue starts on a microtask; only the first script is appended until it finishes.
		await Promise.resolve();
		expect(order).toEqual(['append:blob:one']);
		expect(pending).toHaveLength(1);

		const g = globalThis as { __fr5a?: { define(v: unknown): void } };
		g.__fr5a!.define({ name: 'first' });
		pending[0].onload!();

		expect(await p1).toEqual({ name: 'first' });
		expect(pending[0].removed).toBe(true);

		// Now the second script has been appended with a fresh __fr5a.
		await Promise.resolve();
		expect(order).toEqual(['append:blob:one', 'append:blob:two']);
		expect(pending).toHaveLength(2);
		g.__fr5a!.define({ name: 'second' });
		pending[1].onload!();

		expect(await p2).toEqual({ name: 'second' });
		expect(pending[1].removed).toBe(true);
		expect(g.__fr5a).toBeUndefined();
	});

	it('rejects on load error or missing define(), and keeps the queue moving', async () => {
		const pending: FakeScriptEl[] = [];
		mockDocument((el) => pending.push(el));

		const failLoad = runScript('blob:err');
		const noDefine = runScript('blob:empty');
		const ok = runScript('blob:ok');

		await Promise.resolve();
		pending[0].onerror!();
		await expect(failLoad).rejects.toThrow('Failed to load');
		expect(pending[0].removed).toBe(true);

		await Promise.resolve();
		pending[1].onload!();
		await expect(noDefine).rejects.toThrow('define');
		expect(pending[1].removed).toBe(true);

		await Promise.resolve();
		(globalThis as { __fr5a?: { define(v: unknown): void } }).__fr5a!.define(42);
		pending[2].onload!();
		expect(await ok).toBe(42);
	});
});

describe('createHost & ownedFolders reactivity', () => {
	it('updates registry.ownedFolders() when host.notes.own() changes and clears on unregister', () => {
		const registry = new ExtensionRegistry();
		let owned: string[] = [];
		const host = createHost(manifest, {
			onOwn: (folders) => {
				owned = folders;
			}
		});
		const unregister = registry.register(toAppExtension(manifest, {}, host, () => owned));

		expect(registry.ownedFolders()).toEqual([]);
		host.notes.own(['Money']);
		expect(registry.ownedFolders()).toEqual(['Money']);
		host.notes.own(['/Finance/', 'Money/Personal']);
		expect(registry.ownedFolders()).toEqual(['Finance', 'Money/Personal']);

		unregister();
		expect(registry.ownedFolders()).toEqual([]);
	});

	it('applies AI-local marker and encrypts before writing when creating in a private/encrypted folder', async () => {
		mocks.aiConfig.localOnlyFolders = ['Money/Personal'];
		mocks.app.folderEncrypted.mockReturnValue(true);
		mocks.app.vault = {
			hasKey: true,
			unlocked: false,
			encrypt: vi.fn(async (plain: string) => `CIPHER(${plain})`)
		};

		const host = createHost(manifest);
		const id = await host.notes.create('Money/Personal', 'log-dev1.md', 'entry 1');

		expect(id).toBe('Money/Personal/log-dev1.md');
		expect(mocks.app.vault.encrypt).toHaveBeenCalledWith('<!-- ai: local -->\nentry 1');
		expect(mocks.platform.createNote).toHaveBeenCalledWith(
			'log-dev1',
			'Money/Personal',
			'CIPHER(<!-- ai: local -->\nentry 1)'
		);
		expect(mocks.app.refresh).toHaveBeenCalledTimes(1);
	});

	it('encrypts the first note created in an empty folder marked encrypted beforehand', async () => {
		mocks.app.folderEncrypted.mockReturnValue(false);
		mocks.app.setFolderEncrypted.mockResolvedValue(true);
		mocks.app.vault = {
			hasKey: true,
			unlocked: true,
			encrypt: vi.fn(async (plain: string) => `CIPHER(${plain})`)
		};

		const host = createHost(manifest);
		expect(await host.privacy.setEncrypted('Money/Secret', true)).toBe(true);
		expect(host.privacy.folder('Money/Secret').encrypted).toBe(true);

		const id = await host.notes.create('Money/Secret', 'log-dev1.md', 'entry 1');
		expect(id).toBe('Money/Secret/log-dev1.md');
		expect(mocks.app.vault.encrypt).toHaveBeenCalledWith('entry 1');
		expect(mocks.platform.createNote).toHaveBeenCalledWith(
			'log-dev1',
			'Money/Secret',
			'CIPHER(entry 1)'
		);
	});

	it('refuses creating in an encrypted folder without an encryption key', async () => {
		mocks.app.folderEncrypted.mockReturnValue(true);
		mocks.app.vault = null;
		const host = createHost(manifest);
		await expect(host.notes.create('Secret', 'x.md', 'plain')).rejects.toThrow(/key/i);
		expect(mocks.platform.createNote).not.toHaveBeenCalled();
	});

	it('routes showView and onBack through the store, ignoring Back when hidden or under an overlay', () => {
		const host = createHost(manifest);
		host.ui.showView('home');
		expect(mocks.app.setPrimaryView).toHaveBeenCalledWith('ext.money.home');

		const handler = vi.fn(() => true);
		const off = host.ui.onBack(handler);
		expect(mocks.app.dismissers).toHaveLength(1);

		// Notes active -> hidden extension must not steal Back.
		mocks.app.activeView = undefined;
		expect(mocks.app.dismissers[0]()).toBe(false);
		expect(handler).not.toHaveBeenCalled();

		// Settings overlay on top -> hidden extension must not steal Back.
		mocks.app.activeView = { id: 'ext.money.home' };
		mocks.app.view = 'settings';
		expect(mocks.app.dismissers[0]()).toBe(false);
		expect(handler).not.toHaveBeenCalled();

		// Extension view actually in front -> handler runs.
		mocks.app.view = 'editor';
		expect(mocks.app.dismissers[0]()).toBe(true);
		expect(handler).toHaveBeenCalledTimes(1);

		off();
		expect(mocks.app.dismissers).toHaveLength(0);
	});

	it('cache-busts non-blob extension script URLs with install stamp', async () => {
		const srcs: string[] = [];
		mockDocument((el) => {
			srcs.push(el.src);
			queueMicrotask(() => {
				(globalThis as { __fr5a?: { define(v: unknown): void } }).__fr5a!.define({ ok: true });
				el.onload!();
			});
		});

		const host = createHost(manifest, { stamp: 42 });
		await host.load('grid.js');
		expect(srcs).toEqual(['fr5a://ext/money/grid.js?v=42']);
	});
});

describe('host.http, host.secrets and host.agents.ask', () => {
	const networked = { ...manifest, permissions: ['network' as const] };

	it('needs the network permission, and only reaches https or this computer', async () => {
		expect(createHost(manifest).http).toBeUndefined();
		const { request } = createHost(networked).http!;
		const res = await request({ url: 'https://a.example/mcp', method: 'POST', body: '{}' });
		expect(res.status).toBe(200);
		expect(mocks.platform.httpFetch).toHaveBeenCalledWith(
			expect.objectContaining({ url: 'https://a.example/mcp', method: 'POST', timeoutMs: 20_000 })
		);
		await request({ url: 'http://localhost:3000/mcp' });
		for (const url of ['http://a.example/', 'file:///etc/passwd', 'nope'])
			await expect(request({ url })).rejects.toThrow();
		expect(mocks.platform.httpFetch).toHaveBeenCalledTimes(2);
	});

	it('says so when the browser build cannot reach the address', async () => {
		mocks.platform.platform = 'web';
		try {
			await expect(
				createHost(networked).http!.request({ url: 'https://a.example/' })
			).rejects.toThrow('browser version');
		} finally {
			mocks.platform.platform = 'linux';
		}
	});

	it('keeps secrets under the extension’s own name', async () => {
		const { secrets } = createHost(manifest);
		await secrets!.set('key', 'abc');
		expect(mocks.platform.setSecret).toHaveBeenCalledWith('ext.money.key', 'abc');
		await secrets!.get('key');
		expect(mocks.platform.getSecret).toHaveBeenCalledWith('ext.money.key');
		await expect(secrets!.get('../x')).rejects.toThrow('Invalid secret name');
	});

	it('hands a message to the extension that has an assistant', async () => {
		const ask = vi.fn(async () => true);
		const off = extensions.register({ id: 'test.assistant', ask });
		try {
			expect(await createHost(manifest).agents!.ask!('  Plan my day ', 'main')).toBe(true);
			expect(ask).toHaveBeenCalledWith('Plan my day', 'main');
			expect(await createHost(manifest).agents!.ask!('   ')).toBe(false);
		} finally {
			off();
		}
	});
});

describe('loadAllInstalled error isolation', () => {
	it('records loadErrors for a broken package while still registering valid siblings', async () => {
		mockDocument((el) => {
			queueMicrotask(() => {
				if (el.src.includes('broken')) {
					el.onerror!();
				} else {
					(globalThis as { __fr5a?: { define(v: unknown): void } }).__fr5a!.define({
						views: [{ id: 'v', label: 'Good', icon: 'ai', mount: () => () => {} }]
					});
					el.onload!();
				}
			});
		});

		const list: InstalledExt[] = [
			{
				manifest: { id: 'broken', name: 'Broken', version: '1.0.0', api: EXT_API, main: 'main.js' },
				files: ['main.js'],
				installedAt: 1
			},
			{
				manifest: { id: 'good', name: 'Good', version: '1.0.0', api: EXT_API, main: 'main.js' },
				files: ['main.js'],
				installedAt: 2
			}
		];

		await loadAllInstalled(list);
		expect(loadErrors.broken).toMatch(/Failed to load/);
		expect(loadErrors.good).toBeUndefined();
		expect(extensions.views().map((v) => v.id)).toContain('ext.good.v');

		await uninstall('good');
		expect(extensions.views().map((v) => v.id)).not.toContain('ext.good.v');
	});
});

describe('host.widget', () => {
	it('exists only with the permission and a host widget, has one owner, routes and queues actions', async () => {
		const stored: Record<string, unknown> = { ext: { widget: { owner: 'alpha' } } };
		mocks.platform.getState.mockImplementation(
			(async (key: string) => stored[key] ?? null) as never
		);
		mocks.platform.setState.mockImplementation((async (key: string, value: unknown) => {
			stored[key] = value;
		}) as never);
		let live: ((action: string) => void) | null = null;
		const p = mocks.platform as Record<string, unknown>;
		const setWidget = vi.fn(async () => {});
		p.setWidget = setWidget;
		p.onWidgetAction = vi.fn((cb: (action: string) => void) => {
			live = cb;
			return () => {};
		});
		p.widgetLaunchAction = vi.fn(async () => 'add');

		const hosts: Record<string, ExtensionHost> = {};
		mockDocument((el) => {
			queueMicrotask(() => {
				const id = /ext\/([a-z]+)\//.exec(el.src)![1];
				(globalThis as { __fr5a?: { define(v: unknown): void } }).__fr5a!.define({
					activate: (host: ExtensionHost) => {
						hosts[id] = host;
					}
				});
				el.onload!();
			});
		});
		const ext = (id: string, widget: boolean): InstalledExt => ({
			manifest: {
				id,
				name: id,
				version: '1.0.0',
				api: EXT_API,
				main: 'main.js',
				...(widget ? { permissions: ['widget' as const] } : {})
			},
			files: ['main.js'],
			installedAt: 1
		});

		try {
			await loadAllInstalled([ext('alpha', true), ext('beta', true), ext('gamma', false)]);
			expect(hosts.gamma.widget).toBeUndefined();
			expect(hosts.alpha.widget).toBeDefined();

			// The cold-start action waits for the owner to subscribe.
			await vi.waitFor(() => expect(p.widgetLaunchAction).toHaveBeenCalled());
			await new Promise((r) => setTimeout(r, 0));
			const got: string[] = [];
			hosts.alpha.widget!.onAction((a) => got.push(a));
			expect(got).toEqual(['add']);
			live!('again');
			await vi.waitFor(() => expect(got).toEqual(['add', 'again']));

			await hosts.alpha.widget!.set({
				title: '  Personal ',
				lines: Array.from({ length: 6 }, (_, i) => ({ label: `L${i}`, value: `${i}` })),
				button: { label: 'Add', action: 'add' }
			});
			expect(setWidget).toHaveBeenLastCalledWith({
				title: 'Personal',
				lines: [0, 1, 2, 3].map((i) => ({ label: `L${i}`, value: `${i}` })),
				button: { label: 'Add', action: 'add' }
			});

			await expect(
				hosts.beta.widget!.set({ title: 'B', lines: [], button: { label: 'Go', action: 'go' } })
			).rejects.toThrow(/already used/);
			expect(loadErrors.beta).toMatch(/already used/);

			// Uninstalling the owner empties the widget and frees it.
			await uninstall('alpha');
			expect(setWidget).toHaveBeenLastCalledWith(null);
			await hosts.beta.widget!.set({
				title: 'B',
				lines: [],
				button: { label: 'Go', action: 'go' }
			});
			expect((stored.ext as Record<string, unknown>).widget).toEqual({ owner: 'beta' });

			// Updating the owner without the widget permission clears ownership and the widget.
			mocks.platform.installExtension.mockResolvedValueOnce({
				manifest: { id: 'beta', name: 'beta', version: '2.0.0', api: EXT_API, main: 'main.js' },
				files: ['main.js'],
				installedAt: 2
			});
			await installNow({
				format: 'fr5a-extension',
				manifest: { id: 'beta', name: 'beta', version: '2.0.0', api: EXT_API, main: 'main.js' },
				files: { 'main.js': '' }
			});
			expect(setWidget).toHaveBeenLastCalledWith(null);
			expect((stored.ext as Record<string, unknown>).widget).toBeUndefined();
		} finally {
			delete p.setWidget;
			delete p.onWidgetAction;
			delete p.widgetLaunchAction;
			mocks.platform.getState.mockImplementation(async () => null);
			mocks.platform.setState.mockImplementation(async () => {});
			await uninstall('beta');
			await uninstall('gamma');
		}
	});
});

describe('agent doc sync, installed snapshots, and onInstalledChanged', () => {
	it('formats .fr5a/extensions/<id>.md with frontmatter that round-trips through parseFrontmatter', () => {
		expect(formatAgentDocFile(manifest)).toBeNull();

		const agentManifest: ExtManifest = {
			id: 'notes-ext',
			name: 'Notes: Helper',
			version: '1.2.3',
			api: EXT_API,
			main: 'main.js',
			agent: {
				doc: '  # Guide\n\nKeep lines sorted.\n  ',
				folders: ['NotesExt'],
				marker: '<!-- fr5a-ext: 1 -->'
			}
		};

		const fromManifest = formatAgentDocFile(agentManifest);
		expect(fromManifest).not.toBeNull();
		const parsed = parseFrontmatter(fromManifest!);
		expect(parsed.data).toEqual({
			id: 'notes-ext',
			name: 'Notes: Helper',
			version: '1.2.3',
			folders: ['NotesExt'],
			marker: '<!-- fr5a-ext: 1 -->'
		});
		expect(parsed.body).toBe('\n# Guide\n\nKeep lines sorted.\n');

		// Live owned folders override manifest defaults; empty live list falls back to manifest defaults.
		const withLive = parseFrontmatter(
			formatAgentDocFile(agentManifest, ['/CustomFolder/', 'NotesExt', 'CustomFolder'])!
		);
		expect(withLive.data.folders).toEqual(['CustomFolder', 'NotesExt']);
		const withEmptyLive = parseFrontmatter(formatAgentDocFile(agentManifest, [])!);
		expect(withEmptyLive.data.folders).toEqual(['NotesExt']);

		// Optional folders and marker are omitted when absent.
		const minimal = formatAgentDocFile({
			...manifest,
			agent: { doc: '# Minimal' }
		});
		const parsedMinimal = parseFrontmatter(minimal!);
		expect(parsedMinimal.data).toEqual({ id: 'money', name: 'Money', version: '1.0.0' });
		expect(parsedMinimal.body).toBe('\n# Minimal\n');
	});

	it('syncs .fr5a/extensions/<id>.md on load/install, skips unchanged rewrites, updates on own(), and keeps it on uninstall', async () => {
		mocks.app.workspace = '/notes';
		const metaStore = new Map<string, string>();
		mocks.platform.readMeta.mockImplementation(async (rel: string) => metaStore.get(rel) ?? null);
		mocks.platform.writeMeta.mockImplementation(async (rel: string, content: string) => {
			metaStore.set(rel, content);
		});

		let activeHost: ExtensionHost | null = null;
		mockDocument((el) => {
			queueMicrotask(() => {
				(globalThis as { __fr5a?: { define(v: unknown): void } }).__fr5a!.define({
					activate: (host: ExtensionHost) => {
						activeHost = host;
					}
				});
				el.onload!();
			});
		});

		const extManifest: ExtManifest = {
			id: 'ledger',
			name: 'Ledger',
			version: '1.0.0',
			api: EXT_API,
			main: 'main.js',
			agent: {
				doc: '# Ledger Guide\n\nAppend only.',
				folders: ['Ledger'],
				marker: '<!-- ledger: 1 -->'
			}
		};
		const installedExt: InstalledExt = {
			manifest: extManifest,
			files: ['main.js'],
			installedAt: 10
		};

		try {
			await loadAllInstalled([installedExt]);
			await vi.waitFor(() => expect(mocks.platform.writeMeta).toHaveBeenCalledTimes(1));

			const expectedInitial = formatAgentDocFile(extManifest)!;
			expect(mocks.platform.writeMeta).toHaveBeenCalledWith(
				'extensions/ledger.md',
				expectedInitial
			);
			expect(metaStore.get('extensions/ledger.md')).toBe(expectedInitial);

			// Reloading with identical content skips rewriting (preserves mtime).
			await loadAllInstalled([installedExt]);
			await new Promise((r) => setTimeout(r, 0));
			expect(mocks.platform.writeMeta).toHaveBeenCalledTimes(1);

			// Calling host.notes.own(['CustomFolder']) updates folders in frontmatter and installedAgentDocs().
			expect(installedAgentDocs()).toEqual([
				{
					id: 'ledger',
					name: 'Ledger',
					version: '1.0.0',
					folders: ['Ledger'],
					marker: '<!-- ledger: 1 -->',
					doc: '# Ledger Guide\n\nAppend only.'
				}
			]);
			activeHost!.notes.own(['CustomFolder']);
			await vi.waitFor(() => expect(mocks.platform.writeMeta).toHaveBeenCalledTimes(2));

			const updatedDoc = metaStore.get('extensions/ledger.md')!;
			expect(parseFrontmatter(updatedDoc).data.folders).toEqual(['CustomFolder']);
			expect(installedAgentDocs()).toEqual([
				{
					id: 'ledger',
					name: 'Ledger',
					version: '1.0.0',
					folders: ['CustomFolder'],
					marker: '<!-- ledger: 1 -->',
					doc: '# Ledger Guide\n\nAppend only.'
				}
			]);
			expect(installedExtensions()).toEqual([installedExt]);

			// Uninstalling removes from live snapshots but keeps `.fr5a/extensions/ledger.md` on disk.
			await uninstall('ledger');
			expect(installedAgentDocs()).toEqual([]);
			expect(installedExtensions()).toEqual([]);
			expect(mocks.platform.deleteMeta).not.toHaveBeenCalled();
			expect(metaStore.get('extensions/ledger.md')).toBe(updatedDoc);
		} finally {
			await uninstall('ledger');
		}
	});

	it('turns an extension off and on: off survives a start and an update, removing forgets it', async () => {
		mockDocument((el) => {
			queueMicrotask(() => {
				(globalThis as { __fr5a?: { define(v: unknown): void } }).__fr5a!.define({});
				el.onload!();
			});
		});
		const state: Record<string, unknown> = {};
		mocks.platform.getState.mockImplementation((async (k: string) => state[k] ?? null) as never);
		mocks.platform.setState.mockImplementation((async (k: string, v: unknown) => {
			state[k] = v;
		}) as never);
		const ext: InstalledExt = {
			manifest: { ...manifest, id: 'switchable' },
			files: ['main.js'],
			installedAt: 1
		};
		mocks.platform.listExtensions.mockResolvedValue([ext]);
		mocks.platform.installExtension.mockResolvedValue(ext);
		const loaded = () => installedExtensions().some((e) => e.manifest.id === 'switchable');
		try {
			await loadAllInstalled();
			expect(loaded()).toBe(true);

			mocks.app.primaryView = 'ext.switchable.main';
			await setEnabled('switchable', false);
			expect(loaded()).toBe(false);
			expect(turnedOff).toEqual({ switchable: true });
			expect(mocks.app.setPrimaryView).toHaveBeenCalledWith('notes', false);
			expect(mocks.platform.removeExtension).not.toHaveBeenCalled();
			expect(state.ext).toEqual({ '.off': ['switchable'] });

			await loadAllInstalled();
			await installNow({ format: 'fr5a-extension', manifest: ext.manifest, files: {} });
			expect(loaded()).toBe(false);

			await setEnabled('switchable', true);
			expect(loaded()).toBe(true);
			expect(state.ext).toEqual({});

			await setEnabled('switchable', false);
			await uninstall('switchable');
			expect(turnedOff).toEqual({});
			expect(state.ext).toEqual({});
		} finally {
			await uninstall('switchable');
			mocks.platform.getState.mockImplementation(async () => null);
			mocks.platform.setState.mockImplementation(async () => {});
			mocks.platform.listExtensions.mockResolvedValue([]);
		}
	});

	it('ignores workspace write failures silently and skips sync when no workspace is open', async () => {
		mockDocument((el) => {
			queueMicrotask(() => {
				(globalThis as { __fr5a?: { define(v: unknown): void } }).__fr5a!.define({});
				el.onload!();
			});
		});

		const ext: InstalledExt = {
			manifest: {
				id: 'readonly-ext',
				name: 'Readonly',
				version: '1.0.0',
				api: EXT_API,
				main: 'main.js',
				agent: { doc: '# Guide' }
			},
			files: ['main.js'],
			installedAt: 1
		};

		try {
			// Workspace is null: neither readMeta nor writeMeta is called.
			mocks.app.workspace = null;
			await loadAllInstalled([ext]);
			await new Promise((r) => setTimeout(r, 0));
			expect(mocks.platform.readMeta).not.toHaveBeenCalled();
			expect(mocks.platform.writeMeta).not.toHaveBeenCalled();

			// Workspace write failure does not fail loading or record loadErrors.
			mocks.app.workspace = '/readonly';
			mocks.platform.writeMeta.mockRejectedValueOnce(new Error('EROFS'));
			await loadAllInstalled([ext]);
			await vi.waitFor(() => expect(mocks.platform.writeMeta).toHaveBeenCalledTimes(1));
			expect(loadErrors['readonly-ext']).toBeUndefined();
			expect(installedExtensions().map((e) => e.manifest.id)).toContain('readonly-ext');
		} finally {
			await uninstall('readonly-ext');
		}
	});

	it('fires onInstalledChanged on installNow and uninstall and stops after unsubscribe', async () => {
		mockDocument((el) => {
			queueMicrotask(() => {
				(globalThis as { __fr5a?: { define(v: unknown): void } }).__fr5a!.define({});
				el.onload!();
			});
		});

		const events: InstalledExtEvent[] = [];
		const off = onInstalledChanged((e) => events.push(e));

		const pkgManifest: ExtManifest = {
			id: 'syncable',
			name: 'Syncable',
			version: '1.0.0',
			api: EXT_API,
			main: 'main.js',
			agent: { doc: '# Syncable' }
		};
		const installedRecord: InstalledExt = {
			manifest: pkgManifest,
			files: ['main.js'],
			installedAt: 99
		};
		mocks.platform.installExtension.mockResolvedValue(installedRecord);

		try {
			await installNow({
				format: 'fr5a-extension',
				manifest: pkgManifest,
				files: { 'main.js': 'globalThis.__fr5a.define({});' }
			});
			expect(events).toEqual([{ kind: 'installed', ext: installedRecord }]);

			await uninstall('syncable');
			expect(events).toEqual([
				{ kind: 'installed', ext: installedRecord },
				{ kind: 'removed', id: 'syncable' }
			]);

			off();
			await installNow({
				format: 'fr5a-extension',
				manifest: pkgManifest,
				files: { 'main.js': 'globalThis.__fr5a.define({});' }
			});
			await uninstall('syncable');
			expect(events).toHaveLength(2);
		} finally {
			off();
			await uninstall('syncable');
		}
	});

	it('isolates invalid tools and modes definitions in loadErrors and exposes registered agentDoc via extensions.agentDocs()', async () => {
		mockDocument((el) => {
			queueMicrotask(() => {
				const def = (globalThis as { __fr5a?: { define(v: unknown): void } }).__fr5a!.define;
				if (el.src.includes('bad-tool')) {
					def({
						tools: [{ name: 'BadName', description: 'x', parameters: {}, run: async () => '' }]
					});
				} else if (el.src.includes('bad-mode')) {
					def({ modes: [{ name: '/leading-slash', description: 'x', prompt: 'p' }] });
				} else {
					def({
						tools: [
							{
								name: 'good_ai_ping',
								description: 'Ping',
								parameters: { type: 'object' },
								run: async () => 'pong'
							}
						],
						modes: [{ name: 'good-mode', description: 'Run good mode', prompt: 'Do good.' }]
					});
				}
				el.onload!();
			});
		});

		const items: InstalledExt[] = [
			{
				manifest: {
					id: 'bad-tool',
					name: 'Bad Tool',
					version: '1.0.0',
					api: EXT_API,
					main: 'main.js'
				},
				files: ['main.js'],
				installedAt: 1
			},
			{
				manifest: {
					id: 'bad-mode',
					name: 'Bad Mode',
					version: '1.0.0',
					api: EXT_API,
					main: 'main.js'
				},
				files: ['main.js'],
				installedAt: 2
			},
			{
				manifest: {
					id: 'good-ai',
					name: 'Good AI',
					version: '1.0.0',
					api: EXT_API,
					main: 'main.js',
					agent: { doc: '# Good AI Guide', folders: ['GoodAI'] }
				},
				files: ['main.js'],
				installedAt: 3
			}
		];

		try {
			await loadAllInstalled(items);
			expect(loadErrors['bad-tool']).toMatch(/tool/i);
			expect(loadErrors['bad-mode']).toMatch(/mode/i);
			expect(loadErrors['good-ai']).toBeUndefined();
			expect(extensions.modes().map((m) => m.name)).toContain('good-mode');
			expect(extensions.agentDocs()).toEqual([
				{ id: 'good-ai', name: 'Good AI', folders: ['GoodAI'], doc: '# Good AI Guide' }
			]);
		} finally {
			await uninstall('good-ai');
			expect(extensions.agentDocs()).toEqual([]);
			expect(extensions.modes().map((m) => m.name)).not.toContain('good-mode');
		}
	});

	it('maps view.side and sidePanels, bridges host.ui side panel helpers + host.agents, busts cache on reload, and closes side panel on uninstall', async () => {
		const sideManifest: ExtManifest = {
			id: 'side-demo',
			name: 'Side Demo',
			version: '1.0.0',
			api: EXT_API,
			main: 'main.js'
		};
		const viewMount = vi.fn(() => () => {});
		const sideMount = vi.fn(() => () => {});
		const extraMount = vi.fn(() => () => {});
		const disposers: (() => void)[] = [];
		const dispose = () => {
			for (const fn of disposers.splice(0)) fn();
		};
		const host = createHost(sideManifest, { onDispose: (fn) => disposers.push(fn) });

		const appExt = toAppExtension(
			sideManifest,
			{
				views: [
					{
						id: 'board',
						label: 'Board',
						icon: 'building',
						side: true,
						sideWidth: 400,
						mount: viewMount,
						sideMount
					}
				],
				sidePanels: [
					{
						id: 'mini',
						label: 'Mini',
						icon: 'flame',
						width: 300,
						mount: extraMount
					}
				]
			},
			host,
			() => [],
			dispose
		);

		expect(appExt.views?.[0]).toMatchObject({
			id: 'ext.side-demo.board',
			sidePanelId: 'ext.side-demo.board'
		});
		expect(appExt.sidePanels?.map((p) => p.id)).toEqual([
			'ext.side-demo.board',
			'ext.side-demo.mini'
		]);
		expect(appExt.sidePanels?.[0]).toMatchObject({
			viewId: 'ext.side-demo.board',
			width: 400
		});

		const fakeEl = {} as HTMLElement;
		appExt.sidePanels![0].mount!(fakeEl);
		expect(sideMount).toHaveBeenCalledWith(fakeEl, host);
		expect(viewMount).not.toHaveBeenCalled();

		// host.ui side panel helpers
		host.ui.openSidePanel!('board');
		expect(mocks.app.sidePanelId).toBe('ext.side-demo.board');
		expect(host.ui.isSidePanelOpen!('board')).toBe(true);
		host.ui.closeSidePanel!();
		expect(mocks.app.sidePanelId).toBeNull();
		expect(host.ui.isSidePanelOpen!()).toBe(false);

		// host.agents delivers roster & events and cleans up on dispose().
		const seenEvents: string[] = [];
		host.agents!.onEvent((ev) => seenEvents.push(ev.kind));
		agentFeed.setRoster('local', [{ id: 'local:test', name: 'Test AI', source: 'local' }]);
		expect(host.agents!.list().some((a) => a.id === 'local:test')).toBe(true);
		agentFeed.emit({ kind: 'run.started', runId: 'r1', agentId: 'local:test', at: 10 });
		expect(seenEvents).toEqual(['run.started']);
		dispose();
		agentFeed.emit({ kind: 'run.finished', runId: 'r1', agentId: 'local:test', at: 20 });
		expect(seenEvents).toEqual(['run.started']);
		agentFeed.clearRoster('local');

		// Reload uses cache-busting query and uninstall closes open side panel.
		const loadedSrcs: string[] = [];
		mockDocument((el) => {
			loadedSrcs.push(el.src);
			queueMicrotask(() => {
				(globalThis as { __fr5a?: { define(v: unknown): void } }).__fr5a!.define({
					views: [
						{
							id: 'board',
							label: 'Board',
							icon: 'building',
							side: true,
							mount: () => () => {}
						}
					]
				});
				el.onload!();
			});
		});

		const sideRecord: InstalledExt = {
			manifest: sideManifest,
			files: ['main.js'],
			installedAt: 100
		};
		mocks.platform.installExtension.mockResolvedValueOnce(sideRecord);
		mocks.platform.listExtensions.mockResolvedValueOnce([sideRecord]);

		try {
			await installNow({
				format: 'fr5a-extension',
				manifest: sideManifest,
				files: { 'main.js': 'globalThis.__fr5a.define({});' }
			});
			mocks.app.openSidePanel('ext.side-demo.board');
			expect(mocks.app.sidePanelId).toBe('ext.side-demo.board');

			await reload('side-demo');
			expect(loadedSrcs).toHaveLength(2);
			expect(loadedSrcs[1]).not.toBe(loadedSrcs[0]);

			mocks.app.openSidePanel('ext.side-demo.board');
			await uninstall('side-demo');
			expect(mocks.app.sidePanelId).toBeNull();
		} finally {
			await uninstall('side-demo');
		}
	});
});
