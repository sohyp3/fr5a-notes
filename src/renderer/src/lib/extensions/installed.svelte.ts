import {
	EXT_API,
	type ExtAiAccess,
	type ExtDefinition,
	type ExtHttpRequest,
	type ExtHttpResponse,
	type ExtManifest,
	type ExtNote,
	type ExtPackageFile,
	type ExtensionHost,
	type FolderPrivacy,
	type InstalledExt,
	type SaveFileResult,
	type WidgetContent
} from '../../../../shared/extApi';
import { isValidExtFileName } from '../../../../shared/extPackage';
import { cleanFolder, noteStem } from '../../../../shared/paths';
import { setAiLocal } from '../editor/markdown';
import { getAiSettings } from '../harness/config.svelte';
import { stringifyFrontmatter } from '../harness/frontmatter';
import { folderPrivacy } from '../harness/privacy';
import type { Tool } from '../harness/tools';
import { ICONS, type IconName } from '../icons';
import { platform } from '../platform';
import { canFetchDirect } from '../platform/connect';
import { getAppState } from '../stores/app.svelte';
import { agentFeed } from './agentFeed';
import { bridgeExtTools, toolPrefix, validateExtTools } from './extTools';
import {
	extensions,
	loadExtState,
	saveExtState,
	type AppExtension,
	type ExtensionSidePanel,
	type ExtensionToolRuntime,
	type ExtensionView,
	type MountFn
} from './registry';

const REFRESH_DEBOUNCE_MS = 300;

/** Event fired when an extension is installed or removed on this device. */
export type InstalledExtEvent =
	{ kind: 'installed'; ext: InstalledExt } | { kind: 'removed'; id: string };

/** Effective agent guide metadata for a loaded extension. */
export interface InstalledAgentDoc {
	id: string;
	name: string;
	version: string;
	folders: string[];
	marker?: string;
	doc: string;
}

/** Per-extension startup/load errors (`manifest.id` -> message), reactive for Settings. */
export const loadErrors = $state<Record<string, string>>({});

/** Installed extensions the user turned off (`manifest.id` -> true), reactive for Settings. */
export const turnedOff = $state<Record<string, true>>({});
/** Host-owned entry under the `ext` state key; the dot keeps it apart from extension ids. */
const OFF_STATE = '.off';
let offRead: Promise<void> | null = null;

function readTurnedOff(): Promise<void> {
	offRead ??= loadExtState<unknown>(OFF_STATE).then(
		(saved) => {
			if (Array.isArray(saved)) for (const id of saved) turnedOff[String(id)] = true;
		},
		() => {}
	);
	return offRead;
}

async function setTurnedOff(id: string, off: boolean): Promise<void> {
	await readTurnedOff();
	if (off === !!turnedOff[id]) return;
	if (off) turnedOff[id] = true;
	else delete turnedOff[id];
	const ids = Object.keys(turnedOff).sort();
	await saveExtState(OFF_STATE, ids.length ? ids : null);
}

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
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- snapshot registry for sync and AI, not reactive
const loadedInstalled = new Map<
	string,
	{ ext: InstalledExt; ownedFolders: () => readonly string[] }
>();
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- callback registry, never read reactively
const installedListeners = new Set<(event: InstalledExtEvent) => void>();
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- per-extension doc write queue, not reactive
const docSyncQueue = new Map<string, Promise<void>>();

/** Snapshot of currently loaded installed extensions (including `manifest.agent`). */
export function installedExtensions(): InstalledExt[] {
	return [...loadedInstalled.values()]
		.map((entry) => entry.ext)
		.sort((a, b) => a.manifest.id.localeCompare(b.manifest.id));
}

/** Loaded installed extensions that ship an agent guide, paired with their effective folders. */
export function installedAgentDocs(): InstalledAgentDoc[] {
	const docs: InstalledAgentDoc[] = [];
	for (const { ext, ownedFolders } of loadedInstalled.values()) {
		const agent = ext.manifest.agent;
		const doc = agent?.doc?.trim();
		if (!agent || !doc) continue;
		const live = ownedFolders();
		const folders = live.length > 0 ? [...live] : [...(agent.folders ?? [])];
		docs.push({
			id: ext.manifest.id,
			name: ext.manifest.name,
			version: ext.manifest.version,
			folders,
			...(agent.marker ? { marker: agent.marker } : {}),
			doc
		});
	}
	return docs.sort((a, b) => a.id.localeCompare(b.id));
}

