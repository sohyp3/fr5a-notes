import { contextBridge, ipcRenderer } from 'electron';
import { Channels } from '../shared/types';
import type { ExtPackageFile, InstalledExt } from '../shared/extApi';
import { EXT_ID_RE, isValidExtFileName } from '../shared/extPackage';
import type { StoragePlan, StorageResult } from '../shared/storageMigration';
import type { SyncFile, SyncMode, SyncPolicy } from '../shared/syncPolicy';
import type { UpdateCheck, UpdateResult } from '../shared/updates';
import type {
	ConflictFile,
	GitChange,
	GitOpResponse,
	GitStash,
	HttpRequest,
	HttpResponse,
	NoteMeta,
	ResolveChoice,
	StateKey,
	SyncRepo,
	SyncResponse,
	SyncStatus,
	TagNode
} from '../shared/types';

/**
 * The single, typed bridge the renderer is allowed to touch. Everything the UI
 * can do to the filesystem funnels through here — no `nodeIntegration`, no raw
 * `ipcRenderer` in the window.
 */
const api = {
	platform: process.platform,

	getWorkspace: (): Promise<string | null> => ipcRenderer.invoke(Channels.workspaceGet),
	/** Rejects with a message to show when the folder can't be used. */
	pickWorkspace: async (): Promise<string | null> => {
		const { path, error } = (await ipcRenderer.invoke(Channels.workspacePick)) as {
			path: string | null;
			error?: string;
		};
		if (error) throw new Error(error);
		return path;
	},

	// Spaces: main closes one folder, opens the other's, then reloads the window.
	currentSpace: (): Promise<string | null> => ipcRenderer.invoke(Channels.spaceCurrent),
	openSpace: (id: string | null, opts?: { adopt?: boolean }): Promise<void> =>
		ipcRenderer.invoke(Channels.spaceOpen, id, opts),
	removeSpace: (id: string): Promise<void> => ipcRenderer.invoke(Channels.spaceRemove, id),

	listNotes: (): Promise<NoteMeta[]> => ipcRenderer.invoke(Channels.notesList),
	listTags: (): Promise<TagNode[]> => ipcRenderer.invoke(Channels.tagsList),

	readNote: (id: string): Promise<string> => ipcRenderer.invoke(Channels.noteRead, id),
	writeNote: (id: string, content: string, expect?: string): Promise<string | void> =>
		ipcRenderer.invoke(Channels.noteWrite, id, content, expect),
	createNote: (title?: string, folder?: string, content?: string): Promise<NoteMeta> =>
		ipcRenderer.invoke(Channels.noteCreate, title, folder, content),
	deleteNote: (id: string): Promise<void> => ipcRenderer.invoke(Channels.noteDelete, id),
	exportPdf: (id: string): Promise<'saved' | null> =>
		ipcRenderer.invoke(Channels.noteExportPdf, id),
	moveNote: (id: string, to: string): Promise<string> =>
		ipcRenderer.invoke(Channels.noteMove, id, to),
	moveFolder: (path: string, to: string): Promise<string> =>
		ipcRenderer.invoke(Channels.folderMove, path, to),
	deleteFolder: (path: string): Promise<void> => ipcRenderer.invoke(Channels.folderDelete, path),

	// Folders: list every sub-directory (incl. empty), create a new one.
	listFolders: (): Promise<string[]> => ipcRenderer.invoke(Channels.foldersList),
	createFolder: (name: string, parent?: string): Promise<string> =>
		ipcRenderer.invoke(Channels.folderCreate, name, parent),

	// Trash: soft-delete lands notes in `.fr5a_trash`; restore / permanent delete.
	listTrash: (): Promise<NoteMeta[]> => ipcRenderer.invoke(Channels.trashList),
	restoreNote: (id: string): Promise<string> => ipcRenderer.invoke(Channels.noteRestore, id),
	permanentDelete: (id: string): Promise<void> => ipcRenderer.invoke(Channels.trashDelete, id),

	// Persistent UI state (electron-store): last open file, sidebar, settings.
	getState: <T = unknown>(key: StateKey): Promise<T | null> =>
		ipcRenderer.invoke(Channels.stateGet, key),
	setState: (key: StateKey, value: unknown): Promise<void> =>
		ipcRenderer.invoke(Channels.stateSet, key, value),

	// Frameless titlebar controls.
	minimize: (): Promise<void> => ipcRenderer.invoke(Channels.windowMinimize),
	maximize: (): Promise<void> => ipcRenderer.invoke(Channels.windowMaximize),
	close: (): Promise<void> => ipcRenderer.invoke(Channels.windowClose),
	/** Before the window closes or the app quits: `cb` writes queued edits (main waits for it). */
	onLeave: (cb: () => Promise<void>): (() => void) => {
		leave = cb;
		return () => {
			if (leave === cb) leave = null;
		};
	},

	// Git sync. All git work happens in main; errors come back as `{ ok: false, error }`.
	syncNow: (quiet?: boolean): Promise<SyncResponse> => ipcRenderer.invoke(Channels.syncNow, quiet),
	syncResolve: (choices: ResolveChoice[]): Promise<SyncResponse> =>
		ipcRenderer.invoke(Channels.syncResolve, choices),
	syncAbort: (): Promise<SyncResponse> => ipcRenderer.invoke(Channels.syncAbort),
	/** Conflicted files of the merge awaiting resolution (conflict window). */
	syncConflicts: (): Promise<ConflictFile[]> => ipcRenderer.invoke(Channels.syncConflicts),
	/** Root + nested repos and their remotes. */
	syncRepos: (): Promise<SyncRepo[]> => ipcRenderer.invoke(Channels.syncRepos),
	/**
	 * Give workspace folder `path` its own repo syncing to `url` (system git and
	 * its credentials; the token is unused on desktop).
	 */
	syncAddRepo: (path: string, url: string): Promise<SyncResponse> =>
		ipcRenderer.invoke(Channels.syncAddRepo, path, url),
	/**
	 * Connect the notes folder to `url` (clone into an empty folder, or turn it
	 * into a repo in place) and pull. The token is kept with safeStorage and sent
	 * to git as a header per command, never written to `.git/config`. `replace`:
	 * a folder that syncs with another remote moves to this one.
	 */
	syncSetup: (url: string, token: string, replace?: boolean): Promise<SyncResponse> =>
		ipcRenderer.invoke(Channels.syncSetup, url, token, replace),
	syncStatus: (): Promise<SyncStatus> => ipcRenderer.invoke(Channels.syncStatus),
	syncForgetToken: (): Promise<void> => ipcRenderer.invoke(Channels.syncForgetToken),
	getSyncPolicy: (): Promise<SyncPolicy | null> => ipcRenderer.invoke(Channels.syncPolicyGet),
	setSyncPolicy: (policy: SyncPolicy | null): Promise<void> =>
		ipcRenderer.invoke(Channels.syncPolicySet, policy),
	/** Notes changed since the last commit; null when the folder isn't under git. */
	gitChanges: (): Promise<GitChange[] | null> => ipcRenderer.invoke(Channels.gitChanges),
	gitStash: (paths: string[], message: string): Promise<GitOpResponse> =>
		ipcRenderer.invoke(Channels.gitStash, paths, message),
	gitStashes: (): Promise<GitStash[]> => ipcRenderer.invoke(Channels.gitStashes),
	gitStashApply: (repo: string, id: string, drop: boolean): Promise<GitOpResponse> =>
		ipcRenderer.invoke(Channels.gitStashApply, repo, id, drop),
	gitStashDrop: (repo: string, id: string): Promise<GitOpResponse> =>
		ipcRenderer.invoke(Channels.gitStashDrop, repo, id),
	gitRevert: (paths: string[]): Promise<GitOpResponse> =>
		ipcRenderer.invoke(Channels.gitRevert, paths),

	// AI harness. HTTP runs in main (the renderer's CSP blocks fetch).
	httpFetch: (req: HttpRequest): Promise<HttpResponse> =>
		ipcRenderer.invoke(Channels.httpFetch, req),
	/** Stream a response body; chunks arrive on `onChunk` until the promise settles. */
	httpStream: async (
		id: string,
		req: HttpRequest,
		onChunk: (text: string) => void
	): Promise<HttpResponse> => {
		const listener = (_e: unknown, chunkId: string, text: string) => {
			if (chunkId === id) onChunk(text);
		};
		ipcRenderer.on(Channels.httpChunk, listener);
		try {
			return await ipcRenderer.invoke(Channels.httpStream, id, req);
		} finally {
			ipcRenderer.off(Channels.httpChunk, listener);
		}
	},
	httpAbort: (id: string): Promise<void> => ipcRenderer.invoke(Channels.httpAbort, id),
	/** The open space's secret, or the device's own. */
	getSecret: (name: string, opts?: { device?: boolean }): Promise<string | null> =>
		ipcRenderer.invoke(Channels.secretGet, name, opts),
	setSecret: (name: string, value: string | null, opts?: { device?: boolean }): Promise<void> =>
		ipcRenderer.invoke(Channels.secretSet, name, value, opts),
	readMeta: (rel: string): Promise<string | null> => ipcRenderer.invoke(Channels.metaRead, rel),
	writeMeta: (rel: string, content: string): Promise<void> =>
		ipcRenderer.invoke(Channels.metaWrite, rel, content),
	/** Files newest first, then folders as `name/`. */
	listMeta: (rel: string): Promise<string[]> => ipcRenderer.invoke(Channels.metaList, rel),
	deleteMeta: (rel: string): Promise<void> => ipcRenderer.invoke(Channels.metaDelete, rel),

	/** Workspace images load over the `fr5a:` protocol main registers (images only). */
	assetUrl: (path: string): string =>
		`fr5a://workspace/${path.split('/').map(encodeURIComponent).join('/')}`,
	saveAsset: (path: string, data: Uint8Array): Promise<string> =>
		ipcRenderer.invoke(Channels.assetSave, path, data),
	listImages: (dir: string): Promise<string[]> => ipcRenderer.invoke(Channels.assetList, dir),
	listFilesOf: (mode: SyncMode): Promise<SyncFile[]> => ipcRenderer.invoke(Channels.filesOf, mode),
	readFileBytes: (path: string): Promise<Uint8Array | null> =>
		ipcRenderer.invoke(Channels.fileRead, path),
	writeFileBytes: (path: string, data: Uint8Array, mtime: number): Promise<void> =>
		ipcRenderer.invoke(Channels.fileWrite, path, data, mtime),
	removeFile: (path: string): Promise<void> => ipcRenderer.invoke(Channels.fileRemove, path),
	migrateStorage: (plan: StoragePlan): Promise<StorageResult> =>
		ipcRenderer.invoke(Channels.storageMigrate, plan),

	// Installable extensions (per-device; files served over `fr5a://ext/<id>/<file>`).
	listExtensions: (): Promise<InstalledExt[]> => ipcRenderer.invoke(Channels.extList),
	readExtensionPackage: (id: string): Promise<ExtPackageFile | null> =>
		ipcRenderer.invoke(Channels.extRead, id),
	installExtension: (pkg: ExtPackageFile): Promise<InstalledExt> =>
		ipcRenderer.invoke(Channels.extInstall, pkg),
	removeExtension: (id: string): Promise<void> => ipcRenderer.invoke(Channels.extRemove, id),
	saveFile: (name: string, text: string, mime: string): Promise<'saved' | null> =>
		ipcRenderer.invoke(Channels.fileSave, name, text, mime),
	extensionFileUrl: async (id: string, file: string): Promise<string> => {
		if (typeof id !== 'string' || !EXT_ID_RE.test(id))
			throw new Error(`Invalid extension id: ${String(id)}`);
		if (typeof file !== 'string' || !isValidExtFileName(file))
			throw new Error(`Invalid extension file: ${String(file)}`);
		return `fr5a://ext/${id}/${file}`;
	},

	/** A pull stopped on conflicts; returns an unsubscribe fn. */
	onSyncConflict: (cb: (files: ConflictFile[]) => void): (() => void) => {
		const listener = (_e: unknown, files: ConflictFile[]) => cb(files);
		ipcRenderer.on(Channels.syncConflict, listener);
		return () => ipcRenderer.off(Channels.syncConflict, listener);
	},
	/** A sync (or conflict resolution) finished and files on disk may have changed. */
	onSyncDone: (cb: () => void): (() => void) => {
		const listener = () => cb();
		ipcRenderer.on(Channels.syncDone, listener);
		return () => ipcRenderer.off(Channels.syncDone, listener);
	},

	// The app's own updates (main/updater.ts).
	canUpdate: (): Promise<boolean> => ipcRenderer.invoke(Channels.updateCan),
	checkUpdate: (): Promise<UpdateCheck> => ipcRenderer.invoke(Channels.updateCheck),
	installUpdate: (): Promise<UpdateResult> => ipcRenderer.invoke(Channels.updateInstall),
	onUpdateProgress: (cb: (done: number) => void): (() => void) => {
		const listener = (_e: unknown, done: number) => cb(done);
		ipcRenderer.on(Channels.updateProgress, listener);
		return () => ipcRenderer.off(Channels.updateProgress, listener);
	},

	/** Subscribe to index changes; returns an unsubscribe fn. */
	onNotesChanged: (cb: () => void): (() => void) => {
		const listener = () => cb();
		ipcRenderer.on(Channels.notesChanged, listener);
		return () => ipcRenderer.off(Channels.notesChanged, listener);
	}
};

export type Api = typeof api;

// Always answered, so a window whose page never subscribed still closes at once.
let leave: (() => Promise<void>) | null = null;
ipcRenderer.on(Channels.windowFlush, () => {
	void Promise.resolve(leave?.())
		.catch(() => {})
		.finally(() => ipcRenderer.send(Channels.windowFlushed));
});

contextBridge.exposeInMainWorld('api', api);
