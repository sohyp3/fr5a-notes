import {
	EXT_API,
	type ExtAiAccess,
	type ExtDefinition,
	type ExtManifest,
	type ExtNote,
	type ExtPackageFile,
	type ExtensionHost,
	type FolderPrivacy,
	type InstalledExt,
	type SaveFileResult
} from '../../../../shared/extApi';
import { isValidExtFileName } from '../../../../shared/extPackage';
import { cleanFolder, noteStem } from '../../../../shared/paths';
import { setAiLocal } from '../editor/markdown';
import { getAiSettings } from '../harness/config.svelte';
import { folderPrivacy } from '../harness/privacy';
import { ICONS, type IconName } from '../icons';
import { platform } from '../platform';
import { getAppState } from '../stores/app.svelte';
import { bridgeExtTools, toolPrefix, validateExtTools } from './extTools';
import { extensions, loadExtState, saveExtState, type AppExtension } from './registry';

const REFRESH_DEBOUNCE_MS = 300;

/** Per-extension startup/load errors (`manifest.id` -> message), reactive for Settings. */
export const loadErrors = $state<Record<string, string>>({});

/** What each loaded extension offers the AI (`manifest.id` -> counts), for Settings. */
export const aiOffers = $state<Record<string, { tools: number; docs: boolean }>>({});

const AI_ACCESS_STATE = 'host.aiAccess';
/** The user's AI access per extension id (per device; unset = `all`). */
const aiAccess = $state<Record<string, ExtAiAccess>>({});
let aiAccessLoaded: Promise<void> | null = null;

function loadAiAccess(): Promise<void> {
	aiAccessLoaded ??= loadExtState<Record<string, unknown>>(AI_ACCESS_STATE)
		.then((saved) => {
			for (const [id, v] of Object.entries(saved ?? {}))
				if (v === 'read' || v === 'none') aiAccess[id] = v;
		})
		.catch(() => {});
	return aiAccessLoaded;
}

/** What this extension's AI tools may do. */
export function getAiAccess(id: string): ExtAiAccess {
	return aiAccess[id] ?? 'all';
}

/** Change (and remember on this device) what an extension's AI tools may do. */
export async function setAiAccess(id: string, level: ExtAiAccess): Promise<void> {
	if (level === 'all') delete aiAccess[id];
	else aiAccess[id] = level;
	await saveExtState(AI_ACCESS_STATE, { ...aiAccess });
}

// eslint-disable-next-line svelte/prefer-svelte-reactivity -- internal registry handle map, not reactive
const active = new Map<string, () => void>();

// --- script runner -----------------------------------------------------------

// Classic scripts run one at a time so each `__fr5a.define(...)` call unambiguously
// belongs to the script currently loading.
let scriptQueue: Promise<unknown> = Promise.resolve();

function runScriptNow(url: string): Promise<unknown> {
	return new Promise((resolve, reject) => {
		const g = globalThis as { __fr5a?: { define(value: unknown): void } };
		let defined = false;
		let definedValue: unknown;
		let runtimeError: string | null = null;

		const script = document.createElement('script');
		script.src = url;
		script.async = false;

		const hasWin = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
		const onWinError = (e: ErrorEvent) => {
			if (!runtimeError) runtimeError = e.message || String(e.error ?? 'Extension script error');
		};
		if (hasWin) window.addEventListener('error', onWinError);

		const cleanup = () => {
			script.onload = null;
			script.onerror = null;
			if (hasWin) window.removeEventListener('error', onWinError);
			script.remove?.();
			delete g.__fr5a;
		};

		g.__fr5a = {
			define(value: unknown) {
				if (defined) return;
				defined = true;
				definedValue = value;
			}
		};

		script.onload = () => {
			cleanup();
			if (defined) resolve(definedValue);
			else
				reject(new Error(runtimeError ?? `Extension script did not call __fr5a.define(): ${url}`));
		};

		script.onerror = () => {
			cleanup();
			reject(new Error(`Failed to load extension script: ${url}`));
		};

		const host = document.head ?? document.documentElement;
		host.appendChild(script);
	});
}

/**
 * Load a classic IIFE script from `url`, wait for its `globalThis.__fr5a.define(value)`
 * call, remove the `<script>` element, and resolve with `value`. Calls are serialized.
 */
export function runScript(url: string): Promise<unknown> {
	const run = scriptQueue.then(() => runScriptNow(url));
	scriptQueue = run.catch(() => {});
	return run;
}

