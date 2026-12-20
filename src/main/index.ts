import { app, BrowserWindow, ipcMain, dialog, shell, Menu, net, protocol } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promises as fs } from 'node:fs';
import Store from 'electron-store';
import { NoteIndex } from './db';
import { FileService } from './fileService';
import { isAppNotePath } from '../shared/paths';
import type { StoragePlan } from '../shared/storageMigration';
import { buildTagTree } from './tags';
import { registerSyncHandlers, SYNC_TOKEN } from './syncIpc';
import { readPolicy } from './syncPolicy';
import type { SyncMode } from '../shared/syncPolicy';
import { createHttp } from './http';
import { createSecrets } from './secrets';
import { createSpaces, FOLDER_TAKEN, type SpacesSchema } from './spaces';
import { deleteMeta, listMeta, readMeta, writeMeta } from './metaFiles';
import { workspaceChanges } from './gitChanges';
import { findNestedRepos } from './repos';
import { flushBeforeClose } from './closeGuard';
import { createExtensionStore, type ExtensionStore } from './extensions';
import { createUpdater, runCommand, startAfter } from './updater';
import type { ExtPackageFile } from '../shared/extApi';
import { Channels } from '../shared/types';
import type { HttpRequest, NoteMeta, StateKey } from '../shared/types';
// electron-vite copies the file into the build output and rewrites this to the
// runtime path (works in both dev and the packaged app).
import icon from '../../resources/icon.png?asset';

// `__dirname` is provided by electron-vite's ESM shim at runtime.

let mainWindow: BrowserWindow | null = null;
let conflictWindow: BrowserWindow | null = null;
let fileService: FileService | null = null;
let index: NoteIndex | null = null;

// --- persisted state (electron-store) --------------------------------------

/** The default space's state at the top level; other spaces' under `spaces` (spaces.ts). */
interface StoreSchema extends SpacesSchema {
	/** Note id (workspace-relative) re-opened on launch. */
	lastOpenFile?: string;
	/** Last selected curated map, or the automatic all-notes view. */
	lastMindMap?: string;
	/** Note ids open in tabs (when the renderer's tabs setting is on). */
	tabs?: string[];
	/** Sidebar section/expansion state (renderer-owned shape). */
	sidebar?: unknown;
	/** Renderer settings: theme colors, fonts, vim toggle, ghost syntax. */
	settings?: unknown;
	theme?: string;
	/** AI harness: provider profiles, search provider, privacy rules (no keys). */
	ai?: unknown;
	/** models.dev prices of the AI providers in use (a disposable cache). */
	aiPrices?: unknown;
	/** Each AI provider's `/models` list, fetched once (a disposable cache). */
	aiModels?: unknown;
	/** Extension state, one entry per extension id (renderer-owned shape). */
	ext?: unknown;
}

const store = new Store<StoreSchema>({ name: 'fr5a' });

/** Renderer-writable keys — anything else on the wire is rejected. */
const RENDERER_KEYS = new Set<StateKey>([
	'lastOpenFile',
	'lastMindMap',
	'tabs',
	'sidebar',
	'settings',
	'theme',
	'ai',
	'aiPrices',
	'aiModels',
	'ext'
]);

// Workspace images (`fr5a://workspace/<path>`) and installed extension files
// (`fr5a://ext/<id>/<file>`). Schemes must be registered before the app is ready.
protocol.registerSchemesAsPrivileged([
	{ scheme: 'fr5a', privileges: { standard: true, secure: true, stream: true } }
]);

const secrets = createSecrets(store);
const spaces = createSpaces(store, RENDERER_KEYS);
// net.fetch goes through Chromium's stack, so system proxy / VPN settings apply.
const http = createHttp((url, init) => net.fetch(url, init));

/** One-time migration from the old hand-rolled fr5a-config.json. */
async function migrateLegacyConfig(): Promise<void> {
	// With spaces, an empty default one is meant: its notes moved into an account's.
	if (store.get('workspace') || store.get('spaces')) return;
	try {
		const legacy = path.join(app.getPath('userData'), 'fr5a-config.json');
		const config = JSON.parse(await fs.readFile(legacy, 'utf8')) as { workspace?: string };
		if (config.workspace) store.set('workspace', config.workspace);
	} catch {
		// No legacy config — fresh install.
	}
}

// --- workspace lifecycle ---------------------------------------------------