/** Subscribe to install and uninstall events for extensions on this device; returns unsubscribe. */
export function onInstalledChanged(cb: (event: InstalledExtEvent) => void): () => void {
	installedListeners.add(cb);
	return () => {
		installedListeners.delete(cb);
	};
}

function notifyInstalledChanged(event: InstalledExtEvent): void {
	for (const cb of [...installedListeners]) {
		try {
			cb(event);
		} catch {
			/* isolate listener errors */
		}
	}
}

/** Format the mirrored `.fr5a/extensions/<id>.md` file for an extension, or `null` without an agent doc. */
export function formatAgentDocFile(
	manifest: ExtManifest,
	folders?: readonly string[]
): string | null {
	const doc = manifest.agent?.doc?.trim();
	if (!doc) return null;
	const rawFolders = folders?.length ? folders : manifest.agent?.folders;
	const cleanFolders = rawFolders
		? rawFolders
				.map((f) => f.trim().replace(/^\/+|\/+$/g, ''))
				.filter((f, i, arr) => Boolean(f) && arr.indexOf(f) === i)
		: [];
	const marker = manifest.agent?.marker?.trim() || undefined;
	return (
		stringifyFrontmatter({
			id: manifest.id,
			name: manifest.name,
			version: manifest.version,
			folders: cleanFolders.length ? cleanFolders : undefined,
			marker
		}) +
		'\n' +
		doc +
		'\n'
	);
}

async function syncAgentDocNow(manifest: ExtManifest, folders?: readonly string[]): Promise<void> {
	if (!getAppState().workspace) return;
	const text = formatAgentDocFile(manifest, folders);
	if (!text) return;
	const rel = `extensions/${manifest.id}.md`;
	try {
		const existing = await platform.readMeta(rel);
		if (existing === text) return;
		await platform.writeMeta(rel, text);
	} catch {
		// A read-only or unmounted workspace must never block loading an extension.
	}
}

function syncAgentDoc(manifest: ExtManifest, folders?: readonly string[]): Promise<void> {
	const id = manifest.id;
	const prev = docSyncQueue.get(id) ?? Promise.resolve();
	const next = prev.then(() => syncAgentDocNow(manifest, folders));
	const settled = next.catch(() => {});
	docSyncQueue.set(id, settled);
	void settled.finally(() => {
		if (docSyncQueue.get(id) === settled) docSyncQueue.delete(id);
	});
	return next;
}

// --- home-screen widget (Android) -------------------------------------------

/** Host-owned entry under the `ext` state key: which extension owns the widget. */
const WIDGET_STATE = 'widget';
const WIDGET_LINES = 4;
const WIDGET_TEXT_MAX = 60;

/** Installed extension ids on this device (a stored widget owner that's gone is free). */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never read reactively
const knownIds = new Set<string>();
/** The widget's owner: `undefined` until read from state, null when free. */
let widgetOwner: string | null | undefined;
let ownerRead: Promise<string | null> | null = null;
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- callback registry, never read reactively
const widgetListeners = new Map<string, Set<(action: string) => void>>();
/** Actions that arrived before the owner subscribed. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- queue, never read reactively
const widgetQueue = new Map<string, string[]>();
let widgetActionsStarted = false;

function readWidgetOwner(): Promise<string | null> {
	if (widgetOwner !== undefined) return Promise.resolve(widgetOwner);
	ownerRead ??= loadExtState<{ owner?: unknown }>(WIDGET_STATE).then(
		(saved) => {
			widgetOwner ??= typeof saved?.owner === 'string' ? saved.owner : null;
			return widgetOwner;
		},
		() => (widgetOwner ??= null)
	);
	return ownerRead;
}

function setWidgetOwner(owner: string | null): Promise<void> {
	widgetOwner = owner;
	return saveExtState(WIDGET_STATE, owner ? { owner } : null);
}

function widgetText(value: unknown): string {
	return String(value ?? '')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, WIDGET_TEXT_MAX);
}

/** Only the fields the widget draws, as plain strings, at most four lines. */
export function cleanWidgetContent(content: WidgetContent): WidgetContent {
	if (typeof content !== 'object' || content === null)
		throw new Error('Widget content must be an object or null.');
	const lines = Array.isArray(content.lines) ? content.lines.slice(0, WIDGET_LINES) : [];
	return {
		title: widgetText(content.title),
		lines: lines.map((l) => ({ label: widgetText(l?.label), value: widgetText(l?.value) })),
		button: {
			label: widgetText(content.button?.label) || 'Open',
			action: widgetText(content.button?.action)
		}
	};
}