// --- pure helpers ------------------------------------------------------------

/** Map a manifest/view icon name to a valid host `IconName`, falling back to `'puzzle'`. */
export function resolveExtIcon(name: string): IconName {
	return Object.prototype.hasOwnProperty.call(ICONS, name) ? (name as IconName) : 'puzzle';
}

function validateDefinition(raw: unknown, extId: string): ExtDefinition {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
		throw new Error('Extension entry must define an object.');
	const def = raw as Record<string, unknown>;
	if (def.views !== undefined) {
		if (!Array.isArray(def.views)) throw new Error('Extension views must be an array.');
		for (const v of def.views) {
			if (
				typeof v !== 'object' ||
				v === null ||
				typeof (v as { id?: unknown }).id !== 'string' ||
				!(v as { id: string }).id.trim() ||
				typeof (v as { label?: unknown }).label !== 'string' ||
				typeof (v as { mount?: unknown }).mount !== 'function'
			) {
				throw new Error('Invalid extension view definition.');
			}
		}
	}
	if (def.settings !== undefined) {
		if (!Array.isArray(def.settings))
			throw new Error('Extension settings sections must be an array.');
		for (const s of def.settings) {
			if (
				typeof s !== 'object' ||
				s === null ||
				typeof (s as { id?: unknown }).id !== 'string' ||
				!(s as { id: string }).id.trim() ||
				typeof (s as { label?: unknown }).label !== 'string' ||
				typeof (s as { desc?: unknown }).desc !== 'string' ||
				typeof (s as { mount?: unknown }).mount !== 'function'
			) {
				throw new Error('Invalid extension settings section definition.');
			}
		}
	}
	if (def.activate !== undefined && typeof def.activate !== 'function')
		throw new Error('Extension activate hook must be a function.');
	if (def.tools !== undefined) validateExtTools(def.tools, extId);
	if (def.docs !== undefined && typeof def.docs !== 'function')
		throw new Error('Extension docs must be a function.');
	if (def.chatViews !== undefined) {
		if (typeof def.chatViews !== 'object' || def.chatViews === null)
			throw new Error('Extension chat views must be an object.');
		for (const [name, mount] of Object.entries(def.chatViews))
			if (!/^[a-z][a-z0-9-]{0,39}$/.test(name) || typeof mount !== 'function')
				throw new Error(`Invalid extension chat view "${name}".`);
	}
	return raw as ExtDefinition;
}

/** Convert an installed extension's `ExtDefinition` into a host `AppExtension`. */
export function toAppExtension(
	manifest: ExtManifest,
	def: ExtDefinition,
	host: ExtensionHost,
	ownedFolders: () => readonly string[] = () => [],
	onDispose?: () => void,
	ai: { blocked?: () => readonly string[]; access?: () => ExtAiAccess } = {}
): AppExtension {
	const prefix = `ext.${manifest.id}`;
	const views = def.chatViews ?? {};
	return {
		id: prefix,
		views: (def.views ?? []).map((v) => ({
			id: `${prefix}.${v.id}`,
			label: v.label,
			icon: resolveExtIcon(v.icon),
			mount: (el) => v.mount(el, host)
		})),
		settings: (def.settings ?? []).map((s) => ({
			id: `${prefix}.${s.id}`,
			label: s.label,
			icon: resolveExtIcon(s.icon),
			desc: s.desc,
			mount: (el) => s.mount(el, host)
		})),
		ownedFolders,
		...(def.tools?.length || def.docs
			? {
					tools: (hostTools) =>
						bridgeExtTools(def.tools ?? [], hostTools, {
							access: ai.access?.() ?? 'all',
							docs: def.docs,
							views,
							viewPrefix: prefix,
							prefix: toolPrefix(manifest.id),
							label: manifest.name
						})
				}
			: {}),
		...(ai.blocked ? { aiBlockedFolders: ai.blocked } : {}),
		chatViews: Object.fromEntries(
			Object.entries(views).map(([name, mount]) => [
				name,
				(el: HTMLElement, data: unknown) => mount(el, data, host)
			])
		),
		activate: () => {
			let clean: void | (() => void);
			try {
				clean = def.activate?.(host);
			} catch (err) {
				onDispose?.();
				throw err;
			}
			return () => {
				try {
					if (typeof clean === 'function') clean();
				} finally {
					onDispose?.();
				}
			};
		}
	};
}

// --- file pick / download helpers --------------------------------------------

