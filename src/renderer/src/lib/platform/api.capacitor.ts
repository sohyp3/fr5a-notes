import { App } from '@capacitor/app';
import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { Directory, Encoding, Filesystem, type FileInfo } from '@capacitor/filesystem';
import { Preferences } from '@capacitor/preferences';
import { SecureStorage as NativeSecureStorage } from '@aparajita/capacitor-secure-storage';
import { buildTagTree, parseTags } from '../../../../main/tags';
import type {
	ConflictFile,
	GitOpResponse,
	GitStash,
	HttpRequest,
	HttpResponse,
	NoteMeta,
	SyncRepo,
	StateKey,
	SyncResponse,
	SyncResult
} from '../../../../shared/types';
import webHttp from 'isomorphic-git/http/web';
import { createCapFs, isWeb, moveDir, setFileMtime } from './git/capFs';
import { createCapHttp, toBase64, fromBase64 } from './git/capHttp';
import { classify, createIsoGitSync, GitSyncError } from './git/isoGit';
import { createLock, LOCK_WAIT } from '../../../../shared/lock';
import {
	byRepo,
	connectRoot,
	createMultiSync,
	isReadOnlyRepo,
	nestedIgnores,
	repoOf,
	syncOrder,
	withNestedIgnored
} from '../../../../shared/multiSync';
import {
	APP_DIR,
	folderDeleteError,
	folderMoveError,
	isAppAssetPath,
	isAppNotePath,
	isAssetPathAllowed,
	isHiddenPath,
	isCsvPath,
	isNotePath,
	isScannedPath,
	noteExt,
	noteFileStem,
	noteMoveError
} from '../../../../shared/paths';
import {
	storageMoveError,
	storageRewriteError,
	type StorageResult
} from '../../../../shared/storageMigration';
import {
	DAMAGED_POLICY,
	filePathError,
	INCOMING,
	INCOMING_DIR,
	modeOf,
	neverSynced,
	parsePolicy,
	POLICY_FILE,
	type SyncFile,
	type SyncPolicy
} from '../../../../shared/syncPolicy';
import type { PlatformApi } from './types';
import { updateApi } from './updates';
import type {
	ExtPackageFile,
	InstalledExt,
	SaveFileResult,
	WidgetContent
} from '../../../../shared/extApi';
import { EXT_ID_RE, isValidExtFileName, parseExtPackage } from '../../../../shared/extPackage';
import { noteSnippet } from '../../../../shared/snippet';
import { csvSnippet } from '../../../../shared/csvMeta';
import { isEncryptedNote } from '../../../../shared/encrypted';
import { markdownBody } from '../../../../shared/frontmatter';

/**
 * Mobile host (Capacitor, Android and iOS). Notes live in `notes/` (another
 * space's in `spaces/<id>/notes/`, see docs/extensions.md → Spaces) under
 * app-private storage (Directory.Data — app files on Android, the app's
 * Documents folder on iOS) — the folder a git working copy will be cloned into
 * once sync lands. No SAF, no storage permissions. The note index is in-memory,
 * rebuilt from disk on launch, on resume and after every sync. There is no
 * window chrome, so the window controls are simply absent.
 *
 * Git sync runs isomorphic-git over Capacitor Filesystem + native HTTP; the
 * GitHub token lives only in Keystore/Keychain-backed secure storage.
 *
 * The web build runs this same host on Capacitor's web platform (`web`, see
 * `webHost`): Filesystem is IndexedDB, Preferences is localStorage, HTTP is the
 * browser's `fetch` (so CORS and the CSP's `connect-src` apply), and the
 * native-only plugins degrade. Every difference is behind that check.
 */

const DIR = Directory.Data;
/** The default space's notes, relative to Directory.Data. */
export const NOTES_ROOT = 'notes';
/** Other spaces: `spaces/<id>/notes`. */
const SPACES_ROOT = 'spaces';
const SPACE_ID_RE = /^[a-z0-9]{1,64}$/;
const notesRoot = (space: string | null) =>
	space === null ? NOTES_ROOT : `${SPACES_ROOT}/${space}/notes`;
/** Per-device installed extensions, relative to Directory.Data (never synced). */
export const EXT_ROOT = 'extensions';
const TRASH_DIR = '.fr5a_trash';
/** Hidden app folder (sessions, skills, images, maps); the walk only enters its `chats/`. */
const META_DIR = APP_DIR;
const STATE_PREFIX = 'fr5a:';
/** The open space's id (none: the default space). */
const SPACE_KEY = `${STATE_PREFIX}space`;
/** The space taking over the default one's data, while that's under way (`settleAdoption`). */
const ADOPT_KEY = `${STATE_PREFIX}spaceAdopt`;
/** What a space's state and secret names start with (nothing in the default space). */
const spaceMark = (space: string | null) => (space === null ? '' : `@${space}:`);
/** State names that belong to the device, not to a space. */
const SHARED_STATE = ['theme', 'space', 'spaceAdopt'];
const CHANGE_DEBOUNCE = 120;

/**
 * App-local native plugin: opens the system print UI for the rendered WebView
 * (Android's print service; iOS's `UIPrintInteractionController`). The twins are
 * `android/app/…/PdfExportPlugin.java` and `packaging/ios/PdfExportPlugin.swift`.
 */
const PdfExport = registerPlugin<{
	print(options: { jobName: string }): Promise<void>;
}>('PdfExport');

/**
 * App-local native plugin for the generic home-screen widget (Android only):
 * `android/app/…/HomeWidgetPlugin.java` + `HomeWidget.java`.
 */
const HomeWidget = registerPlugin<{
	set(options: { content: WidgetContent | null }): Promise<void>;
	getLaunchAction(): Promise<{ action?: string | null }>;
	addListener(
		event: 'action',
		cb: (data: { action?: string }) => void
	): Promise<{ remove(): Promise<void> }>;
}>('HomeWidget');

/** `PlatformApi`'s widget methods on Android; other Capacitor hosts leave them undefined. */
function widgetApi(): Pick<PlatformApi, 'setWidget' | 'onWidgetAction' | 'widgetLaunchAction'> {
	if (Capacitor.getPlatform() !== 'android') return {};
	return {
		async setWidget(content) {
			await HomeWidget.set({ content });
		},
		onWidgetAction(cb) {
			const handle = HomeWidget.addListener('action', (data) => {
				if (typeof data?.action === 'string' && data.action) cb(data.action);
			});
			return () => void handle.then((h) => h.remove());
		},
		async widgetLaunchAction() {
			const { action } = await HomeWidget.getLaunchAction();
			return typeof action === 'string' && action ? action : null;
		}
	};
}

// --- pure helpers (mirror main/fileService.ts) -------------------------------

function extname(p: string): string {
	const base = p.slice(p.lastIndexOf('/') + 1);
	const dot = base.lastIndexOf('.');
	return dot > 0 ? base.slice(dot) : '';
}

function basename(p: string, ext = ''): string {
	const base = p.slice(p.lastIndexOf('/') + 1);
	return ext && base.endsWith(ext) ? base.slice(0, -ext.length) : base;
}

function dirname(p: string): string {
	const i = p.lastIndexOf('/');
	return i === -1 ? '' : p.slice(0, i);
}

function join(...parts: string[]): string {
	return parts.filter(Boolean).join('/');
}

function isNote(p: string): boolean {
	return isNotePath(p);
}

const LOCKED_RE = /^\s*<!--\s*locked:\s*true\s*-->\s*$/im;
const AI_LOCAL_RE = /^\s*<!--\s*ai:\s*local\s*-->\s*$/im;

/** Normalise a caller-supplied folder to a safe, workspace-relative path. */
export function safeSubdir(folder: string): string {
	const out: string[] = [];
	for (const seg of folder.replace(/\\/g, '/').split('/')) {
		if (!seg || seg === '.') continue;
		if (seg === '..') out.pop();
		else out.push(seg);
	}
	return out.join('/');
}

