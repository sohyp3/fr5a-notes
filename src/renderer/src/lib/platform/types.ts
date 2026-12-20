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
} from '../../../../shared/types';
import type { SyncFile, SyncMode, SyncPolicy } from '../../../../shared/syncPolicy';
import type { StoragePlan, StorageResult } from '../../../../shared/storageMigration';
import type { UpdateCheck, UpdateResult } from '../../../../shared/updates';
import type {
	ExtPackageFile,
	InstalledExt,
	SaveFileResult,
	WidgetContent
} from '../../../../shared/extApi';

/**
 * Everything the renderer may ask of the host. The UI talks to this interface
 * only (via `platform` from `lib/platform`), never to `window.api` directly, so
 * a non-Electron host can supply its own implementation.
 */
export interface PlatformApi {
	/** Host OS, as `process.platform` on desktop ('linux', 'darwin', …); on the
	 * mobile Capacitor hosts, Capacitor's platform id ('android', 'ios'). */
	readonly platform: string;
	/** Show the conflict resolver inside the main window (no second window on this host). */
	readonly conflictsInline?: boolean;

	getWorkspace(): Promise<string | null>;
	/** Let the user pick the notes folder; null = cancelled. Rejects with a message to show. */
	pickWorkspace(): Promise<string | null>;

	listNotes(): Promise<NoteMeta[]>;
	listTags(): Promise<TagNode[]>;

	readNote(id: string): Promise<string>;
	/**
	 * Write a note. `expect`: the text this edit was made from; a file that has another one by now
	 * (a sync or another app wrote it) is left alone, and that text comes back to merge with.
	 */
	writeNote(id: string, content: string, expect?: string): Promise<string | void>;
	createNote(title?: string, folder?: string, content?: string): Promise<NoteMeta>;
	deleteNote(id: string): Promise<void>;
	/** Export the currently rendered note through the host's native PDF/print dialog. */
	exportPdf?(id: string): Promise<'saved' | 'opened' | null>;
	/**
	 * Move / rename a note to workspace path `to` (its folder is created; the
	 * extension is kept when `to` has none). A taken name gets a numeric
	 * suffix. Returns the note's final id.
	 */
	moveNote(id: string, to: string): Promise<string>;
	/**
	 * Move / rename a folder and everything in it. Refused when `to` exists,
	 * lies inside the folder, or the folder holds a nested git repo.
	 */
	moveFolder(path: string, to: string): Promise<string>;
	/**
	 * Soft-delete a folder: every file in it goes to the trash at its mirrored
	 * path (notes restorable one by one), then the folder goes. Refused for a
	 * folder holding a nested git repo or a locked note.
	 */
	deleteFolder(path: string): Promise<void>;

	listFolders(): Promise<string[]>;
	createFolder(name: string, parent?: string): Promise<string>;

	listTrash(): Promise<NoteMeta[]>;
	restoreNote(id: string): Promise<string>;
	permanentDelete(id: string): Promise<void>;

	/** Persistent UI state: last open file, sidebar, settings, theme. */
	getState<T = unknown>(key: StateKey): Promise<T | null>;
	setState(key: StateKey, value: unknown): Promise<void>;

	/** Frameless titlebar controls; absent on hosts without window chrome (Android). */
	minimize?(): Promise<void>;
	maximize?(): Promise<void>;
	close?(): Promise<void>;

	/**
	 * Git sync: get every repo's changes and send this device's. Errors come back as
	 * `{ ok: false, error }`. `quiet`: a background sync. A conflict changes nothing and comes
	 * back as `blocked`; without it, the conflict window opens (`onSyncConflict`).
	 */
	syncNow(quiet?: boolean): Promise<SyncResponse>;
	syncResolve(choices: ResolveChoice[]): Promise<SyncResponse>;
	syncAbort(): Promise<SyncResponse>;
	/** Conflicted files of the merge awaiting resolution (conflict window). */
	syncConflicts(): Promise<ConflictFile[]>;