function pickTextFile(accept: string): Promise<{ name: string; text: string } | null> {
	return new Promise((resolve) => {
		const input = document.createElement('input');
		input.type = 'file';
		if (accept) input.accept = accept;
		input.style.display = 'none';
		let settled = false;
		let focusTimer: ReturnType<typeof setTimeout> | null = null;
		const finish = (result: { name: string; text: string } | null) => {
			if (settled) return;
			settled = true;
			if (focusTimer) clearTimeout(focusTimer);
			window.removeEventListener('focus', onFocus);
			input.remove();
			resolve(result);
		};
		const onFocus = () => {
			// Chromium 92 lacks the file input `cancel` event; window regains focus on dismiss.
			focusTimer = setTimeout(() => {
				if (!input.files?.length) finish(null);
			}, 300);
		};
		input.addEventListener('change', () => {
			const file = input.files?.[0];
			if (!file) {
				finish(null);
				return;
			}
			void file.text().then(
				(text) => finish({ name: file.name, text }),
				() => finish(null)
			);
		});
		input.addEventListener('cancel', () => finish(null));
		window.addEventListener('focus', onFocus);
		document.body.appendChild(input);
		input.click();
	});
}

function downloadTextFile(name: string, text: string, mime: string): 'downloaded' {
	const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = name;
	a.style.display = 'none';
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
	return 'downloaded';
}

// --- host API factory --------------------------------------------------------

export interface HostHooks {
	/** Called when the extension updates its owned workspace folders via `host.notes.own(...)`. */
	onOwn?(folders: string[]): void;
	/** Called when the extension changes the folders it keeps from the AI (`host.ai.block`). */
	onAiBlock?(folders: string[]): void;
	/** Register a teardown callback to run when this extension is unloaded. */
	onDispose?(fn: () => void): void;
}