function pushNotesChanged(): void {
	mainWindow?.webContents.send(Channels.notesChanged);
}

async function closeWorkspace(): Promise<void> {
	const [files, notes] = [fileService, index];
	fileService = null;
	index = null;
	await files?.stop();
	notes?.close();
}

/** Open a notes folder and remember it as the open space's. The index starts from scratch. */
async function openWorkspace(root: string): Promise<void> {
	await closeWorkspace();
	index = new NoteIndex(path.join(app.getPath('userData'), 'fr5a-index.db'));
	fileService = new FileService(root, index, pushNotesChanged);
	await fileService.start();
	spaces.setWorkspace(root);
}

/** Re-open the open space's folder if it has one that still exists. */
async function openSavedWorkspace(): Promise<void> {
	const root = spaces.workspace();
	if (!root) return;
	try {
		await fs.access(root);
		await openWorkspace(root);
	} catch (err) {
		// Folder moved/deleted, or the index failed to open — log and fall
		// back to the empty state rather than failing silently.
		console.error('[fr5a] failed to open workspace:', err);
	}
}

// --- spaces ------------------------------------------------------------------

/**
 * Set while another space opens: requests the old page still sends wait, and are dropped
 * once the window reloads (false), or go on when the switch failed (true).
 */
let switching: Promise<boolean> | null = null;

/** `ipcMain.handle`, held back while the page that asks is on its way out. */
const ipc = {
	handle(channel: string, listener: Parameters<typeof ipcMain.handle>[1]): void {
		ipcMain.handle(channel, async (e, ...args) => {
			if (switching && e.sender === mainWindow?.webContents && !(await switching))
				return new Promise(() => {});
			return listener(e, ...args);
		});
	}
};

/** How long the page may take to write its edits before a switch goes on without them. */
const FLUSH_WAIT = 10_000;

/** One switch at a time; the page is gone once it is through. */
let opening = false;

async function openSpace(id: string | null, adopt: boolean): Promise<void> {
	spaces.check(id);
	const win = mainWindow;
	if (!win || opening || id === spaces.current()) return;
	opening = true;
	const release = await syncHandlers!.hold();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, FLUSH_WAIT)));
	await Promise.race([rendererFlush(win), late]);
	clearTimeout(timer);

	let settle: (stays: boolean) => void = () => {};
	switching = new Promise((resolve) => (settle = resolve));
	const done = (stays: boolean) => {
		settle(stays);
		switching = null;
		opening = false;
		release();
	};
	try {
		await closeWorkspace();
		spaces.open(id, adopt);
		await openSavedWorkspace();
	} catch (err) {
		await openSavedWorkspace();
		done(true);
		throw err;
	}
	if (win.isDestroyed()) return done(false);
	win.webContents.once('did-navigate', () => done(false));
	win.webContents.reload();
}

// --- window ----------------------------------------------------------------

/** Set by a quit: a close held for the flush re-issues it (macOS keeps the app otherwise). */
let quitting = false;
app.on('before-quit', () => (quitting = true));

/** Ask the window's renderer to write its queued edits; resolves when it says it has. */
function rendererFlush(win: BrowserWindow): Promise<void> {
	if (win.webContents.isCrashed()) return Promise.resolve();
	return new Promise((resolve) => {
		const done = (e: Electron.IpcMainEvent) => {
			if (e.sender !== win.webContents) return;
			ipcMain.off(Channels.windowFlushed, done);
			resolve();
		};
		ipcMain.on(Channels.windowFlushed, done);
		win.once('closed', () => ipcMain.off(Channels.windowFlushed, done));
		win.webContents.send(Channels.windowFlush);
	});
}