	/** The workspace's repos: root + nested folders with their own remotes. */
	syncRepos?(): Promise<SyncRepo[]>;
	/**
	 * Add a nested repo: clone `url` into workspace folder `path`, or turn an
	 * existing folder into its own repo pointing at `url`. Android keeps a
	 * per-repo token; desktop uses system git credentials. The parent repo's
	 * `.gitignore` gets the folder so its notes never reach the root remote.
	 */
	syncAddRepo?(path: string, url: string, token: string): Promise<SyncResponse>;
	/** Android: stop syncing a nested repo (its files stay on disk). */
	syncRemoveRepo?(path: string): Promise<void>;
	/**
	 * Notes changed since the last commit (root + nested repos), with the
	 * committed text for diffing. Null when the workspace isn't under git.
	 */
	gitChanges?(): Promise<GitChange[] | null>;
	/** Stash these changed notes (workspace paths; one stash per repo) and revert them. */
	gitStash?(paths: string[], message: string): Promise<GitOpResponse>;
	/** Stashes of every repo, newest first. */
	gitStashes?(): Promise<GitStash[]>;
	/** Bring a stash back; `drop` removes it once applied cleanly. */
	gitStashApply?(repo: string, id: string, drop: boolean): Promise<GitOpResponse>;
	gitStashDrop?(repo: string, id: string): Promise<GitOpResponse>;
	/** Revert notes to the last commit; notes it doesn't have go to the trash. */
	gitRevert?(paths: string[]): Promise<GitOpResponse>;

	/**
	 * First-run connect / clone to a remote with its token (kept in secure storage), then
	 * pull. A folder that already syncs with another remote is refused, unless `replace`:
	 * then it moves to this one, history included, and the token with it.
	 */
	syncSetup?(url: string, token: string, replace?: boolean): Promise<SyncResponse>;
	syncStatus?(): Promise<SyncStatus>;
	syncForgetToken?(): Promise<void>;
	/**
	 * Which files git may send (`shared/syncPolicy.ts`), kept with this copy of the notes. Null:
	 * none is set and everything is synced. A damaged one rejects, and so does every sync.
	 */
	getSyncPolicy?(): Promise<SyncPolicy | null>;
	setSyncPolicy?(policy: SyncPolicy | null): Promise<void>;

	/** AI harness: outbound HTTP (http/https only). Non-2xx comes back as data, not a throw. */
	httpFetch(req: HttpRequest): Promise<HttpResponse>;
	/**
	 * Streamed request: body text arrives on `onChunk`. Hosts without streaming
	 * (Android) omit this; callers fall back to `httpFetch` and parse the whole body.
	 */
	httpStream?(id: string, req: HttpRequest, onChunk: (text: string) => void): Promise<HttpResponse>;
	httpAbort?(id: string): Promise<void>;

	/**
	 * Secrets (API keys): OS keyring on desktop, Keystore on Android, this tab's session on the
	 * web. `device`: the secret belongs to the device, not to the open space, and on the web it
	 * survives closing the tab (localStorage). Hosts without spaces have one set of secrets.
	 */
	getSecret(name: string, opts?: { device?: boolean }): Promise<string | null>;
	setSecret(name: string, value: string | null, opts?: { device?: boolean }): Promise<void>;

	/**
	 * Spaces: fully separate sets of notes, state and secrets on one device
	 * (docs/extensions.md → Spaces). Hosts without these have only the default one.
	 * Ids match `/^[a-z0-9]{1,64}$/`; anything else throws.
	 */
	/** The open space's id; null = the default one. */
	currentSpace?(): Promise<string | null>;
	/**
	 * Open a space (made on first use), then reload the app. `adopt`: a space that doesn't
	 * exist yet takes over the default space's notes, state and secrets, which leaves the
	 * default space empty (on desktop the folder stays where it is). Flush edits first. Does nothing when the space is already open.
	 */
	openSpace?(id: string | null, opts?: { adopt?: boolean }): Promise<void>;
	/**
	 * Delete a space's notes, state and secrets from this device. Not the open one. On desktop
	 * the notes folder is the user's and stays.
	 */
	removeSpace?(id: string): Promise<void>;