function deliverWidgetAction(action: string): void {
	void readWidgetOwner().then((owner) => {
		if (!owner) return;
		const subs = widgetListeners.get(owner);
		if (subs?.size) {
			for (const cb of [...subs]) cb(action);
			return;
		}
		const queued = widgetQueue.get(owner) ?? [];
		queued.push(action);
		widgetQueue.set(owner, queued);
	});
}

/**
 * Route widget button presses to the widget's owner: the action that launched the app
 * (cold start) and live ones. Runs once, after installed extensions have loaded.
 */
function startWidgetActions(): void {
	if (widgetActionsStarted || !platform.onWidgetAction) return;
	widgetActionsStarted = true;
	platform.onWidgetAction(deliverWidgetAction);
	void platform
		.widgetLaunchAction?.()
		.then((action) => {
			if (action) deliverWidgetAction(action);
		})
		.catch(() => {});
}

function createWidgetApi(
	manifest: ExtManifest,
	trackCleanup: (off: () => void) => () => void
): ExtensionHost['widget'] {
	const setWidget = platform.setWidget;
	if (!setWidget || !manifest.permissions?.includes('widget')) return undefined;
	const id = manifest.id;
	return {
		async set(content: WidgetContent | null): Promise<void> {
			const owner = await readWidgetOwner();
			if (owner && owner !== id && knownIds.has(owner)) {
				const msg = `The home-screen widget is already used by the "${owner}" extension.`;
				loadErrors[id] = msg;
				throw new Error(msg);
			}
			if (content === null) {
				await setWidget(null);
				if (owner === id) await setWidgetOwner(null);
				return;
			}
			await setWidget(cleanWidgetContent(content));
			if (owner !== id) await setWidgetOwner(id);
		},
		onAction(cb: (action: string) => void): () => void {
			let subs = widgetListeners.get(id);
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- callback set, never read reactively
			if (!subs) widgetListeners.set(id, (subs = new Set()));
			subs.add(cb);
			const queued = widgetQueue.get(id);
			if (queued) {
				widgetQueue.delete(id);
				for (const action of queued) cb(action);
			}
			return trackCleanup(() => subs.delete(cb));
		}
	};
}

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

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateDefinition(raw: unknown, extId: string): ExtDefinition {
	if (!isPlainObject(raw)) throw new Error('Extension entry must define an object.');
	const def = raw;
	if (def.views !== undefined) {
		if (!Array.isArray(def.views)) throw new Error('Extension views must be an array.');
		for (const v of def.views) {
			if (
				!isPlainObject(v) ||
				typeof v.id !== 'string' ||
				!v.id.trim() ||
				typeof v.label !== 'string' ||
				typeof v.mount !== 'function' ||
				(v.side !== undefined && typeof v.side !== 'boolean') ||
				(v.sideMount !== undefined && typeof v.sideMount !== 'function') ||
				(v.sideWidth !== undefined &&
					(typeof v.sideWidth !== 'number' || !Number.isFinite(v.sideWidth)))
			) {
				throw new Error('Invalid extension view definition.');
			}
		}
	}
	if (def.sidePanels !== undefined) {
		if (!Array.isArray(def.sidePanels)) throw new Error('Extension sidePanels must be an array.');
		for (const p of def.sidePanels) {
			if (
				!isPlainObject(p) ||
				typeof p.id !== 'string' ||
				!p.id.trim() ||
				typeof p.label !== 'string' ||
				typeof p.mount !== 'function' ||
				(p.width !== undefined && (typeof p.width !== 'number' || !Number.isFinite(p.width))) ||
				(p.viewId !== undefined && (typeof p.viewId !== 'string' || !p.viewId.trim()))
			) {
				throw new Error('Invalid extension side panel definition.');
			}
		}
	}
	if (def.settings !== undefined) {
		if (!Array.isArray(def.settings))
			throw new Error('Extension settings sections must be an array.');
		for (const s of def.settings) {
			if (
				!isPlainObject(s) ||
				typeof s.id !== 'string' ||
				!s.id.trim() ||
				typeof s.label !== 'string' ||
				typeof s.desc !== 'string' ||
				typeof s.mount !== 'function'
			) {
				throw new Error('Invalid extension settings section definition.');
			}
		}
	}
	if (def.modes !== undefined) {
		if (!Array.isArray(def.modes)) throw new Error('Extension modes must be an array.');
		for (const m of def.modes) {
			const name = typeof m === 'object' && m !== null ? (m as { name?: unknown }).name : undefined;
			const tools =
				typeof m === 'object' && m !== null ? (m as { tools?: unknown }).tools : undefined;
			if (
				!isPlainObject(m) ||
				typeof name !== 'string' ||
				!name.trim() ||
				name.trim().startsWith('/') ||
				/\s/.test(name.trim()) ||
				typeof m.description !== 'string' ||
				!m.description.trim() ||
				typeof m.prompt !== 'string' ||
				!m.prompt.trim() ||
				(tools !== undefined &&
					tools !== null &&
					(!Array.isArray(tools) || tools.some((x) => typeof x !== 'string' || !x.trim())))
			) {
				throw new Error('Invalid extension mode definition.');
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

/** How many of an extension's screens are mounted (`manifest.id` -> count). */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never read reactively
const mounted = new Map<string, number>();

/** One of its screens is open, or kept running behind another (a timer). */
export const isOnScreen = (id: string): boolean => !!mounted.get(id);

/** `mount`, counted while it lasts. */
function counted<A extends unknown[]>(
	id: string,
	mount: (...args: A) => void | (() => void)
): (...args: A) => () => void {
	return (...args) => {
		const destroy = mount(...args);
		mounted.set(id, (mounted.get(id) ?? 0) + 1);
		return () => {
			mounted.set(id, (mounted.get(id) ?? 1) - 1);
			if (typeof destroy === 'function') destroy();
		};
	};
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
	const count = (mount: MountFn) => counted(manifest.id, mount);
	const extTools = validateExtTools(def.tools ?? [], manifest.id);
	const chatViews = def.chatViews ?? {};
	const views: ExtensionView[] = [];
	const sidePanels: ExtensionSidePanel[] = [];
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local lookup set
	const explicitSideIds = new Set((def.sidePanels ?? []).map((p) => p.id));

	for (const v of def.views ?? []) {
		const viewId = `${prefix}.${v.id}`;
		const autoSideId = v.side && !explicitSideIds.has(v.id) ? `${prefix}.${v.id}` : undefined;
		const matchedPanel = (def.sidePanels ?? []).find((p) => p.viewId === v.id || p.id === v.id);
		const sidePanelId = autoSideId ?? (matchedPanel ? `${prefix}.${matchedPanel.id}` : undefined);
		views.push({
			id: viewId,
			label: v.label,
			icon: resolveExtIcon(v.icon),
			...(sidePanelId ? { sidePanelId } : {}),
			mount: count((el) => v.mount(el, host))
		});
		if (autoSideId) {
			const sideFn = v.sideMount ?? v.mount;
			sidePanels.push({
				id: autoSideId,
				label: v.label,
				icon: resolveExtIcon(v.icon),
				...(v.sideWidth ? { width: v.sideWidth } : {}),
				viewId,
				mount: count((el) => sideFn(el, host))
			});
		}
	}

	for (const p of def.sidePanels ?? []) {
		sidePanels.push({
			id: `${prefix}.${p.id}`,
			label: p.label,
			icon: resolveExtIcon(p.icon),
			...(p.width ? { width: p.width } : {}),
			...(p.viewId ? { viewId: `${prefix}.${p.viewId}` } : {}),
			mount: count((el) => p.mount(el, host))
		});
	}

	return {
		id: prefix,
		views,
		...(sidePanels.length ? { sidePanels } : {}),
		settings: (def.settings ?? []).map((s) => ({
			id: `${prefix}.${s.id}`,
			label: s.label,
			icon: resolveExtIcon(s.icon),
			desc: s.desc,
			mount: count((el) => s.mount(el, host))
		})),
		...(def.modes?.length
			? {
					modes: def.modes.map((m) => ({
						name: m.name.trim(),
						description: m.description.trim(),
						tools: m.tools ? [...m.tools] : null,
						output: 'chat' as const,
						provider: '',
						prompt: m.prompt.trim()
					}))
				}
			: {}),
		...(extTools.length || def.docs
			? {
					tools: (hostTools: readonly Tool[], runtime?: ExtensionToolRuntime) =>
						bridgeExtTools(extTools, hostTools, {
							host,
							runtime,
							access: ai.access?.() ?? 'all',
							docs: def.docs,
							views: chatViews,
							viewPrefix: prefix,
							prefix: toolPrefix(manifest.id),
							label: manifest.name
						})
				}
			: {}),
		ownedFolders,
		agentDoc: () => {
			const agent = manifest.agent;
			if (!agent?.doc?.trim()) return null;
			const live = ownedFolders();
			return {
				id: manifest.id,
				name: manifest.name,
				folders: live.length ? [...live] : [...(agent.folders ?? [])],
				...(agent.marker ? { marker: agent.marker } : {}),
				doc: agent.doc.trim()
			};
		},
		...(ai.blocked ? { aiBlockedFolders: ai.blocked } : {}),
		chatViews: Object.fromEntries(
			Object.entries(chatViews).map(([name, mount]) => [
				name,
				counted(manifest.id, (el: HTMLElement, data: unknown) => mount(el, data, host))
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

// --- network, secrets and the AI chat ----------------------------------------

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
const HTTP_TIMEOUT = 20_000;

async function extRequest(req: ExtHttpRequest): Promise<ExtHttpResponse> {
	let url: URL;
	try {
		url = new URL(req.url);
	} catch {
		throw new Error('Invalid address.');
	}
	if (
		url.protocol !== 'https:' &&
		!(url.protocol === 'http:' && LOCAL_HOSTS.includes(url.hostname))
	)
		throw new Error('The address must start with https://.');
	// The browser build's CSP blocks every origin it wasn't built with.
	if (platform.platform === 'web' && !canFetchDirect(url.href))
		throw new Error(
			`The browser version can’t connect to ${url.host}. Use fr5a on your computer or phone.`
		);
	return platform.httpFetch({
		url: url.href,
		method: req.method === 'POST' ? 'POST' : 'GET',
		headers: req.headers,
		body: req.body,
		timeoutMs: req.timeoutMs ?? HTTP_TIMEOUT
	});
}

const SECRET_NAME_RE = /^[a-z][a-z0-9_-]{0,39}$/;

function secretKey(extId: string, name: string): string {
	if (!SECRET_NAME_RE.test(name)) throw new Error(`Invalid secret name "${name}".`);
	return `ext.${extId}.${name}`;
}

/** The assistant an extension provides, else the app's own AI pane. */
async function askAssistant(text: string, agentId?: string): Promise<boolean> {
	const message = text.trim();
	if (!message) return false;
	const sent = extensions.ask(message, agentId);
	if (sent) return sent;
	const app = getAppState();
	if (!app.aiPane) return false;
	const { getHarness } = await import('../harness/harness.svelte');
	const harness = getHarness();
	await harness.init();
	if (!harness.tab || harness.tab.running || !harness.providerFor(harness.tab)) return false;
	app.openHarness();
	void harness.send(message);
	return true;
}

// --- host API factory --------------------------------------------------------

export interface HostHooks {
	/** Called when the extension updates its owned workspace folders via `host.notes.own(...)`. */
	onOwn?(folders: string[]): void;
	/** Called when the extension changes the folders it keeps from the AI (`host.ai.block`). */
	onAiBlock?(folders: string[]): void;
	/** Register a teardown callback to run when this extension is unloaded. */
	onDispose?(fn: () => void): void;
	/** Install timestamp used to cache-bust non-blob script URLs across hot updates. */
	stamp?: number;
}

/** Append a version query param so hot-reinstalling an extension never executes cached JS. */
function cacheBust(url: string, stamp?: number): string {
	if (!stamp || url.startsWith('blob:') || url.startsWith('data:')) return url;
	return `${url}${url.includes('?') ? '&' : '?'}v=${stamp}`;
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

	const ensureFolder = async (folderPath: string): Promise<boolean> => {
		const cleaned = cleanFolder(folderPath);
		if (!cleaned) return false;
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
		return created;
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
				if (app.sealsNew(dir) || app.folderEncrypted(dir) || isPendingEncrypted(dir)) {
					if (!app.vault?.hasKey)
						throw new Error('Encryption key is required to create a note in an encrypted folder.');
					body = await app.vault.encrypt(withMarker);
				}
				if (dir && !app.folderExists(dir)) await ensureFolder(dir);
				const stem = noteStem(fileName) || 'Untitled';
				const meta = await platform.createNote(stem, dir, body);
				for (const p of [...pendingEncrypted]) {
					if (dir === p || dir.startsWith(`${p}/`)) pendingEncrypted.delete(p);
				}
				await app.refresh();
				return meta.id;
			},
			async createFolder(folderPath: string): Promise<void> {
				if (await ensureFolder(folderPath)) await app.refresh();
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
				return trackCleanup(
					app.onDismiss(() => {
						// Ignore Back while a host overlay (Settings, Changes, Graph) is on top,
						// unless this extension's primary view or side panel is the active surface.
						if (app.view !== 'editor') return false;
						const inView = app.activeView?.id.startsWith(`${stateId}.`) ?? false;
						const inSide = app.activeSidePanel?.id.startsWith(`${stateId}.`) ?? false;
						if (!inView && !inSide) return false;
						return cb();
					})
				);
			},
			showView(id: string): void {
				app.setPrimaryView(`ext.${manifest.id}.${id}`);
			},
			openSidePanel(id?: string): void {
				if (id) {
					app.openSidePanel(`ext.${manifest.id}.${id}`);
					return;
				}
				const first = app.sidePanels.find((p) => p.id.startsWith(`${stateId}.`));
				if (first) app.openSidePanel(first.id);
			},
			closeSidePanel(): void {
				if (app.activeSidePanel?.id.startsWith(`${stateId}.`)) app.closeSidePanel();
			},
			isSidePanelOpen(id?: string): boolean {
				const cur = app.activeSidePanel;
				if (!cur) return false;
				return id ? cur.id === `ext.${manifest.id}.${id}` : cur.id.startsWith(`${stateId}.`);
			}
		},
		agents: {
			list: () => agentFeed.list(),
			recentEvents: () => agentFeed.recentEvents(),
			onRoster: (cb) => trackCleanup(agentFeed.onRoster(cb)),
			onEvent: (cb) => trackCleanup(agentFeed.onEvent(cb)),
			ask: askAssistant
		},
		http: manifest.permissions?.includes('network') ? { request: extRequest } : undefined,
		secrets: {
			get: async (name) => platform.getSecret(secretKey(manifest.id, name)),
			set: async (name, value) => platform.setSecret(secretKey(manifest.id, name), value)
		},
		widget: createWidgetApi(manifest, trackCleanup),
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
				return runScript(cacheBust(url, hooks?.stamp));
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
	loadedInstalled.delete(id);
	delete loadErrors[id];
	delete aiOffers[id];
	if (off) off();
}

let loadSeq = 0;

async function loadOne(ext: InstalledExt): Promise<void> {
	const id = ext.manifest.id;
	unload(id);
	await readTurnedOff();
	if (turnedOff[id]) return;
	const stamp = Math.max(ext.installedAt || 0, Date.now()) * 1000 + (++loadSeq % 1000);
	const disposers: (() => void)[] = [];
	let registered = false;
	const disposeHost = () => {
		registered = false;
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
		const def = validateDefinition(await runScript(cacheBust(url, stamp)), id);

		let owned = $state.raw<string[]>([]);
		let blocked = $state.raw<string[]>([]);
		const host = createHost(ext.manifest, {
			onOwn: (folders) => {
				const prev = owned;
				owned = folders;
				if (
					registered &&
					ext.manifest.agent &&
					(prev.length !== folders.length || prev.some((f, i) => f !== folders[i]))
				) {
					void syncAgentDoc(ext.manifest, folders);
				}
			},
			onAiBlock: (folders) => {
				blocked = folders;
			},
			onDispose: (fn) => disposers.push(fn),
			stamp
		});
		const appExt = toAppExtension(ext.manifest, def, host, () => owned, disposeHost, {
			blocked: () => blocked,
			access: () => getAiAccess(id)
		});
		const unregister = extensions.register(appExt);
		registered = true;
		active.set(id, unregister);
		loadedInstalled.set(id, { ext, ownedFolders: () => owned });
		delete loadErrors[id];
		if (ext.manifest.agent) void syncAgentDoc(ext.manifest, owned);
		aiOffers[id] = { tools: def.tools?.length ?? 0, docs: !!def.docs };
	} catch (err) {
		disposeHost();
		loadErrors[id] = err instanceof Error ? err.message : String(err);
	}
}

/** Load every installed extension sequentially, isolating failures per extension. */
export async function loadAllInstalled(list?: InstalledExt[]): Promise<void> {
	const items = list ?? (await platform.listExtensions?.()) ?? [];
	for (const ext of items) knownIds.add(ext.manifest.id);
	await loadAiAccess();
	for (const ext of items) await loadOne(ext);
	if (items.some((e) => e.manifest.permissions?.includes('widget'))) startWidgetActions();
}

/** Install (or replace) a package and register it immediately without restarting. */
export async function installNow(pkg: ExtPackageFile): Promise<InstalledExt> {
	if (!platform.installExtension)
		throw new Error('This host does not support installing extensions.');
	const installed = await platform.installExtension(pkg);
	knownIds.add(installed.manifest.id);
	await loadAiAccess();
	await loadOne(installed);
	if (installed.manifest.permissions?.includes('widget')) {
		startWidgetActions();
	} else if (platform.setWidget && (await readWidgetOwner()) === installed.manifest.id) {
		await setWidgetOwner(null);
		await platform.setWidget(null).catch(() => {});
	}
	notifyInstalledChanged({ kind: 'installed', ext: installed });
	return installed;
}

/** Leave the extension's screens, unregister it and give up the widget if it's its own. */
async function stop(id: string): Promise<void> {
	const app = getAppState();
	if (app.activeSidePanel?.id.startsWith(`ext.${id}.`)) app.closeSidePanel();
	if (app.primaryView.startsWith(`ext.${id}.`)) {
		if (app.labs) app.setPrimaryView('notes', false);
		else {
			const fallback = app.primaryViews.find((v) => !v.id.startsWith(`ext.${id}.`));
			if (fallback) app.setPrimaryView(fallback.id, false);
		}
	}
	unload(id);
	widgetQueue.delete(id);
	// Without its owner the widget is empty.
	if (platform.setWidget && (await readWidgetOwner()) === id) {
		await setWidgetOwner(null);
		await platform.setWidget(null).catch(() => {});
	}
}

/**
 * Turn an installed extension off (it stays installed, with its state, and isn't loaded at the
 * next starts either) or on again. Updating one that's off leaves it off.
 */
export async function setEnabled(id: string, on: boolean): Promise<void> {
	await setTurnedOff(id, !on);
	if (on) {
		await reload(id);
		const widget = loadedInstalled.get(id)?.ext.manifest.permissions?.includes('widget');
		if (widget) startWidgetActions();
	} else await stop(id);
}

/** Unregister an installed extension, leave its view/side panel if active, and remove its files. */
export async function uninstall(id: string): Promise<void> {
	await stop(id);
	knownIds.delete(id);
	await setTurnedOff(id, false);
	// Keep `.fr5a/extensions/<id>.md` in the vault so synced data notes remain understandable.
	await platform.removeExtension?.(id);
	notifyInstalledChanged({ kind: 'removed', id });
}

/** Re-read and re-register one installed extension from host storage. */
export async function reload(id: string): Promise<void> {
	const list = (await platform.listExtensions?.()) ?? [];
	const found = list.find((e) => e.manifest.id === id);
	if (found) await loadOne(found);
	else unload(id);
}