/** Derive list metadata from a note's raw contents (same rules as desktop). */
export function buildMeta(id: string, absPath: string, raw: string, mtime: number): NoteMeta {
	// CSV: table text, no metadata comments, tags or encryption (shared/csvMeta.ts).
	if (isCsvPath(id))
		return {
			id,
			absPath,
			title: basename(id, extname(id)),
			snippet: csvSnippet(raw),
			mtime,
			tags: [],
			pinned: false,
			locked: false,
			aiLocal: false,
			encrypted: false
		};
	const pinned = /^\s*<!--\s*pinned:\s*true\s*-->\s*$/im.test(raw);
	const locked = LOCKED_RE.test(raw);
	const aiLocal = AI_LOCAL_RE.test(raw);
	// Encrypted: only ciphertext here. The renderer shows the real title once unlocked.
	if (isEncryptedNote(raw)) {
		const title = basename(id, extname(id));
		return {
			id,
			absPath,
			title,
			snippet: '',
			mtime,
			tags: [],
			pinned,
			locked,
			aiLocal,
			encrypted: true
		};
	}
	const body = markdownBody(raw).replace(
		/^\s*<!--\s*(?:dir:\s*(?:rtl|ltr)|pinned:\s*(?:true|false)|locked:\s*(?:true|false)|ai:\s*local)\s*-->\s*$/gim,
		''
	);
	let title = '';
	for (const line of body.split('\n')) {
		const t = line.trim();
		// Comment lines (highlights, image sizes) are never the title.
		if (!t || /^<!--.*-->$/.test(t)) continue;
		title = t.replace(/^#{1,6}\s*/, '');
		break;
	}
	if (!title) title = basename(id, extname(id));
	const snippet = noteSnippet(body);
	return {
		id,
		absPath,
		title,
		snippet,
		mtime,
		tags: parseTags(body),
		pinned,
		locked,
		aiLocal,
		encrypted: false
	};
}

function sortNotes(notes: NoteMeta[]): NoteMeta[] {
	return notes.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.mtime - a.mtime);
}

/** Keystore-backed secure storage key prefix for harness secrets (API keys). */
const SECRET_PREFIX = 'secret:';
/** Same, for secrets that belong to the device rather than a space. */
const DEVICE_SECRET_PREFIX = 'device:';

interface KeyStore {
	getItem(key: string): Promise<string | null>;
	setItem(key: string, value: string): Promise<void>;
	remove(key: string): Promise<unknown>;
	keys(): Promise<string[]>;
}

const webStore = (storage: () => Storage): KeyStore => ({
	getItem: async (key) => storage().getItem(STATE_PREFIX + key),
	setItem: async (key, value) => storage().setItem(STATE_PREFIX + key, value),
	remove: async (key) => storage().removeItem(STATE_PREFIX + key),
	keys: async () => {
		const all = Array.from({ length: storage().length }, (_, i) => storage().key(i) ?? '');
		return all.filter((k) => k.startsWith(STATE_PREFIX)).map((k) => k.slice(STATE_PREFIX.length));
	}
});

/**
 * Web secrets (API keys, sync tokens) live in sessionStorage. The secure-storage
 * plugin's web build is plain localStorage, which keeps them in clear text on
 * disk for good; a browser has nothing like Keystore / Keychain. sessionStorage
 * holds them for this tab's session only, then the user signs in again (the
 * paid app's own login can hand them back).
 */
const sessionSecrets = webStore(() => sessionStorage);

/** Web device secrets: localStorage, so they survive closing the tab. */
const localSecrets = webStore(() => localStorage);

/** Per-device state, by name without `STATE_PREFIX`. */
const stateStore: KeyStore = {
	getItem: async (name) => (await Preferences.get({ key: STATE_PREFIX + name })).value,
	setItem: (name, value) => Preferences.set({ key: STATE_PREFIX + name, value }),
	remove: (name) => Preferences.remove({ key: STATE_PREFIX + name }),
	keys: async () =>
		(await Preferences.keys()).keys
			.filter((k) => k.startsWith(STATE_PREFIX))
			.map((k) => k.slice(STATE_PREFIX.length))
};

const IMAGE_TYPES: Record<string, string> = {
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
	'.svg': 'image/svg+xml',
	'.avif': 'image/avif',
	'.bmp': 'image/bmp'
};

/** Web: `fetch` with a timeout and an abort handle; non-2xx comes back as data. */
async function webRequest(
	req: HttpRequest,
	ctrl: AbortController,
	onChunk?: (text: string) => void
): Promise<HttpResponse> {
	if (!/^https?:\/\//i.test(req.url)) throw new Error(`Only http(s) URLs are allowed: ${req.url}`);
	const timer = setTimeout(() => ctrl.abort(), req.timeoutMs ?? 120_000);
	try {
		const res = await fetch(req.url, {
			method: req.method ?? (req.body ? 'POST' : 'GET'),
			headers: req.headers ?? {},
			body: req.body,
			signal: ctrl.signal
		});
		const headers: Record<string, string> = {};
		res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
		if (!onChunk || !res.body) return { status: res.status, headers, body: await res.text() };
		// Stream: 2xx bodies go to `onChunk` as they arrive (the harness parses SSE
		// from them); an error body is kept whole for the caller's message.
		const ok = res.status >= 200 && res.status < 300;
		const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
		let body = '';
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (ok) onChunk(value);
			else body += value;
		}
		return { status: res.status, headers, body };
	} finally {
		clearTimeout(timer);
	}
}

/**
 * CapacitorHttp serialises `data` itself; hand it parsed JSON for JSON bodies
 * so it isn't double-encoded as a string.
 */
function capBody(req: HttpRequest): unknown {
	if (req.body === undefined) return undefined;
	const type = Object.entries(req.headers ?? {}).find(
		([k]) => k.toLowerCase() === 'content-type'
	)?.[1];
	if (type?.includes('json')) {
		try {
			return JSON.parse(req.body);
		} catch {
			/* send as-is */
		}
	}
	return req.body;
}

/** Keystore-backed secure storage key for the GitHub personal access token. */
export const TOKEN_KEY = 'github-token';

// --- implementation ----------------------------------------------------------