	/**
	 * A URL an `<img>` can load for a workspace image (workspace-relative
	 * path). Absent on hosts that can't show local files. The web host reads
	 * the file first (a `blob:` URL), so it answers with a promise.
	 */
	assetUrl?(path: string): string | Promise<string>;
	/**
	 * Write an image at workspace path `path` (its folder is created; a taken
	 * name gets a numeric suffix). Returns the path written.
	 */
	saveAsset?(path: string, data: Uint8Array): Promise<string>;
	/** Image files under workspace folder `dir`, recursive (Settings → Advanced → Folders & storage). */
	listImages?(dir: string): Promise<string[]>;
	/**
	 * Every file of the notes folder whose sync mode is `mode`, dot-folders included; not git's
	 * files, links and nested repos. Rejects when a folder can't be read: a short list would look
	 * like deleted files.
	 */
	listFilesOf?(mode: SyncMode): Promise<SyncFile[]>;
	/** A file's bytes; null = no such file. */
	readFileBytes?(path: string): Promise<Uint8Array | null>;
	/** Write a file whole or not at all, with its time; the note list follows. */
	writeFileBytes?(path: string, data: Uint8Array, mtime: number): Promise<void>;
	/** Remove a file for good, and the folders that leaves empty. */
	removeFile?(path: string): Promise<void>;
	/**
	 * Run a storage plan (`shared/storageMigration.ts`): rewrite the notes'
	 * links, then move the files into `.fr5a/`, every mtime kept.
	 */
	migrateStorage?(plan: StoragePlan): Promise<StorageResult>;

	/** Files under the workspace's hidden `.fr5a/` folder (paths relative to it). */
	readMeta(rel: string): Promise<string | null>;
	writeMeta(rel: string, content: string): Promise<void>;
	/** Entries of a `.fr5a/` sub-directory: files newest first, then folders as `name/`. */
	listMeta(rel: string): Promise<string[]>;
	deleteMeta(rel: string): Promise<void>;

	/**
	 * Hardware back button (Android). `cb` returns true when it handled the
	 * press; otherwise the host falls back to its default (exit the app).
	 */
	onBackButton?(cb: () => boolean): () => void;

	/**
	 * The app is about to close (desktop: the window, held until `cb` settles)
	 * or go to the background (mobile `pause`): `cb` writes queued edits.
	 */
	onLeave?(cb: () => Promise<void>): () => void;

	/** Event subscriptions; each returns an unsubscribe fn. */
	onSyncConflict(cb: (files: ConflictFile[]) => void): () => void;
	onSyncDone(cb: () => void): () => void;
	onNotesChanged(cb: () => void): () => void;

	/**
	 * The app's own updates (shared/updates.ts; absent on iOS). `canUpdate`: this build has an
	 * updates folder and this install can replace itself. `installUpdate` gets what the last check
	 * found and puts it in place; the app then restarts (Android: the system's installer opens).
	 */
	canUpdate?(): Promise<boolean>;
	checkUpdate?(): Promise<UpdateCheck>;
	installUpdate?(): Promise<UpdateResult>;
	/** How much of the update is downloaded, 0 to 1. */
	onUpdateProgress?(cb: (done: number) => void): () => void;

	/** Installed extensions stored on this device (absent on hosts that cannot install). */
	listExtensions?(): Promise<InstalledExt[]>;
	/** Read back an installed extension as a `.fr5ax` package, or `null` if missing/corrupt. */
	readExtensionPackage?(id: string): Promise<ExtPackageFile | null>;
	/** Install (or replace an existing one with the same id) a `.fr5ax` package. */
	installExtension?(pkg: ExtPackageFile): Promise<InstalledExt>;
	/** Remove an installed extension by id. */
	removeExtension?(id: string): Promise<void>;
	/** Resolve a CSP-allowed script URL for one file of an installed extension. */
	extensionFileUrl?(id: string, file: string): Promise<string>;
	/**
	 * Save a text file the user exports (optional; extensions fall back to a download).
	 * `'saved'`: where the host says (desktop: the picked path; Android / iOS: Documents/fr5a/);
	 * `'saved-app'`: Documents wasn't writable (Android 10 and older), so it went to the app's
	 * own files folder (Android/data/<app>/files/fr5a/); `'downloaded'`: a browser download;
	 * null: cancelled.
	 */
	saveFile?(name: string, text: string, mime: string): Promise<SaveFileResult>;

	/**
	 * Home-screen widget (Android only; `HomeWidgetPlugin.java`): show `content` on every placed
	 * widget, or the empty "fr5a · Open" widget for null. Extensions reach it as `host.widget`.
	 */
	setWidget?(content: WidgetContent | null): Promise<void>;
	/** A widget button pressed while the app was running; returns unsubscribe. */
	onWidgetAction?(cb: (action: string) => void): () => void;
	/** The widget button action that launched the app (cold start), taken once; null if none. */
	widgetLaunchAction?(): Promise<string | null>;
}