function createWindow(): void {
	mainWindow = new BrowserWindow({
		width: 1180,
		height: 760,
		minWidth: 720,
		minHeight: 480,
		icon,
		show: false,
		frame: false,
		titleBarStyle: 'hidden',
		// macOS keeps its native traffic lights with `hidden`; centre them in the
		// 46px titlebar. The renderer hides its custom controls on darwin.
		trafficLightPosition: { x: 16, y: 17 },
		backgroundColor: '#faf9f7',
		webPreferences: {
			preload: path.join(__dirname, '../preload/index.js'),
			sandbox: false,
			contextIsolation: true,
			nodeIntegration: false
		}
	});

	mainWindow.on('ready-to-show', () => mainWindow?.show());
	// The auto-save waits 500ms: closing (or quitting) first lets the renderer write it, and
	// send it. The window is gone at once; that finishes unseen.
	const win = mainWindow;
	flushBeforeClose(
		win,
		() => {
			win.hide();
			return rendererFlush(win);
		},
		() => quitting && app.quit()
	);

	// Native right-click menu (Electron shows none by default): spelling
	// suggestions + clipboard actions. Renderer menus that preventDefault
	// (e.g. the note-card menu) suppress this event.
	mainWindow.webContents.on('context-menu', (_e, params) => {
		const wc = mainWindow?.webContents;
		if (!wc) return;
		const items: MenuItemConstructorOptions[] = [];
		if (params.misspelledWord) {
			for (const word of params.dictionarySuggestions) {
				items.push({ label: word, click: () => wc.replaceMisspelling(word) });
			}
			if (!params.dictionarySuggestions.length) {
				items.push({ label: 'No suggestions', enabled: false });
			}
			items.push(
				{
					label: 'Add to Dictionary',
					click: () => wc.session.addWordToSpellCheckerDictionary(params.misspelledWord)
				},
				{ type: 'separator' }
			);
		}
		const f = params.editFlags;
		if (params.isEditable) {
			items.push(
				{ role: 'cut', enabled: f.canCut },
				{ role: 'copy', enabled: f.canCopy },
				{ role: 'paste', enabled: f.canPaste },
				{ type: 'separator' },
				{ role: 'selectAll', enabled: f.canSelectAll }
			);
		} else if (params.selectionText.trim()) {
			items.push({ role: 'copy', enabled: f.canCopy });
		}
		if (items.length) Menu.buildFromTemplate(items).popup({ window: mainWindow! });
	});

	// Open external links in the OS browser, never in-app.
	mainWindow.webContents.setWindowOpenHandler(({ url }) => {
		if (url.startsWith('http')) shell.openExternal(url);
		return { action: 'deny' };
	});

	loadPage(mainWindow, 'index.html');
}

/** Load a renderer page: the dev server in development, the built file otherwise. */
function loadPage(win: BrowserWindow, page: string): void {
	// electron-vite injects the dev server URL in development.
	const devUrl = process.env['ELECTRON_RENDERER_URL'];
	if (devUrl) {
		win.loadURL(page === 'index.html' ? devUrl : `${devUrl}/${page}`);
	} else {
		win.loadFile(path.join(__dirname, '../renderer', page));
	}
}

// --- conflict window -------------------------------------------------------

/**
 * Modal child window listing the files a pull left conflicted. It pulls the
 * list itself over `sync:conflicts`; closing it without applying aborts the
 * merge (see `closed`).
 */
function openConflictWindow(): void {
	if (conflictWindow) {
		conflictWindow.webContents.reload();
		conflictWindow.focus();
		return;
	}
	conflictWindow = new BrowserWindow({
		parent: mainWindow ?? undefined,
		modal: true,
		width: 960,
		height: 640,
		minWidth: 600,
		minHeight: 400,
		icon,
		title: 'Resolve sync conflicts',
		show: false,
		autoHideMenuBar: true,
		backgroundColor: '#faf9f7',
		webPreferences: {
			preload: path.join(__dirname, '../preload/index.js'),
			sandbox: false,
			contextIsolation: true,
			nodeIntegration: false
		}
	});
	conflictWindow.on('ready-to-show', () => conflictWindow?.show());
	conflictWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	conflictWindow.on('closed', () => {
		conflictWindow = null;
		// Closed via the window frame: treat as Cancel so the repo isn't left mid-merge.
		void syncHandlers?.abortPending();
	});
	loadPage(conflictWindow, 'conflict.html');
}

function closeConflictWindow(): void {
	const win = conflictWindow;
	conflictWindow = null;
	win?.close();
}

let syncHandlers: ReturnType<typeof registerSyncHandlers> | null = null;

// --- IPC -------------------------------------------------------------------