/** Build the isolated plain-object `ExtensionHost` handed to an installed extension. */
export function createHost(manifest: ExtManifest, hooks?: HostHooks): ExtensionHost {
	const app = getAppState();
	const stateId = `ext.${manifest.id}`;

	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- callback registry, never read reactively
	const layoutListeners = new Set<() => void>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- per-file script cache, not reactive
	const loadedModules = new Map<string, Promise<unknown>>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- empty folders marked encrypted before their first note
	const pendingEncrypted = new Set<string>();
	const isPendingEncrypted = (dir: string): boolean => {
		for (const p of pendingEncrypted) {
			if (dir === p || dir.startsWith(`${p}/`)) return true;
		}
		return false;
	};
	let refreshTimer: ReturnType<typeof setTimeout> | null = null;

	const scheduleRefresh = () => {
		if (refreshTimer) clearTimeout(refreshTimer);
		refreshTimer = setTimeout(() => {
			refreshTimer = null;
			void app.refresh();
		}, REFRESH_DEBOUNCE_MS);
	};

	let prevLayout = app.layout;
	let prevTouch = app.touch;
	const stopLayoutEffect = $effect.root(() => {
		$effect(() => {
			const nextLayout = app.layout;
			const nextTouch = app.touch;
			if (nextLayout !== prevLayout || nextTouch !== prevTouch) {
				prevLayout = nextLayout;
				prevTouch = nextTouch;
				for (const cb of [...layoutListeners]) cb();
			}
		});
	});

	hooks?.onDispose?.(() => {
		stopLayoutEffect();
		layoutListeners.clear();
		pendingEncrypted.clear();
		if (refreshTimer) {
			clearTimeout(refreshTimer);
			refreshTimer = null;
		}
	});

	const trackCleanup = (off: () => void): (() => void) => {
		let activeSub = true;
		const stop = () => {
			if (!activeSub) return;
			activeSub = false;
			off();
		};
		hooks?.onDispose?.(stop);
		return stop;
	};

	const host: ExtensionHost = {
		api: EXT_API,
		extId: manifest.id,
		platform: platform.platform,
		notes: {
			list(): ExtNote[] {
				return app.notes.map((n) => ({
					id: n.id,
					title: n.title,
					mtime: n.mtime,
					encrypted: n.encrypted,
					aiLocal: n.aiLocal
				}));
			},
			read(id: string): Promise<string> {
				return platform.readNote(id);
			},
			async write(id: string, text: string): Promise<void> {
				if (app.activeId === id && !app.draft) {
					app.replaceActiveContent(text);
					return;
				}
				await platform.writeNote(id, text);
				scheduleRefresh();
			},
			async create(folder: string, fileName: string, text: string): Promise<string> {
				const dir = cleanFolder(folder);
				// Reuse the same rules as `materializeDraft`: apply the AI-local marker and
				// encrypt BEFORE writing so plain text never sits on disk in an encrypted folder.
				const marked = folderPrivacy(dir, getAiSettings().config.localOnlyFolders) !== null;
				const withMarker = marked ? setAiLocal(text, true) : text;
				let body = withMarker;
				if (app.folderEncrypted(dir) || isPendingEncrypted(dir)) {
					if (!app.vault?.hasKey)
						throw new Error('Encryption key is required to create a note in an encrypted folder.');
					body = await app.vault.encrypt(withMarker);
				}
				const stem = noteStem(fileName) || 'Untitled';
				const meta = await platform.createNote(stem, dir, body);
				for (const p of [...pendingEncrypted]) {
					if (dir === p || dir.startsWith(`${p}/`)) pendingEncrypted.delete(p);
				}
				await app.refresh();
				return meta.id;
			},
			async createFolder(folderPath: string): Promise<void> {
				const cleaned = cleanFolder(folderPath);
				if (!cleaned) return;
				let prefix = '';
				let created = false;
				for (const seg of cleaned.split('/')) {
					const next = prefix ? `${prefix}/${seg}` : seg;
					if (!app.folderExists(next)) {
						await platform.createFolder(seg, prefix);
						created = true;
					}
					prefix = next;
				}
				if (created) await app.refresh();
			},
			onChanged(cb: () => void): () => void {
				return trackCleanup(app.onRefreshed(cb));
			},
			own(folders: string[]): void {
				const cleaned = Array.isArray(folders)
					? folders.map((f) => cleanFolder(String(f))).filter(Boolean)
					: [];
				hooks?.onOwn?.(cleaned);
			}
		},
		privacy: {
			folder(path: string): FolderPrivacy {
				const clean = cleanFolder(path);
				return {
					encrypted: app.folderEncrypted(clean) || isPendingEncrypted(clean),
					hiddenFromAi: folderPrivacy(clean, getAiSettings().config.localOnlyFolders) !== null
				};
			},
			async setEncrypted(path: string, on: boolean): Promise<boolean> {
				const clean = cleanFolder(path);
				const ok = await app.setFolderEncrypted(clean, on);
				if (ok) {
					if (on && !app.folderEncrypted(clean)) pendingEncrypted.add(clean);
					else if (!on) pendingEncrypted.delete(clean);
				}
				return ok;
			},
			async setHiddenFromAi(path: string, on: boolean): Promise<boolean> {
				const clean = cleanFolder(path);
				if (on) {
					const ok = await app.hideFolderFromAi(clean);
					if (ok && !app.folderEncrypted(clean)) pendingEncrypted.add(clean);
					return ok;
				}
				await app.unhideFolderFromAi(clean);
				return true;
			},
			encryptionReady(): boolean {
				return app.aiHideBlocked() === null;
			},
			locked(): boolean {
				return app.settings.encryption && !app.vault?.unlocked;
			},
			unlock(): Promise<boolean> {
				return app.ensureUnlocked();
			}
		},
		state: {
			load<T>(): Promise<T | null> {
				return loadExtState<T>(stateId);
			},
			save(value: unknown): Promise<void> {
				return saveExtState(stateId, value);
			}
		},
		ai: {
			block(folders: string[]): void {
				const clean = [
					// eslint-disable-next-line svelte/prefer-svelte-reactivity -- dedupe only
					...new Set(
						folders
							.map((f) => cleanFolder(typeof f === 'string' ? f : ''))
							.filter((f): f is string => !!f)
					)
				];
				hooks?.onAiBlock?.(clean);
			},
			access(): ExtAiAccess {
				return getAiAccess(manifest.id);
			}
		},
		ui: {
			notify(kind: 'ok' | 'error', text: string): void {
				app.notify(kind, text);
			},
			confirm(req: {
				title: string;
				message?: string;
				confirm?: string;
				danger?: boolean;
			}): Promise<boolean> {
				return app.confirm({
					title: req.title,
					body: req.message,
					confirm: req.confirm ?? 'OK',
					danger: req.danger
				});
			},
			prompt(req: {
				title: string;
				label?: string;
				value?: string;
				placeholder?: string;
			}): Promise<string | null> {
				return app.prompt({
					title: req.title,
					label: req.label ?? req.placeholder ?? req.title,
					value: req.value ?? '',
					confirm: 'OK'
				});
			},
			layout(): 'phone' | 'tablet' | 'desktop' {
				return app.layout;
			},
			touch(): boolean {
				return app.touch;
			},
			onLayout(cb: () => void): () => void {
				layoutListeners.add(cb);
				return trackCleanup(() => layoutListeners.delete(cb));
			},
			onBack(cb: () => boolean): () => void {
				return trackCleanup(app.onDismiss(() => cb()));
			},
			showView(id: string): void {
				app.setPrimaryView(`ext.${manifest.id}.${id}`);
			}
		},
		files: {
			async save(name: string, text: string, mime: string): Promise<SaveFileResult> {
				if (platform.saveFile) return platform.saveFile(name, text, mime);
				return downloadTextFile(name, text, mime);
			},
			pick(accept: string): Promise<{ name: string; text: string } | null> {
				return pickTextFile(accept);
			}
		},
		load<T = unknown>(file: string): Promise<T> {
			if (typeof file !== 'string' || !isValidExtFileName(file))
				return Promise.reject(new Error(`Invalid extension file: ${String(file)}`));
			const hit = loadedModules.get(file);
			if (hit) return hit as Promise<T>;
			const promise = (async () => {
				if (!platform.extensionFileUrl)
					throw new Error('This host does not support loading extension files.');
				const url = await platform.extensionFileUrl(manifest.id, file);
				return runScript(url);
			})();
			loadedModules.set(file, promise);
			promise.catch(() => {
				if (loadedModules.get(file) === promise) loadedModules.delete(file);
			});
			return promise as Promise<T>;
		}
	};

	return host;
}