export function createCapacitorPlatform(): PlatformApi {
	const web = isWeb();
	const secretStore: KeyStore = web ? sessionSecrets : NativeSecureStorage;
	const deviceStore: KeyStore = web ? localSecrets : NativeSecureStorage;
	const widget = widgetApi();
	const index = new Map<string, NoteMeta>();
	const changeListeners = new Set<() => void>();
	const doneListeners = new Set<() => void>();
	const conflictListeners = new Set<(files: ConflictFile[]) => void>();
	let rootUri = '';
	let changeTimer: ReturnType<typeof setTimeout> | null = null;

	// --- the open space: which notes folder, state and secrets everything below uses --

	/**
	 * Read once at start (`opened`) and kept until the app reloads. The one exception:
	 * when the default space is adopted, a tab that had it open follows its notes.
	 */
	let space: string | null = null;
	let root = NOTES_ROOT;
	const marked = (name: string) => spaceMark(space) + name;
	const stateName = (name: string) => (SHARED_STATE.includes(name) ? name : marked(name));

	/** One tab at a time switches, adopts or removes spaces (web; a native app has one). */
	async function exclusive<T>(op: () => Promise<T>): Promise<T> {
		// Absent outside secure contexts.
		const locks = web ? (navigator.locks as LockManager | undefined) : undefined;
		return locks ? ((await locks.request(SPACE_KEY, op)) as T) : op();
	}

	async function isDir(path: string): Promise<boolean> {
		try {
			return (await Filesystem.stat({ path, directory: DIR })).type === 'directory';
		} catch {
			return false;
		}
	}

	async function makeDir(path: string): Promise<void> {
		if (await isDir(path)) return;
		await Filesystem.mkdir({ path, directory: DIR, recursive: true });
	}

	/** Names of a space's own entries, without its mark. */
	async function namesIn(store: KeyStore, id: string | null): Promise<string[]> {
		const mark = spaceMark(id);
		const all = await store.keys();
		if (id !== null) return all.filter((k) => k.startsWith(mark)).map((k) => k.slice(mark.length));
		return all.filter(
			(k) => !k.startsWith('@') && !k.startsWith(DEVICE_SECRET_PREFIX) && !SHARED_STATE.includes(k)
		);
	}

	/** Copy the default space's state and secrets into space `id`. */
	async function copyDefaultTo(id: string): Promise<void> {
		for (const store of [stateStore, secretStore])
			for (const name of await namesIn(store, null)) {
				const value = await store.getItem(name);
				if (value !== null) await store.setItem(spaceMark(id) + name, value);
			}
	}

	/** Delete a space's state and secrets. */
	async function clearSpace(id: string | null): Promise<void> {
		for (const store of [stateStore, secretStore])
			for (const name of await namesIn(store, id)) await store.remove(spaceMark(id) + name);
	}

	const readSpaceKey = async (key: string): Promise<string | null> => {
		const { value } = await Preferences.get({ key });
		return value && SPACE_ID_RE.test(value) ? value : null;
	};

	/**
	 * Finish or undo an adoption that was started. The notes move in one step, so where they
	 * are says how far it got: moved = open the space and empty the default one (its state and
	 * secrets are copied already); not moved = drop the copies, the default space is untouched.
	 */
	async function settleAdoption(): Promise<void> {
		const id = await readSpaceKey(ADOPT_KEY);
		if (id === null) return;
		if (await isDir(notesRoot(id))) {
			await Preferences.set({ key: SPACE_KEY, value: id });
			// Again: web secrets are per tab, and this may not be the tab that started it.
			await copyDefaultTo(id);
			await clearSpace(null);
		} else await clearSpace(id);
		await Preferences.remove({ key: ADOPT_KEY });
	}

	/** The open space is known; state, secrets and `ready` wait for this. */
	const opened = exclusive(async () => {
		await settleAdoption().catch((err) => console.error('Adopting the notes failed', err));
		useSpace(await readSpaceKey(SPACE_KEY));
	});

	/** This space's secrets. */
	const secrets = {
		async getItem(name: string): Promise<string | null> {
			await opened;
			return secretStore.getItem(marked(name));
		},
		async setItem(name: string, value: string): Promise<void> {
			await opened;
			await secretStore.setItem(marked(name), value);
		},
		async remove(name: string): Promise<void> {
			await opened;
			await secretStore.remove(marked(name));
		}
	};

	/** Path under Directory.Data for a workspace-relative id. */
	const rel = (id: string) => join(root, id);
	const abs = (id: string) => join(rootUri, id);

	/** Workspace-relative id of a `.fr5a/` path (`..` can't climb out). */
	const metaId = (path: string) => join(META_DIR, safeSubdir(path));

	const emitChange = () => {
		if (changeTimer) clearTimeout(changeTimer);
		changeTimer = setTimeout(() => {
			changeTimer = null;
			for (const cb of changeListeners) cb();
		}, CHANGE_DEBOUNCE);
	};

	async function exists(id: string): Promise<boolean> {
		try {
			await Filesystem.stat({ path: rel(id), directory: DIR });
			return true;
		} catch {
			return false;
		}
	}

	/** mkdir -p that tolerates an existing directory (Capacitor throws on it). */
	async function ensureDir(id: string): Promise<void> {
		if (await exists(id)) return;
		try {
			await Filesystem.mkdir({ path: rel(id), directory: DIR, recursive: true });
		} catch (err) {
			if (!(await exists(id))) throw err;
		}
	}

	async function list(id: string): Promise<FileInfo[]> {
		try {
			return (await Filesystem.readdir({ path: rel(id), directory: DIR })).files;
		} catch {
			return [];
		}
	}

	async function readRaw(id: string): Promise<string> {
		const { data } = await Filesystem.readFile({
			path: rel(id),
			directory: DIR,
			encoding: Encoding.UTF8
		});
		return typeof data === 'string' ? data : await data.text();
	}

	/** Null when there is no such file; any other failure throws. */
	const orNull = (err: unknown): null => {
		const { code, message } = (err ?? {}) as { code?: string; message?: string };
		if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'OS-PLUG-FILE-0008') return null;
		// Capacitor's web Filesystem says it in words only.
		if (web && !code && /^(File|Entry) does not exist\.?$/.test(message ?? '')) return null;
		throw err;
	};
	const textOrNull = (id: string): Promise<string | null> => readRaw(id).catch(orNull);

	/** Refuses paths outside the notes, git's files and nested repos (there are no links here). */
	async function filePath(path: string): Promise<string> {
		const err = filePathError(path);
		if (err) throw new Error(err);
		for (let dir = dirname(path); dir; dir = dirname(dir))
			if (await exists(join(dir, '.git'))) throw new Error(`Not a file of your notes: ${path}`);
		// A name that came from a Mac may be spelled its way (NFD).
		const other = path.normalize('NFD');
		return other !== path && !(await exists(path)) && (await exists(other)) ? other : path;
	}

	async function metaFor(id: string, mtime?: number): Promise<NoteMeta> {
		const raw = await readRaw(id);
		const m = mtime ?? (await Filesystem.stat({ path: rel(id), directory: DIR })).mtime;
		return buildMeta(id, abs(id), raw, m);
	}

	/** Walk `dir`; `all` includes dot-dirs (used for the trash), else only `.fr5a/chats` of them. */
	async function walk(
		dir: string,
		all: boolean,
		onFile: (id: string, info: FileInfo) => void,
		onDir?: (id: string) => void
	): Promise<void> {
		for (const entry of await list(dir)) {
			const id = join(dir, entry.name);
			if (!all && (entry.name === 'node_modules' || !isScannedPath(id))) continue;
			if (entry.type === 'directory') {
				onDir?.(id);
				await walk(id, all, onFile, onDir);
			} else if (isNote(id)) onFile(id, entry);
		}
	}

	async function reindexFile(id: string, mtime?: number): Promise<void> {
		try {
			index.set(id, await metaFor(id, mtime));
		} catch {
			index.delete(id);
		}
	}

	/** Full rescan of the working copy into the in-memory index, whole while it runs. */
	async function scan(): Promise<void> {
		const before = new Map(index);
		// Saved, moved or deleted meanwhile: its entry is newer than this scan.
		const touched = (id: string) => index.get(id) !== before.get(id);
		const found = new Map<string, number>();
		await walk('', false, (id, info) => found.set(id, info.mtime));
		await Promise.all(
			[...found].map(async ([id, mtime]) => {
				const meta = await metaFor(id, mtime).catch(() => null);
				if (touched(id)) return;
				if (meta) index.set(id, meta);
				else index.delete(id);
			})
		);
		for (const id of before.keys()) if (!found.has(id) && !touched(id)) index.delete(id);
	}
	let scanning: Promise<void> = Promise.resolve();
	/** One scan after the other, so what's read last stays. */
	const rebuild = (): Promise<void> => (scanning = scanning.catch(() => {}).then(scan));

	/** Soft delete: move a note into the trash folder (locked notes refuse). */
	async function trash(id: string): Promise<void> {
		let raw: string | null = null;
		try {
			raw = await readRaw(id);
		} catch {
			// Missing file: nothing to protect.
		}
		if (raw !== null && LOCKED_RE.test(raw)) throw new Error(`Note is locked: ${id}`);
		const dest = await uniqueId(join(TRASH_DIR, id));
		try {
			await ensureDir(dirname(dest));
			await Filesystem.rename({ from: rel(id), to: rel(dest), directory: DIR, toDirectory: DIR });
		} catch {
			await Filesystem.deleteFile({ path: rel(id), directory: DIR }).catch(() => {});
		}
		index.delete(id);
		emitChange();
	}

	async function uniqueId(id: string): Promise<string> {
		if (!(await exists(id))) return id;
		const dir = dirname(id);
		const ext = extname(id);
		const base = basename(id, ext);
		let n = 1;
		let candidate = join(dir, `${base} ${++n}${ext}`);
		while (await exists(candidate)) candidate = join(dir, `${base} ${++n}${ext}`);
		return candidate;
	}

	/** Saves and a sync that rewrites notes wait for each other: neither loses the other's text. */
	let last: Promise<unknown> = Promise.resolve();
	function alone<T>(step: () => Promise<T>): Promise<T> {
		const run = last.then(step);
		last = run.catch(() => {});
		return run;
	}

	async function write(id: string, content: string): Promise<void> {
		await Filesystem.writeFile({
			path: rel(id),
			directory: DIR,
			data: content,
			encoding: Encoding.UTF8,
			recursive: true
		});
		await reindexFile(id);
		emitChange();
	}

	const ready = (async () => {
		await opened;
		await ensureDir('');
		rootUri = (await Filesystem.getUri({ path: root, directory: DIR })).uri.replace(
			/^file:\/\//,
			''
		);
		await rebuild();
	})();

	// --- git sync (mirrors main/syncIpc.ts: one op at a time, pending conflicts) --

	const getToken = async () => (await secrets.getItem(TOKEN_KEY)) || null;
	/** The running sync wrote notes from elsewhere; null = another operation, which always does. */
	let received: boolean | null = null;
	/** Which files git may send, kept in the root repo's git dir (never synced). */
	const POLICY = `.git/${POLICY_FILE}`;
	async function readPolicy(): Promise<SyncPolicy | null> {
		const text = await textOrNull(POLICY);
		if (text === null) return null;
		let policy: SyncPolicy | null = null;
		try {
			policy = parsePolicy(JSON.parse(text));
		} catch {
			// Reported below: never guess what may be sent.
		}
		if (!policy) throw new Error(DAMAGED_POLICY);
		return policy;
	}
	/** The working copy at workspace folder `path` ('' = the root). */
	function engine(path: string, token: () => Promise<string | null>) {
		return createIsoGitSync({
			fs: createCapFs(),
			// Web: the browser's fetch (CORS applies; the remote must allow it).
			http: web ? webHttp : createCapHttp(),
			dir: `/${join(root, path)}`,
			getToken: token,
			onReceive: () => (received = true),
			alone,
			policy: path ? undefined : readPolicy
		});
	}
	/** The root working copy; set by `useSpace`, so only after `opened` (or `ready`). */
	let git: ReturnType<typeof engine>;
	function useSpace(id: string | null): void {
		space = id;
		root = notesRoot(id);
		git = engine('', getToken);
	}

	// Nested repos (e.g. `private/` → your own server): each its own working
	// copy + token, listed in the root's .gitignore.
	const REPOS_STATE = 'syncRepos';
	const repoTokenKey = (path: string) => `token:${path}`;
	async function nestedRepos(): Promise<string[]> {
		await opened;
		const value = await stateStore.getItem(stateName(REPOS_STATE));
		try {
			return value ? (JSON.parse(value) as string[]) : [];
		} catch {
			return [];
		}
	}
	async function setNestedRepos(paths: string[]): Promise<void> {
		await opened;
		await stateStore.setItem(stateName(REPOS_STATE), JSON.stringify([...new Set(paths)].sort()));
	}
	const repoGit = (path: string) =>
		engine(path, async () => (await secrets.getItem(repoTokenKey(path))) || null);
	async function ignoreNested(paths: string[]): Promise<void> {
		for (const { repo, entries } of nestedIgnores(paths)) {
			if (!(await (repo ? repoGit(repo) : git).isRepo())) continue;
			const file = join(repo, '.gitignore');
			const current = await readRaw(file).catch(() => '');
			const next = withNestedIgnored(current, entries);
			if (next !== null)
				await Filesystem.writeFile({
					path: rel(file),
					directory: DIR,
					data: next,
					encoding: Encoding.UTF8
				});
		}
	}
	async function multi() {
		const nested = await nestedRepos();
		await ignoreNested(nested);
		const repos = syncOrder(['', ...nested]).map((path) => ({
			rel: path,
			sync: path ? repoGit(path) : git,
			readOnly: isReadOnlyRepo(path)
		}));
		return createMultiSync(repos, (code, message) => new GitSyncError(code, message));
	}

	const lock = createLock();
	/** Files of the merge currently awaiting resolve/abort, if any. */
	let pending: ConflictFile[] | null = null;

	/** Notes on disk changed: read them again before anyone asks for them. */
	async function done(): Promise<void> {
		await rebuild();
		for (const cb of doneListeners) cb();
	}

	async function guarded(
		op: () => Promise<SyncResult | void>,
		wait = LOCK_WAIT
	): Promise<SyncResponse> {
		await ready;
		if (!(await lock.take(wait)))
			return { ok: false, error: { code: 'busy', message: 'A sync is already running.' } };
		received = null;
		try {
			const result = (await op()) ?? { status: 'ok' };
			if (result.status === 'conflict') {
				// The merge wrote the notes it could settle.
				await rebuild();
				pending = result.files;
				for (const cb of conflictListeners) cb(result.files);
			} else {
				pending = null;
				if (received !== false) await done();
			}
			return { ok: true, result };
		} catch (err) {
			// Sending failed, but notes from elsewhere came in before that.
			if (received) await done();
			const e = classify(err);
			return { ok: false, error: { code: e.code, message: e.message } };
		} finally {
			lock.release();
		}
	}

	/** Stash / revert: shares the sync lock; the index is rebuilt afterwards. */
	async function gitOp(op: (nested: string[]) => Promise<void>): Promise<GitOpResponse> {
		await ready;
		if (!(await lock.take(LOCK_WAIT)))
			return { ok: false, error: 'A sync is running — try again in a moment.' };
		try {
			await op(await nestedRepos());
			return { ok: true };
		} catch (err) {
			return { ok: false, error: err instanceof Error ? err.message : String(err) };
		} finally {
			lock.release();
			await rebuild();
			emitChange();
		}
	}

	// --- switching spaces --------------------------------------------------------

	/** The app's flush (`onLeave`): writes queued edits into the space this tab has open. */
	let leave: (() => Promise<void>) | null = null;

	const checkSpaceId = (id: unknown) => {
		if (typeof id !== 'string' || !SPACE_ID_RE.test(id))
			throw new Error(`Invalid space id: ${String(id)}`);
	};

	async function openSpace(
		id: string | null,
		{ adopt = false }: { adopt?: boolean } = {}
	): Promise<void> {
		if (id !== null) checkSpaceId(id);
		await opened;
		if (id === space && (await readSpaceKey(SPACE_KEY)) === id) return;
		await ready;
		// Let a running sync finish, then keep new ones out until the reload.
		await lock.take();
		try {
			await leave?.();
			await exclusive(async () => {
				await settleAdoption();
				if (id !== null && !(await isDir(notesRoot(id)))) {
					if (adopt && (await isDir(NOTES_ROOT))) {
						await Preferences.set({ key: ADOPT_KEY, value: id });
						await copyDefaultTo(id);
						await makeDir(`${SPACES_ROOT}/${id}`);
						await moveDir(NOTES_ROOT, notesRoot(id));
						// From here the notes are the new space's, and so is a late edit in this tab.
						if (space === null) useSpace(id);
						// A failure now is picked up at the next start: the marker is still there.
						await settleAdoption().catch((err) =>
							console.error('Emptying the default space failed', err)
						);
						return;
					}
					await makeDir(notesRoot(id));
				}
				if (id === null) await Preferences.remove({ key: SPACE_KEY });
				else await Preferences.set({ key: SPACE_KEY, value: id });
				// The home-screen widget still shows the other space's content.
				await widget.setWidget?.(null).catch(() => {});
			});
		} catch (err) {
			lock.release();
			throw err;
		}
		location.reload();
	}

	async function removeSpace(id: string): Promise<void> {
		checkSpaceId(id);
		await opened;
		await exclusive(async () => {
			await settleAdoption();
			if (id === space || id === (await readSpaceKey(SPACE_KEY)))
				throw new Error('The open space can’t be removed.');
			const dir = `${SPACES_ROOT}/${id}`;
			if (await isDir(dir)) await Filesystem.rmdir({ path: dir, directory: DIR, recursive: true });
			await clearSpace(id);
		});
	}

	/** Web: another tab opened `next`. Save this tab's edits into its own space, then follow. */
	async function followSpace(next: string | null, adopted: boolean): Promise<void> {
		if (next === space) return;
		if (adopted && next !== null && space === null) {
			// The notes this tab has open moved there; its own secrets (per tab) go along.
			useSpace(next);
			for (const name of await namesIn(secretStore, null)) {
				const value = await secretStore.getItem(name);
				if (value !== null) await secretStore.setItem(marked(name), value);
				await secretStore.remove(name);
			}
		}
		await leave?.().catch(() => {});
		location.reload();
	}

	if (web) {
		let adopting: string | null = null;
		window.addEventListener('storage', (e) => {
			// Preferences prefixes its localStorage keys.
			if (e.key?.endsWith(ADOPT_KEY)) adopting = e.newValue;
			else if (e.key?.endsWith(SPACE_KEY)) {
				const next = e.newValue || null;
				const adopted = next !== null && next === adopting;
				void opened.then(() => followSpace(next, adopted));
			}
		});
		// A tab brought back from the back/forward cache got no events while it was away.
		window.addEventListener('pageshow', (e) => {
			if (e.persisted)
				void opened.then(async () => followSpace(await readSpaceKey(SPACE_KEY), false));
		});
	}

	const repoSync = (repo: string) => (repo ? repoGit(repo) : git);

	// --- web: images as blob: URLs, streamed fetch -----------------------------

	/**
	 * Web images: `convertFileSrc` can't serve IndexedDB, so a picture is read
	 * into a `blob:` URL, cached by path + mtime. Opening another note revokes
	 * the URLs nobody asked for since the last one was opened.
	 */
	const blobs = new Map<string, { mtime: number; url: Promise<string>; used: boolean }>();
	let lastRead: string | null = null;
	function blobUrl(path: string): Promise<string> {
		const id = safeSubdir(path);
		return (async () => {
			await ready;
			const { mtime } = await Filesystem.stat({ path: rel(id), directory: DIR });
			const hit = blobs.get(id);
			if (hit && hit.mtime === mtime) {
				hit.used = true;
				return hit.url;
			}
			if (hit) void hit.url.then(URL.revokeObjectURL, () => {});
			const url = (async () => {
				const { data } = await Filesystem.readFile({ path: rel(id), directory: DIR });
				const type = IMAGE_TYPES[extname(id).toLowerCase()] ?? '';
				// Saved by the app as a Blob; a picture a git checkout wrote is a Blob too.
				const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
				return URL.createObjectURL(
					type && blob.type !== type ? blob.slice(0, blob.size, type) : blob
				);
			})();
			blobs.set(id, { mtime, url, used: true });
			url.catch(() => blobs.delete(id));
			return url;
		})();
	}
	function noteSwitched(id: string): void {
		if (!web || id === lastRead) return;
		lastRead = id;
		for (const [path, b] of blobs) {
			if (b.used) b.used = false;
			else {
				blobs.delete(path);
				void b.url.then(URL.revokeObjectURL, () => {});
			}
		}
	}

	/** In-flight web requests by id, for `httpAbort`. */
	const requests = new Map<string, AbortController>();
	/** Cached `blob:` URLs for installed extension JS files on web, keyed by `<id>/<file>`. */
	const extBlobs = new Map<string, Promise<string>>();
	function revokeExtBlobs(id: string): void {
		const prefix = `${id}/`;
		for (const [key, url] of extBlobs) {
			if (!key.startsWith(prefix)) continue;
			extBlobs.delete(key);
			void url.then(
				(u) => URL.revokeObjectURL(u),
				() => {}
			);
		}
	}
	async function readExtText(path: string): Promise<string> {
		const { data } = await Filesystem.readFile({ path, directory: DIR, encoding: Encoding.UTF8 });
		return typeof data === 'string' ? data : await data.text();
	}
	async function readExtInstalledAt(extDir: string): Promise<number> {
		try {
			const raw = JSON.parse(await readExtText(`${extDir}/installed.json`)) as {
				installedAt?: unknown;
			};
			return typeof raw?.installedAt === 'number' && Number.isFinite(raw.installedAt)
				? raw.installedAt
				: 0;
		} catch {
			return 0;
		}
	}
	async function webStream(
		id: string,
		req: HttpRequest,
		onChunk: (text: string) => void
	): Promise<HttpResponse> {
		const ctrl = new AbortController();
		requests.set(id, ctrl);
		try {
			return await webRequest(req, ctrl, onChunk);
		} finally {
			requests.delete(id);
		}
	}

	void App.addListener('resume', () => {
		void ready.then(rebuild).then(() => {
			for (const cb of changeListeners) cb();
		});
	});

	async function httpFetch(req: HttpRequest): Promise<HttpResponse> {
		if (web) return webRequest(req, new AbortController());
		if (!/^https?:\/\//i.test(req.url))
			throw new Error(`Only http(s) URLs are allowed: ${req.url}`);
		const timeout = req.timeoutMs ?? 120_000;
		const res = await CapacitorHttp.request({
			url: req.url,
			method: req.method ?? (req.body ? 'POST' : 'GET'),
			headers: req.headers ?? {},
			data: capBody(req),
			responseType: 'text',
			connectTimeout: timeout,
			readTimeout: timeout
		});
		const headers: Record<string, string> = {};
		for (const [k, v] of Object.entries(res.headers ?? {})) headers[k.toLowerCase()] = String(v);
		const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '');
		return { status: res.status, headers, body };
	}

	return {
		...widget,
		...updateApi(httpFetch),
		platform: Capacitor.getPlatform(),
		conflictsInline: true,

		async getWorkspace() {
			await ready;
			return rootUri;
		},
		// Fixed app-private workspace: nothing to pick (no SAF).
		async pickWorkspace() {
			await ready;
			return rootUri;
		},

		async listNotes() {
			await ready;
			return sortNotes([...index.values()]);
		},
		async listTags() {
			await ready;
			// Saved chats (`.fr5a/chats/`) are notes, but their tags stay out of the sidebar.
			const pairs = [...index.values()]
				.filter((n) => !isAppNotePath(n.id))
				.flatMap((n) => n.tags.map((tag) => ({ tag, noteId: n.id })));
			return buildTagTree(pairs);
		},

		async readNote(id) {
			await ready;
			noteSwitched(id);
			return readRaw(id);
		},
		async writeNote(id, content, expect) {
			await ready;
			return alone(async () => {
				const disk = await readRaw(id).catch(() => null);
				// Unchanged content: skip the write so the mtime (list order) stays put.
				if (disk === content) return;
				if (expect !== undefined && disk !== null && disk !== expect) return disk;
				await write(id, content);
			});
		},
		async createNote(title = 'Untitled', folder = '', content) {
			await ready;
			const base = noteFileStem(title);
			const heading = title.trim().replace(/[/\\?%*:|"<>]/g, '-') || 'Untitled';
			const dir = safeSubdir(folder);
			return alone(async () => {
				let name = `${base}.md`;
				let n = 1;
				while (await exists(join(dir, name))) name = `${base}_${++n}.md`;
				const id = join(dir, name);
				await write(id, content ?? `# ${heading}\n\n`);
				return index.get(id) ?? metaFor(id);
			});
		},
		async deleteNote(id) {
			await ready;
			await trash(id);
		},
		async exportPdf(id) {
			const jobName = basename(id, extname(id)) || 'note';
			try {
				await PdfExport.print({ jobName });
			} catch (err) {
				// iOS before its Swift twin is registered: best-effort fallback to
				// the WKWebView's own print sheet. Android's failure is real. A
				// browser has no PdfExport at all: its own print dialog saves a PDF.
				if (Capacitor.getPlatform() !== 'ios' && !web) throw err;
				window.print();
			}
			return 'opened';
		},
		async moveNote(id, to) {
			await ready;
			const from = safeSubdir(id);
			let dest = safeSubdir(to);
			if (dest && !noteExt(dest)) dest += noteExt(from) || '.md';
			const err = noteMoveError(from, dest);
			if (err) throw new Error(err);
			if (dest === from) return from;
			dest = await uniqueId(dest);
			await ensureDir(dirname(dest));
			await Filesystem.rename({ from: rel(from), to: rel(dest), directory: DIR, toDirectory: DIR });
			index.delete(from);
			await reindexFile(dest);
			emitChange();
			return dest;
		},
		async moveFolder(path, to) {
			await ready;
			const from = safeSubdir(path);
			const dest = safeSubdir(to);
			if (dest === from) return from;
			const err = folderMoveError(from, dest);
			if (err) throw new Error(err);
			if (await exists(dest)) throw new Error(`“${dest}” already exists.`);
			// A nested repo's sync setup (token, .gitignore entry) is tied to its path.
			const repos = await nestedRepos();
			if (
				repos.some((r) => r === from || r.startsWith(`${from}/`)) ||
				(await exists(join(from, '.git')))
			)
				throw new Error(`“${from}” has its own git repo — remove it from Sync first.`);
			await ensureDir(dirname(dest));
			await Filesystem.rename({ from: rel(from), to: rel(dest), directory: DIR, toDirectory: DIR });
			await rebuild();
			emitChange();
			return dest;
		},
		async deleteFolder(path) {
			await ready;
			const from = safeSubdir(path);
			const err = folderDeleteError(from);
			if (err) throw new Error(err);
			const repos = await nestedRepos();
			if (
				repos.some((r) => r === from || r.startsWith(`${from}/`)) ||
				(await exists(join(from, '.git')))
			)
				throw new Error(`“${from}” has its own git repo — remove it from Sync first.`);
			// Every file in it (not only notes), each to its mirrored path in the trash.
			const files: string[] = [];
			const collect = async (dir: string): Promise<void> => {
				for (const entry of await list(dir)) {
					const id = join(dir, entry.name);
					if (entry.type === 'directory') await collect(id);
					else files.push(id);
				}
			};
			await collect(from);
			for (const id of files) {
				if (!isNote(id)) continue;
				const raw = await readRaw(id).catch(() => '');
				if (LOCKED_RE.test(raw)) throw new Error(`“${id}” is locked — unlock it first.`);
			}
			for (const id of files) {
				const dest = await uniqueId(join(TRASH_DIR, id));
				await ensureDir(dirname(dest));
				await Filesystem.rename({ from: rel(id), to: rel(dest), directory: DIR, toDirectory: DIR });
			}
			await Filesystem.rmdir({ path: rel(from), directory: DIR, recursive: true });
			for (const id of [...index.keys()]) if (id.startsWith(`${from}/`)) index.delete(id);
			emitChange();
		},

		async listFolders() {
			await ready;
			const out: string[] = [];
			// The walk enters `.fr5a/chats`; the folder tree never lists it.
			await walk(
				'',
				false,
				() => {},
				(id) => {
					if (!isHiddenPath(id)) out.push(id);
				}
			);
			return out.sort();
		},
		async createFolder(name, parent = '') {
			await ready;
			const clean = name.trim().replace(/[/\\?%*:|"<>]/g, '-');
			if (!clean) throw new Error('Folder name is empty');
			const dir = safeSubdir(parent);
			let id = join(dir, clean);
			let n = 1;
			while (await exists(id)) id = join(dir, `${clean} ${++n}`);
			await ensureDir(id);
			emitChange();
			return id;
		},

		async listTrash() {
			await ready;
			const found: [string, number][] = [];
			await walk(TRASH_DIR, true, (id, info) => found.push([id, info.mtime]));
			const metas = await Promise.all(
				found.map(([id, mtime]) => metaFor(id, mtime).catch(() => null))
			);
			return metas.filter((m): m is NoteMeta => m !== null).sort((a, b) => b.mtime - a.mtime);
		},
		async restoreNote(trashId) {
			await ready;
			const prefix = `${TRASH_DIR}/`;
			const original = trashId.startsWith(prefix)
				? trashId.slice(prefix.length)
				: basename(trashId);
			const dest = await uniqueId(original);
			await ensureDir(dirname(dest));
			await Filesystem.rename({
				from: rel(trashId),
				to: rel(dest),
				directory: DIR,
				toDirectory: DIR
			});
			await reindexFile(dest);
			emitChange();
			return dest;
		},
		async permanentDelete(trashId) {
			await ready;
			await Filesystem.deleteFile({ path: rel(trashId), directory: DIR }).catch(() => {});
			emitChange();
		},

		async getState<T = unknown>(key: StateKey): Promise<T | null> {
			await opened;
			const value = await stateStore.getItem(stateName(key));
			if (value == null) return null;
			try {
				return JSON.parse(value) as T;
			} catch {
				return null;
			}
		},
		async setState(key, value) {
			await opened;
			const name = stateName(key);
			if (value === undefined || value === null) await stateStore.remove(name);
			else await stateStore.setItem(name, JSON.stringify(value));
		},

		async currentSpace() {
			await opened;
			return space;
		},
		openSpace,
		removeSpace,

		// Native HTTP: no CORS, but no streaming either — the harness parses the
		// buffered body (SSE included) in one go. Web: the browser's fetch, streamed.
		httpFetch,

		...(web
			? {
					httpStream: webStream,
					async httpAbort(id: string) {
						requests.get(id)?.abort();
					}
				}
			: {}),

		async getSecret(name, opts) {
			const value = opts?.device
				? await deviceStore.getItem(DEVICE_SECRET_PREFIX + name)
				: await secrets.getItem(SECRET_PREFIX + name);
			return value || null;
		},
		async setSecret(name, value, opts) {
			const store = opts?.device ? deviceStore : secrets;
			const key = (opts?.device ? DEVICE_SECRET_PREFIX : SECRET_PREFIX) + name;
			if (value) await store.setItem(key, value);
			else await store.remove(key);
		},

		assetUrl(path) {
			if (web) return blobUrl(path);
			// Served by Capacitor's local server (same origin as the app).
			const file = `file://${rootUri}/${path.split('/').map(encodeURIComponent).join('/')}`;
			return Capacitor.convertFileSrc(file);
		},
		async saveAsset(path, data) {
			await ready;
			const dest = safeSubdir(path);
			if (!dest || !isAssetPathAllowed(dest)) throw new Error(`Not an image path: ${path}`);
			const id = await uniqueId(dest);
			// Not a note: no reindex; the change event lets the sidebar learn of a new folder.
			// Web stores data as given, so binary goes in as a Blob (see capFs.ts).
			await Filesystem.writeFile({
				path: rel(id),
				directory: DIR,
				data: web ? new Blob([data as BlobPart]) : toBase64(data),
				recursive: true
			});
			emitChange();
			return id;
		},

		async listFilesOf(mode) {
			await ready;
			const policy = await readPolicy();
			const out: SyncFile[] = [];
			const walk = async (dir: string): Promise<void> => {
				// Not `list`: a folder that can't be read must not look empty.
				const { files } = await Filesystem.readdir({ path: rel(dir), directory: DIR });
				// A nested repo is synced by itself.
				if (dir && files.some((f) => f.name === '.git')) return;
				for (const f of files) {
					if (neverSynced(f.name)) continue;
					const id = join(dir, f.name);
					if (f.type === 'directory') await walk(id);
					else if (!id.startsWith(INCOMING) && modeOf(policy, id) === mode)
						out.push({ path: id.normalize('NFC'), mtime: f.mtime, size: f.size });
				}
			};
			await walk('');
			return out;
		},
		async readFileBytes(name) {
			await ready;
			const path = await filePath(name);
			try {
				const { data } = await Filesystem.readFile({ path: rel(path), directory: DIR });
				if (!web) return fromBase64(data as string);
				return typeof data === 'string'
					? new TextEncoder().encode(data)
					: new Uint8Array(await data.arrayBuffer());
			} catch (err) {
				return orNull(err);
			}
		},
		async writeFileBytes(name, data, mtime) {
			await ready;
			const path = await filePath(name);
			await alone(async () => {
				if (web) {
					// One IndexedDB entry: whole or not at all. Binary goes in as a Blob (capFs.ts).
					await Filesystem.writeFile({
						path: rel(path),
						directory: DIR,
						data: new Blob([data as BlobPart]),
						recursive: true
					});
				} else {
					const tmp = `${INCOMING}${crypto.randomUUID()}`;
					await ensureDir(INCOMING_DIR);
					await ensureDir(dirname(path));
					try {
						await Filesystem.writeFile({ path: rel(tmp), directory: DIR, data: toBase64(data) });
						await setFileMtime(rel(tmp), mtime);
						await Filesystem.rename({
							from: rel(tmp),
							to: rel(path),
							directory: DIR,
							toDirectory: DIR
						});
					} catch (err) {
						await Filesystem.deleteFile({ path: rel(tmp), directory: DIR }).catch(() => {});
						throw err;
					}
				}
				if (isNote(path) && isScannedPath(path)) await reindexFile(path);
			});
			emitChange();
		},
		async removeFile(name) {
			await ready;
			const path = await filePath(name);
			await alone(async () => {
				if (await exists(path)) await Filesystem.deleteFile({ path: rel(path), directory: DIR });
				for (let dir = dirname(path); dir; dir = dirname(dir)) {
					const { files } = await Filesystem.readdir({ path: rel(dir), directory: DIR });
					if (files.length) break;
					await Filesystem.rmdir({ path: rel(dir), directory: DIR });
				}
				index.delete(path);
			});
			emitChange();
		},
		async listImages(path) {
			await ready;
			const from = safeSubdir(path);
			if (!from || (isHiddenPath(from) && !isAppAssetPath(`${from}/x.png`))) return [];
			const out: string[] = [];
			const collect = async (dir: string): Promise<void> => {
				for (const entry of await list(dir)) {
					const id = join(dir, entry.name);
					if (entry.type === 'directory') await collect(id);
					else if (isAssetPathAllowed(id)) out.push(id);
				}
			};
			await collect(from);
			return out.sort();
		},
		async migrateStorage(plan): Promise<StorageResult> {
			await ready;
			for (const m of plan.moves) {
				const err = storageMoveError(m);
				if (err) throw new Error(err);
				if (await exists(m.to)) throw new Error(`Already there: ${m.to}`);
			}
			for (const r of plan.rewrites) {
				const err = storageRewriteError(r);
				if (err) throw new Error(err);
			}
			const mtimeOf = async (id: string) =>
				(await Filesystem.stat({ path: rel(id), directory: DIR })).mtime;
			const write = (id: string, data: string) =>
				Filesystem.writeFile({ path: rel(id), directory: DIR, data, encoding: Encoding.UTF8 });
			const renameFile = (from: string, to: string) =>
				Filesystem.rename({ from: rel(from), to: rel(to), directory: DIR, toDirectory: DIR });
			// All or nothing: rewrites first (at the old paths), then the moves; a failure
			// undoes the renames and puts the notes back (text and mtime), then throws.
			const written: { id: string; text: string; mtime: number }[] = [];
			const renamed: [string, string][] = [];
			const fail = async (what: string, err: unknown): Promise<never> => {
				for (const [from, to] of [...renamed].reverse()) await renameFile(to, from).catch(() => {});
				for (const w of written) {
					await write(w.id, w.text).catch(() => {});
					await setFileMtime(rel(w.id), w.mtime).catch(() => {});
				}
				const why = err instanceof Error ? err.message : String(err);
				throw new Error(`Couldn’t ${what} (${why}); nothing was changed.`);
			};
			for (const r of plan.rewrites) {
				try {
					const mtime = await mtimeOf(r.id);
					written.push({ id: r.id, text: await readRaw(r.id), mtime });
					await write(r.id, r.text);
					await setFileMtime(rel(r.id), mtime).catch(() => {});
				} catch (err) {
					await fail(`update ${r.id}`, err);
				}
			}
			for (const m of plan.moves) {
				if (!(await exists(m.from))) continue; // vanished meanwhile: nothing to move
				try {
					const mtime = await mtimeOf(m.from);
					await ensureDir(dirname(m.to));
					await renameFile(m.from, m.to);
					renamed.push([m.from, m.to]);
					await setFileMtime(rel(m.to), mtime).catch(() => {});
				} catch (err) {
					await fail(`move ${m.from}`, err);
				}
			}
			for (const w of written) await reindexFile(w.id);
			const dirs = new Set<string>();
			for (const [from, to] of renamed) {
				if (index.delete(from)) await reindexFile(to);
				dirs.add(dirname(from));
			}
			// Emptied source folders (`assets/`, `AI chats/`) go; ones still holding files stay.
			for (const dir of [...dirs].sort((a, b) => b.length - a.length))
				for (let d = dir; d; d = dirname(d)) {
					if ((await list(d)).length) break;
					await Filesystem.rmdir({ path: rel(d), directory: DIR }).catch(() => {});
				}
			emitChange();
			return { moved: renamed.length, rewritten: written.length, skipped: [...plan.skipped] };
		},

		async readMeta(path) {
			await ready;
			return textOrNull(metaId(path));
		},
		async writeMeta(path, content) {
			await ready;
			// Not a note: no reindex / change event.
			await Filesystem.writeFile({
				path: rel(metaId(path)),
				directory: DIR,
				data: content,
				encoding: Encoding.UTF8,
				recursive: true
			});
		},
		async listMeta(path) {
			await ready;
			const all = await list(metaId(path));
			const files = all.filter((f) => f.type === 'file').sort((a, b) => b.mtime - a.mtime);
			const dirs = all.filter((f) => f.type === 'directory' && f.name !== '.git');
			return [...files.map((f) => f.name), ...dirs.map((f) => `${f.name}/`).sort()];
		},
		async deleteMeta(path) {
			await ready;
			await Filesystem.deleteFile({ path: rel(metaId(path)), directory: DIR }).catch(() => {});
		},

		// `quiet`: a background sync. It leaves a conflict for the user's own sync.
		async syncNow(quiet) {
			if (quiet && pending)
				return { ok: true, result: { status: 'blocked', paths: pending.map((f) => f.path) } };
			return guarded(async () => {
				received = false;
				const result = await (await multi()).sync({ quiet });
				return result.status === 'ok' ? { ...result, received } : result;
			}, 0);
		},
		syncResolve: (choices) => guarded(async () => (await multi()).resolve(choices)),
		syncAbort: () => guarded(async () => (await multi()).abort()),

		async syncRepos(): Promise<SyncRepo[]> {
			await ready;
			const root: SyncRepo = {
				path: '',
				remote: await git.remoteUrl(),
				hasToken: (await getToken()) !== null
			};
			const nested = await Promise.all(
				(await nestedRepos()).map(async (path) => ({
					path,
					remote: await repoGit(path).remoteUrl(),
					hasToken: !!(await secrets.getItem(repoTokenKey(path)))
				}))
			);
			return [root, ...nested];
		},
		async syncAddRepo(folder, url, token) {
			const path = safeSubdir(folder);
			if (!path || path === TRASH_DIR || path.startsWith(`${TRASH_DIR}/`))
				return { ok: false, error: { code: 'git', message: 'Pick a folder inside your notes.' } };
			// HTTPS, or plain http to this machine (a local test / self-hosted remote).
			if (!/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/)\S+$/i.test(url.trim()))
				return { ok: false, error: { code: 'no-remote', message: 'Use an HTTPS clone URL.' } };
			if (token.trim()) await secrets.setItem(repoTokenKey(path), token.trim());
			return guarded(async () => {
				await ensureDir(path);
				// Ignore first, so the root never commits the folder's notes, and
				// stop tracking what the parent repo already had there.
				const parent = repoOf(path, await nestedRepos());
				await setNestedRepos([...(await nestedRepos()), path]);
				await ignoreNested(await nestedRepos());
				await repoSync(parent.repo).untrack(parent.rel);
				const repo = repoGit(path);
				await repo.connect(url.trim(), true);
				const r = await repo.pull();
				return r.status === 'conflict'
					? { status: 'conflict', files: r.files.map((f) => ({ ...f, path: `${path}/${f.path}` })) }
					: r;
			});
		},
		async syncRemoveRepo(folder) {
			const path = safeSubdir(folder);
			await setNestedRepos((await nestedRepos()).filter((p) => p !== path));
			await secrets.remove(repoTokenKey(path));
		},
		syncConflicts: async () => pending ?? [],

		async gitChanges() {
			await ready;
			const nested = await nestedRepos();
			const all = [
				await git.changes(),
				...(await Promise.all(
					nested.map(async (path) =>
						((await repoGit(path).changes()) ?? null)?.map((c) => ({
							...c,
							path: `${path}/${c.path}`
						}))
					)
				))
			];
			if (all.every((c) => c == null)) return null;
			return all.flatMap((c) => c ?? []).sort((a, b) => a.path.localeCompare(b.path));
		},

		async gitStashes(): Promise<GitStash[]> {
			await ready;
			const all = await Promise.all(
				['', ...(await nestedRepos())].map(async (repo) =>
					(await repoSync(repo).stashes()).map((s) => ({
						...s,
						repo,
						files: s.files.map((f) => ({ ...f, path: repo ? `${repo}/${f.path}` : f.path }))
					}))
				)
			);
			return all.flat().sort((a, b) => b.date - a.date);
		},
		gitStash: (paths, message) =>
			gitOp(async (nested) => {
				for (const [repo, rels] of byRepo(paths, nested))
					await repoSync(repo).stashPush(rels, message);
			}),
		gitStashApply: (repo, id, drop) =>
			gitOp(async (nested) => {
				if (repo && !nested.includes(repo)) throw new Error(`No repository at ${repo}.`);
				await repoSync(repo).stashApply(id, drop);
			}),
		gitStashDrop: (repo, id) =>
			gitOp(async (nested) => {
				if (repo && !nested.includes(repo)) throw new Error(`No repository at ${repo}.`);
				await repoSync(repo).stashDrop(id);
			}),
		gitRevert: (paths) =>
			gitOp(async (nested) => {
				for (const [repo, rels] of byRepo(paths, nested))
					for (const p of await repoSync(repo).revert(rels)) await trash(repo ? `${repo}/${p}` : p);
			}),

		async syncSetup(url, token, replace) {
			// HTTPS, or plain http to this machine (a local test / self-hosted remote).
			if (!/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/)\S+$/i.test(url.trim()))
				return { ok: false, error: { code: 'no-remote', message: 'Use an HTTPS clone URL.' } };
			return guarded(async () => {
				await connectRoot(
					(trial) => (trial === undefined ? git : engine('', async () => trial)),
					(t) => (t ? secrets.setItem(TOKEN_KEY, t) : secrets.remove(TOKEN_KEY)),
					url.trim(),
					token.trim(),
					replace
				);
				return git.pull();
			});
		},
		async syncStatus() {
			await ready;
			return {
				remote: await git.remoteUrl(),
				hasToken: (await getToken()) !== null,
				unsent: await git.unsent()
			};
		},
		async getSyncPolicy() {
			await ready;
			return readPolicy();
		},
		async setSyncPolicy(value) {
			await ready;
			const policy = value === null ? null : parsePolicy(value);
			if (value !== null && !policy) throw new Error('Not a valid sync policy.');
			if (!(await exists('.git'))) throw new Error('Connect this folder first.');
			if (!policy) {
				if (await exists(POLICY))
					await Filesystem.deleteFile({ path: rel(POLICY), directory: DIR });
				return;
			}
			await Filesystem.writeFile({
				path: rel(POLICY),
				directory: DIR,
				data: JSON.stringify(policy),
				encoding: Encoding.UTF8
			});
		},
		async syncForgetToken() {
			await secrets.remove(TOKEN_KEY);
		},

		onBackButton(cb) {
			// A browser's back button is its own; there's no app to exit.
			if (web) return () => {};
			const handle = App.addListener('backButton', () => {
				if (!cb()) void App.exitApp();
			});
			return () => void handle.then((h) => h.remove());
		},

		onLeave(cb) {
			leave = cb;
			const forget = () => {
				if (leave === cb) leave = null;
			};
			if (web) {
				// The tab closing, reloading or going to the background.
				const hidden = () => {
					if (document.visibilityState === 'hidden') void cb();
				};
				const hide = () => void cb();
				window.addEventListener('pagehide', hide);
				document.addEventListener('visibilitychange', hidden);
				return () => {
					forget();
					window.removeEventListener('pagehide', hide);
					document.removeEventListener('visibilitychange', hidden);
				};
			}
			const handle = App.addListener('pause', () => void cb());
			return () => {
				forget();
				void handle.then((h) => h.remove());
			};
		},

		onSyncConflict(cb) {
			conflictListeners.add(cb);
			return () => conflictListeners.delete(cb);
		},
		onSyncDone(cb) {
			doneListeners.add(cb);
			return () => doneListeners.delete(cb);
		},
		onNotesChanged(cb) {
			changeListeners.add(cb);
			return () => changeListeners.delete(cb);
		},

		async listExtensions(): Promise<InstalledExt[]> {
			let entries: FileInfo[];
			try {
				entries = (await Filesystem.readdir({ path: EXT_ROOT, directory: DIR })).files;
			} catch {
				return [];
			}
			const installed: InstalledExt[] = [];
			for (const entry of entries) {
				if (entry.type !== 'directory' || !EXT_ID_RE.test(entry.name)) continue;
				const extDir = `${EXT_ROOT}/${entry.name}`;
				try {
					const manifestRaw = JSON.parse(await readExtText(`${extDir}/manifest.json`)) as unknown;
					const kids = (await Filesystem.readdir({ path: extDir, directory: DIR })).files;
					const jsFiles = kids
						.filter((k) => k.type === 'file' && isValidExtFileName(k.name))
						.map((k) => k.name)
						.sort();
					const stubFiles: Record<string, string> = {};
					for (const name of jsFiles) stubFiles[name] = '';
					const check = parseExtPackage(
						JSON.stringify({ format: 'fr5a-extension', manifest: manifestRaw, files: stubFiles })
					);
					if (!check.ok || check.pkg.manifest.id !== entry.name) continue;
					const installedAt = await readExtInstalledAt(extDir);
					installed.push({ manifest: check.pkg.manifest, files: jsFiles, installedAt });
				} catch {
					// Broken or incomplete extension directory: skip without blocking others.
				}
			}
			return installed.sort((a, b) => a.manifest.id.localeCompare(b.manifest.id));
		},

		async readExtensionPackage(id: string): Promise<ExtPackageFile | null> {
			if (typeof id !== 'string' || !EXT_ID_RE.test(id))
				throw new Error(`Invalid extension id: ${String(id)}`);
			const extDir = `${EXT_ROOT}/${id}`;
			try {
				const manifestRaw = JSON.parse(await readExtText(`${extDir}/manifest.json`)) as unknown;
				const kids = (await Filesystem.readdir({ path: extDir, directory: DIR })).files;
				const jsFiles = kids
					.filter((k) => k.type === 'file' && isValidExtFileName(k.name))
					.map((k) => k.name)
					.sort();
				const files: Record<string, string> = {};
				for (const name of jsFiles) files[name] = await readExtText(`${extDir}/${name}`);
				const parsed = parseExtPackage(
					JSON.stringify({ format: 'fr5a-extension', manifest: manifestRaw, files })
				);
				return parsed.ok && parsed.pkg.manifest.id === id ? parsed.pkg : null;
			} catch {
				return null;
			}
		},

		async installExtension(pkg: ExtPackageFile): Promise<InstalledExt> {
			const parsed = parseExtPackage(JSON.stringify(pkg) ?? '');
			if (!parsed.ok) throw new Error(parsed.error);
			const { manifest, files } = parsed.pkg;
			if (!EXT_ID_RE.test(manifest.id)) throw new Error(`Invalid extension id: ${manifest.id}`);
			const fileNames = Object.keys(files).sort();
			for (const name of fileNames) {
				if (!isValidExtFileName(name)) throw new Error(`Invalid extension file: ${name}`);
			}

			const tmpPath = `${EXT_ROOT}/${manifest.id}.tmp`;
			const finalPath = `${EXT_ROOT}/${manifest.id}`;
			const installedAt = Date.now();

			await Filesystem.rmdir({ path: tmpPath, directory: DIR, recursive: true }).catch(() => {});
			await Filesystem.mkdir({ path: tmpPath, directory: DIR, recursive: true });
			try {
				for (const name of fileNames) {
					await Filesystem.writeFile({
						path: `${tmpPath}/${name}`,
						directory: DIR,
						data: files[name],
						encoding: Encoding.UTF8
					});
				}
				await Filesystem.writeFile({
					path: `${tmpPath}/manifest.json`,
					directory: DIR,
					data: JSON.stringify(manifest, null, 2),
					encoding: Encoding.UTF8
				});
				await Filesystem.writeFile({
					path: `${tmpPath}/installed.json`,
					directory: DIR,
					data: JSON.stringify({ installedAt }, null, 2),
					encoding: Encoding.UTF8
				});
				await Filesystem.rmdir({ path: finalPath, directory: DIR, recursive: true }).catch(
					() => {}
				);
				await Filesystem.rename({
					from: tmpPath,
					to: finalPath,
					directory: DIR,
					toDirectory: DIR
				});
			} catch (err) {
				await Filesystem.rmdir({ path: tmpPath, directory: DIR, recursive: true }).catch(() => {});
				throw err;
			}

			if (web) revokeExtBlobs(manifest.id);
			return { manifest, files: fileNames, installedAt };
		},

		async removeExtension(id: string): Promise<void> {
			if (typeof id !== 'string' || !EXT_ID_RE.test(id))
				throw new Error(`Invalid extension id: ${String(id)}`);
			if (web) revokeExtBlobs(id);
			await Filesystem.rmdir({ path: `${EXT_ROOT}/${id}`, directory: DIR, recursive: true }).catch(
				() => {}
			);
			await Filesystem.rmdir({
				path: `${EXT_ROOT}/${id}.tmp`,
				directory: DIR,
				recursive: true
			}).catch(() => {});
		},

		async saveFile(name: string, text: string, mime: string): Promise<SaveFileResult> {
			const file = name.replace(/[/\\]/g, '-').trim() || 'export.txt';
			if (web) {
				const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
				const url = URL.createObjectURL(blob);
				const a = document.createElement('a');
				a.href = url;
				a.download = file;
				a.style.display = 'none';
				document.body.appendChild(a);
				a.click();
				a.remove();
				setTimeout(() => URL.revokeObjectURL(url), 1000);
				return 'downloaded';
			}
			// Android 11+ writes files it creates under the public Documents folder without a
			// storage permission. Android 10 and older need one we don't ask for: those save to
			// the app's own files folder (Android/data/<app>/files/fr5a/, reachable over USB and
			// from file managers, no permission), and say so.
			const write = (directory: Directory) =>
				Filesystem.writeFile({
					directory,
					path: `fr5a/${file}`,
					data: text,
					encoding: Encoding.UTF8,
					recursive: true
				});
			try {
				await write(Directory.Documents);
				return 'saved';
			} catch (err) {
				if (Capacitor.getPlatform() !== 'android') throw err;
				console.warn('saveFile: Documents not writable, using the app files folder', err);
				await write(Directory.External);
				return 'saved-app';
			}
		},

		async extensionFileUrl(id: string, file: string): Promise<string> {
			if (typeof id !== 'string' || !EXT_ID_RE.test(id))
				throw new Error(`Invalid extension id: ${String(id)}`);
			if (typeof file !== 'string' || !isValidExtFileName(file))
				throw new Error(`Invalid extension file: ${String(file)}`);
			const manifestPath = `${EXT_ROOT}/${id}/manifest.json`;
			const filePath = `${EXT_ROOT}/${id}/${file}`;
			if (web) {
				const key = `${id}/${file}`;
				const hit = extBlobs.get(key);
				if (hit) return hit;
				const url = (async () => {
					await Filesystem.stat({ path: manifestPath, directory: DIR });
					const text = await readExtText(filePath);
					return URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
				})();
				extBlobs.set(key, url);
				url.catch(() => {
					if (extBlobs.get(key) === url) extBlobs.delete(key);
				});
				return url;
			}
			await Filesystem.stat({ path: manifestPath, directory: DIR });
			await Filesystem.stat({ path: filePath, directory: DIR });
			const { uri } = await Filesystem.getUri({ directory: DIR, path: filePath });
			return Capacitor.convertFileSrc(uri);
		}
	};
}