function registerIpc(extStore: ExtensionStore): void {
	ipc.handle(Channels.workspaceGet, () => fileService?.root ?? null);

	ipc.handle(Channels.workspacePick, async () => {
		if (!mainWindow) return { path: null };
		const result = await dialog.showOpenDialog(mainWindow, {
			title: 'Choose your notes folder',
			properties: ['openDirectory', 'createDirectory']
		});
		if (result.canceled || result.filePaths.length === 0) return { path: null };
		if (spaces.taken(result.filePaths[0])) return { path: null, error: FOLDER_TAKEN };
		await openWorkspace(result.filePaths[0]);
		return { path: result.filePaths[0] };
	});

	ipc.handle(Channels.spaceCurrent, () => spaces.current());
	ipc.handle(Channels.spaceOpen, (_e, id: string | null, opts?: { adopt?: boolean }) =>
		openSpace(id, opts?.adopt === true)
	);
	ipc.handle(Channels.spaceRemove, (_e, id: string) => spaces.remove(id));

	ipc.handle(Channels.notesList, (): NoteMeta[] => index?.all() ?? []);

	// Saved chats (`.fr5a/chats/`) are notes, but their tags stay out of the sidebar.
	ipc.handle(Channels.tagsList, () =>
		buildTagTree((index?.tagPairs() ?? []).filter((p) => !isAppNotePath(p.noteId)))
	);

	ipc.handle(Channels.noteRead, (_e, id: string) => fileService?.read(id) ?? '');

	ipc.handle(Channels.noteWrite, (_e, id: string, content: string, expect?: string) =>
		fileService?.write(id, content, expect)
	);

	ipc.handle(Channels.noteCreate, (_e, title?: string, folder?: string, content?: string) =>
		fileService?.create(title, folder, content)
	);

	ipc.handle(Channels.noteDelete, (_e, id: string) => fileService?.delete(id));
	ipc.handle(Channels.noteExportPdf, async (_e, id: string): Promise<'saved' | null> => {
		if (!mainWindow || !fileService) throw new Error('No workspace open');
		const filename = `${path.basename(id, path.extname(id)) || 'note'}.pdf`;
		const picked = await dialog.showSaveDialog(mainWindow, {
			title: 'Export note as PDF',
			defaultPath: path.join(fileService.root, filename),
			filters: [{ name: 'PDF document', extensions: ['pdf'] }]
		});
		if (picked.canceled || !picked.filePath) return null;
		const output = picked.filePath.toLowerCase().endsWith('.pdf')
			? picked.filePath
			: `${picked.filePath}.pdf`;
		// The window's own background (beige) would paint every page's margins.
		const bg = mainWindow.getBackgroundColor();
		mainWindow.setBackgroundColor('#ffffff');
		let pdf: Buffer;
		try {
			pdf = await mainWindow.webContents.printToPDF({
				printBackground: true,
				preferCSSPageSize: true,
				pageSize: 'A4'
			});
		} finally {
			mainWindow.setBackgroundColor(bg);
		}
		await fs.writeFile(output, pdf);
		return 'saved';
	});
	ipc.handle(Channels.noteMove, (_e, id: string, to: string) => {
		if (!fileService) throw new Error('No workspace open');
		return fileService.move(id, to);
	});
	ipc.handle(Channels.folderMove, (_e, dir: string, to: string) => {
		if (!fileService) throw new Error('No workspace open');
		return fileService.moveFolder(dir, to);
	});
	ipc.handle(Channels.folderDelete, (_e, dir: string) => {
		if (!fileService) throw new Error('No workspace open');
		return fileService.deleteFolder(dir);
	});

	ipc.handle(
		Channels.foldersList,
		(): Promise<string[]> => fileService?.listFolders() ?? Promise.resolve([])
	);
	ipc.handle(Channels.folderCreate, (_e, name: string, parent?: string) =>
		fileService?.createFolder(name, parent)
	);

	// Trash.
	ipc.handle(
		Channels.trashList,
		(): Promise<NoteMeta[]> => fileService?.listTrash() ?? Promise.resolve([])
	);
	ipc.handle(Channels.noteRestore, (_e, id: string) => fileService?.restore(id));
	ipc.handle(Channels.trashDelete, (_e, id: string) => fileService?.permanentDelete(id));

	// Persistent UI state (last open file, sidebar layout, settings).
	ipc.handle(Channels.stateGet, (_e, key: StateKey) =>
		RENDERER_KEYS.has(key) ? spaces.getState(key) : null
	);
	ipc.handle(Channels.stateSet, (_e, key: StateKey, value: unknown) => {
		if (RENDERER_KEYS.has(key)) spaces.setState(key, value);
	});

	// AI harness: outbound HTTP (the renderer's CSP blocks fetch), secrets, `.fr5a/` files.
	ipc.handle(Channels.httpFetch, (_e, req: HttpRequest) => http.fetch(req));
	ipc.handle(Channels.httpStream, (e, id: string, req: HttpRequest) =>
		http.stream(id, req, (text) => {
			if (!e.sender.isDestroyed()) e.sender.send(Channels.httpChunk, id, text);
		})
	);
	ipc.handle(Channels.httpAbort, (_e, id: string) => http.abort(id));
	ipc.handle(Channels.secretGet, (_e, name: string, opts?: { device?: boolean }) => {
		const device = opts?.device === true;
		const value = secrets.get(spaces.secretName(name, device));
		// Also one saved before there were spaces.
		if (device && value !== null) spaces.markDevice(name, true);
		return value;
	});
	ipc.handle(
		Channels.secretSet,
		(_e, name: string, value: string | null, opts?: { device?: boolean }) => {
			const device = opts?.device === true;
			secrets.set(spaces.secretName(name, device), value);
			if (device) spaces.markDevice(name, !!value);
		}
	);
	const root = () => {
		if (!fileService) throw new Error('No workspace open');
		return fileService.root;
	};
	ipc.handle(Channels.metaRead, (_e, rel: string) => readMeta(root(), rel));
	ipc.handle(Channels.metaWrite, (_e, rel: string, content: string) =>
		writeMeta(root(), rel, content)
	);
	ipc.handle(Channels.metaList, (_e, rel: string) => listMeta(root(), rel));
	ipc.handle(Channels.metaDelete, (_e, rel: string) => deleteMeta(root(), rel));
	ipc.handle(Channels.assetSave, (_e, rel: string, data: Uint8Array) => {
		if (!fileService) throw new Error('No workspace open');
		return fileService.saveAsset(rel, data);
	});
	ipc.handle(Channels.assetList, (_e, dir: string) => fileService?.listImages(dir) ?? []);
	const files = () => {
		if (!fileService) throw new Error('No workspace open');
		return fileService;
	};
	ipc.handle(Channels.filesOf, async (_e, mode: SyncMode) =>
		files().listFilesOf(mode, await readPolicy(files().root))
	);
	ipc.handle(Channels.fileRead, (_e, rel: string) => files().readBytes(rel));
	ipc.handle(Channels.fileWrite, (_e, rel: string, data: Uint8Array, mtime: number) =>
		files().writeBytes(rel, data, mtime)
	);
	ipc.handle(Channels.fileRemove, (_e, rel: string) => files().removeFile(rel));
	ipc.handle(Channels.storageMigrate, (_e, plan: StoragePlan) => {
		if (!fileService) throw new Error('No workspace open');
		return fileService.migrateStorage(plan);
	});
	// Installable extensions (per-device under userData/extensions/).
	ipc.handle(Channels.extList, () => extStore.list());
	ipc.handle(Channels.extRead, (_e, id: string) => extStore.readPackage(id));
	ipc.handle(Channels.extInstall, (_e, pkg: ExtPackageFile) => extStore.install(pkg));
	ipc.handle(Channels.extRemove, (_e, id: string) => extStore.remove(id));
	ipc.handle(Channels.fileSave, async (_e, name: string, text: string): Promise<'saved' | null> => {
		if (!mainWindow) throw new Error('No window');
		const file = path.basename(String(name)) || 'export.txt';
		const ext = path.extname(file).slice(1);
		const picked = await dialog.showSaveDialog(mainWindow, {
			title: 'Save file',
			defaultPath: path.join(app.getPath('downloads'), file),
			filters: ext ? [{ name: `${ext.toUpperCase()} file`, extensions: [ext] }] : []
		});
		if (picked.canceled || !picked.filePath) return null;
		await fs.writeFile(picked.filePath, String(text), 'utf8');
		return 'saved';
	});
	// The app's own updates, from the folder this build was given (none: nothing is ever asked for).
	const updater = createUpdater({
		url: import.meta.env.VITE_FR5A_UPDATE_URL ?? '',
		key: import.meta.env.VITE_FR5A_UPDATE_PUBKEY ?? '',
		app: __APP_ID__,
		package: __APP_PACKAGE__,
		version: __APP_VERSION__,
		execPath: process.execPath,
		env: process.env,
		dir: path.join(app.getPath('userData'), 'updates'),
		text: http.fetch,
		download: (url, signal) => net.fetch(url, { signal, cache: 'no-store' }),
		run: runCommand,
		restart: (execPath) => {
			startAfter(process.pid, execPath, process.argv.slice(1));
			app.quit();
		},
		progress: (done) => mainWindow?.webContents.send(Channels.updateProgress, done)
	});
	ipc.handle(Channels.updateCan, () => updater.can());
	ipc.handle(Channels.updateCheck, () => updater.check());
	ipc.handle(Channels.updateInstall, () => updater.install());
	// Read-only git status of the notes (root + nested repos), for the Changes view.
	ipc.handle(Channels.gitChanges, async () => {
		const r = fileService?.root;
		return r ? workspaceChanges(r, await findNestedRepos(r)) : null;
	});

	// Git sync. The renderer never runs git itself; results/errors come back as data.
	syncHandlers = registerSyncHandlers(ipc, {
		getRoot: () => fileService?.root ?? null,
		// A sync may outlive the window (see `will-quit`).
		emit: (channel, ...args) => {
			if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args);
		},
		openConflicts: () => openConflictWindow(),
		closeConflicts: closeConflictWindow,
		trash: async (id) => {
			await fileService?.delete(id);
		},
		// The token belongs to the open space, like its folder.
		getToken: () => secrets.get(spaces.secretName(SYNC_TOKEN)),
		setToken: (token) => secrets.set(spaces.secretName(SYNC_TOKEN), token)
	});

	// Frameless window controls.
	ipc.handle(Channels.windowMinimize, () => mainWindow?.minimize());
	ipc.handle(Channels.windowMaximize, () => {
		if (!mainWindow) return;
		if (mainWindow.isMaximized()) mainWindow.unmaximize();
		else mainWindow.maximize();
	});
	ipc.handle(Channels.windowClose, () => mainWindow?.close());
}