// --- lifecycle (load / install / uninstall / reload) -------------------------

function unload(id: string): void {
	const off = active.get(id);
	active.delete(id);
	delete loadErrors[id];
	delete aiOffers[id];
	if (off) off();
}

async function loadOne(ext: InstalledExt): Promise<void> {
	const id = ext.manifest.id;
	unload(id);
	const disposers: (() => void)[] = [];
	const disposeHost = () => {
		for (const fn of disposers.splice(0)) {
			try {
				fn();
			} catch {
				/* isolate cleanup errors */
			}
		}
	};

	try {
		if (!platform.extensionFileUrl)
			throw new Error('This host does not support loading extension files.');
		const url = await platform.extensionFileUrl(id, ext.manifest.main);
		const def = validateDefinition(await runScript(url), id);

		let owned = $state.raw<string[]>([]);
		let blocked = $state.raw<string[]>([]);
		const host = createHost(ext.manifest, {
			onOwn: (folders) => {
				owned = folders;
			},
			onAiBlock: (folders) => {
				blocked = folders;
			},
			onDispose: (fn) => disposers.push(fn)
		});
		const appExt = toAppExtension(ext.manifest, def, host, () => owned, disposeHost, {
			blocked: () => blocked,
			access: () => getAiAccess(id)
		});
		const unregister = extensions.register(appExt);
		active.set(id, unregister);
		delete loadErrors[id];
		aiOffers[id] = { tools: def.tools?.length ?? 0, docs: !!def.docs };
	} catch (err) {
		disposeHost();
		loadErrors[id] = err instanceof Error ? err.message : String(err);
	}
}

/** Load every installed extension sequentially, isolating failures per extension. */
export async function loadAllInstalled(list?: InstalledExt[]): Promise<void> {
	const items = list ?? (await platform.listExtensions?.()) ?? [];
	await loadAiAccess();
	for (const ext of items) await loadOne(ext);
}

/** Install (or replace) a package and register it immediately without restarting. */
export async function installNow(pkg: ExtPackageFile): Promise<InstalledExt> {
	if (!platform.installExtension)
		throw new Error('This host does not support installing extensions.');
	const installed = await platform.installExtension(pkg);
	await loadAiAccess();
	await loadOne(installed);
	return installed;
}

/** Unregister an installed extension, leave its view if active, and remove its files. */
export async function uninstall(id: string): Promise<void> {
	const app = getAppState();
	if (app.primaryView.startsWith(`ext.${id}.`)) app.setPrimaryView('notes', false);
	unload(id);
	await platform.removeExtension?.(id);
}

/** Re-read and re-register one installed extension from host storage. */
export async function reload(id: string): Promise<void> {
	const list = (await platform.listExtensions?.()) ?? [];
	const found = list.find((e) => e.manifest.id === id);
	if (found) await loadOne(found);
	else unload(id);
}