// --- bootstrap -------------------------------------------------------------

app.whenReady().then(async () => {
	// Ties the window to its taskbar entry on Windows. On Linux the equivalent
	// is the .desktop file's StartupWMClass, which must equal the package.json
	// "name" ("fr5a-notes") — that's what Electron reports as WM_CLASS/app_id.
	app.setAppUserModelId('com.fr5a.app');

	const extStore = createExtensionStore(path.join(app.getPath('userData'), 'extensions'));
	registerIpc(extStore);
	// Workspace images (`fr5a://workspace/<path>`) and installed extension scripts (`fr5a://ext/<id>/<file>`).
	protocol.handle('fr5a', async (req) => {
		const url = new URL(req.url);
		if (url.host === 'ext') {
			const parts = url.pathname.replace(/^\/+/, '').split('/');
			if (parts.length !== 2) return new Response(null, { status: 404 });
			let id: string;
			let file: string;
			try {
				id = decodeURIComponent(parts[0]);
				file = decodeURIComponent(parts[1]);
			} catch {
				return new Response(null, { status: 404 });
			}
			const abs = await extStore.filePath(id, file);
			if (!abs) return new Response(null, { status: 404 });
			try {
				const body = await fs.readFile(abs, 'utf8');
				return new Response(body, {
					status: 200,
					headers: {
						'Content-Type': 'text/javascript; charset=utf-8',
						'Cache-Control': 'no-store'
					}
				});
			} catch {
				return new Response(null, { status: 404 });
			}
		}
		let abs: string | null | undefined = null;
		try {
			if (url.host === 'workspace') abs = fileService?.assetPath(decodeURIComponent(url.pathname));
		} catch {
			// Malformed escape: not found.
		}
		return abs ? net.fetch(pathToFileURL(abs).toString()) : new Response(null, { status: 404 });
	});
	createWindow();

	// Re-open the last workspace if it still exists.
	await migrateLegacyConfig();
	await openSavedWorkspace();
	if (fileService) pushNotesChanged();

	app.on('activate', () => {
		if (BrowserWindow.getAllWindows().length === 0) createWindow();
	});
});

/** How long quitting waits for a sync that still runs. */
const QUIT_WAIT = 15_000;

// The last edits are sent as the window closes: let that sync finish in the background. Cut
// off, nothing is lost (they are committed, the next start sends them).
let waited = false;
app.on('will-quit', (e) => {
	if (waited || !syncHandlers?.lock.taken) return;
	waited = true;
	e.preventDefault();
	void syncHandlers.lock.take(QUIT_WAIT).then(() => app.quit());
});

app.on('window-all-closed', async () => {
	await closeWorkspace();
	if (process.platform !== 'darwin') app.quit();
});
