import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import chokidar, { type FSWatcher } from 'chokidar';
import { NoteIndex } from './db';
import { parseTags } from './tags';
import type { NoteMeta } from '../shared/types';
import {
	folderDeleteError,
	folderMoveError,
	isAppAssetPath,
	isAssetPathAllowed,
	isHiddenPath,
	isCsvPath,
	isNotePath,
	isScannedPath,
	noteExt,
	noteFileStem,
	noteMoveError
} from '../shared/paths';
import { noteSnippet } from '../shared/snippet';
import { csvSnippet } from '../shared/csvMeta';
import { isEncryptedNote } from '../shared/encrypted';
import { markdownBody } from '../shared/frontmatter';
import type { StoragePlan, StorageResult } from '../shared/storageMigration';
import { applyStorageMigration } from './storageMigration';
import {
	filePathError,
	INCOMING,
	INCOMING_DIR,
	modeOf,
	neverSynced,
	type SyncFile,
	type SyncMode,
	type SyncPolicy
} from '../shared/syncPolicy';

const missing = (err: unknown) =>
	['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException)?.code ?? '');
/** What's at `p` itself (a link isn't followed), or null. */
const lstat = (p: string) =>
	fs.lstat(p).catch((err) => {
		if (missing(err)) return null;
		throw err;
	});

/** Hidden folder (at the workspace root) that holds soft-deleted notes. */
const TRASH_DIR = '.fr5a_trash';

/**
 * The "Local File Service": owns a workspace directory of Markdown files.
 *
 * Responsibilities, in the spirit of a self-contained Rust service:
 *   - full scan of the directory into the SQLite index,
 *   - incremental re-index on filesystem changes (via chokidar),
 *   - the read / write / create / delete operations the UI drives.
 *
 * It never holds note bodies in memory beyond a single operation — the disk is
 * always the source of truth. `onChange` fires (debounced) whenever the index
 * shifts so the renderer can refetch.
 */
export class FileService {
	private watcher: FSWatcher | null = null;
	private changeTimer: NodeJS.Timeout | null = null;

	constructor(
		public root: string,
		private index: NoteIndex,
		private onChange: () => void
	) {}

	/** Absolute path -> workspace-relative id. */
	private toId(absPath: string): string {
		return path.relative(this.root, absPath);
	}

	private isNote(p: string): boolean {
		return isNotePath(p);
	}

	/** Derive metadata from a file's raw contents. */
	private buildMeta(absPath: string, raw: string, mtime: number): NoteMeta {
		// CSV: table text, no metadata comments, tags or encryption (shared/csvMeta.ts).
		if (isCsvPath(absPath))
			return {
				id: this.toId(absPath),
				absPath,
				title: path.basename(absPath, path.extname(absPath)),
				snippet: csvSnippet(raw),
				mtime,
				tags: [],
				pinned: false,
				locked: false,
				aiLocal: false,
				encrypted: false
			};
		const pinned = /^\s*<!--\s*pinned:\s*true\s*-->\s*$/im.test(raw);
		const locked = /^\s*<!--\s*locked:\s*true\s*-->\s*$/im.test(raw);
		const aiLocal = /^\s*<!--\s*ai:\s*local\s*-->\s*$/im.test(raw);
		const fileTitle = path.basename(absPath, path.extname(absPath));
		// Encrypted: only ciphertext here. The renderer shows the real title once unlocked.
		if (isEncryptedNote(raw)) {
			return {
				id: this.toId(absPath),
				absPath,
				title: fileTitle,
				snippet: '',
				mtime,
				tags: [],
				pinned,
				locked,
				aiLocal,
				encrypted: true
			};
		}
		// Strip hidden metadata comments (dir / pinned / locked) so they never
		// surface as the title or in the snippet.
		const body = markdownBody(raw).replace(
			/^\s*<!--\s*(?:dir:\s*(?:rtl|ltr)|pinned:\s*(?:true|false)|locked:\s*(?:true|false)|ai:\s*local)\s*-->\s*$/gim,
			''
		);
		const lines = body.split('\n');
		// Title: first Markdown heading, else first non-empty line, else filename.
		let title = '';
		for (const line of lines) {
			const t = line.trim();
			// Comment lines (highlights, image sizes) are never the title.
			if (!t || /^<!--.*-->$/.test(t)) continue;
			title = t.replace(/^#{1,6}\s*/, '');
			break;
		}
		if (!title) title = fileTitle;

		// Snippet: the body after the title line, flattened (shared/snippet.ts).
		const snippet = noteSnippet(body);

		return {
			id: this.toId(absPath),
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

	/** True for anything inside the `.fr5a_trash` folder. */
	private isTrashPath(absPath: string): boolean {
		const rel = this.toId(absPath);
		return rel === TRASH_DIR || rel.startsWith(`${TRASH_DIR}/`) || rel.startsWith(`${TRASH_DIR}\\`);
	}

	private async indexFile(absPath: string): Promise<void> {
		// Trashed notes must never enter the live index (a note reopened from the
		// trash and saved would otherwise reappear in the main list).
		if (this.isTrashPath(absPath)) return;
		try {
			const [raw, stat] = await Promise.all([fs.readFile(absPath, 'utf8'), fs.stat(absPath)]);
			this.index.upsert(this.buildMeta(absPath, raw, stat.mtimeMs));
		} catch {
			// File vanished between the event and the read — treat as removed.
			this.index.remove(this.toId(absPath));
		}
	}

	/** Workspace-relative id with `/` separators. */
	private relId(absPath: string): string {
		return this.toId(absPath).replace(/\\/g, '/');
	}

	/** Recursively collect note paths, skipping dot-dirs (but `.fr5a/chats`) and node_modules. */
	private async collect(dir: string, out: string[]): Promise<void> {
		let entries: import('node:fs').Dirent[];
		try {
			entries = await fs.readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const full = path.join(dir, entry.name);
			if (entry.name === 'node_modules' || !isScannedPath(this.relId(full))) continue;
			if (entry.isDirectory()) await this.collect(full, out);
			else if (entry.isFile() && this.isNote(full)) out.push(full);
		}
	}

	/** Full scan: rebuild the index from scratch, then start watching. */
	async start(): Promise<void> {
		this.index.clear();
		const files: string[] = [];
		await this.collect(this.root, files);
		await Promise.all(files.map((f) => this.indexFile(f)));
		this.startWatching();
		this.onChange();
	}

	private startWatching(): void {
		this.watcher = chokidar.watch(this.root, {
			// Dot-folders (but saved chats in `.fr5a/chats`) and node_modules.
			ignored: (p) => {
				const rel = this.relId(p);
				if (!rel || rel.startsWith('..')) return false;
				return /(^|\/)node_modules(\/|$)/.test(rel) || !isScannedPath(rel);
			},
			ignoreInitial: true,
			awaitWriteFinish: { stabilityThreshold: 200, pollInterval: 50 }
		});
		const onFsEvent = async (absPath: string, removed = false) => {
			if (!this.isNote(absPath)) return;
			if (removed) this.index.remove(this.toId(absPath));
			else await this.indexFile(absPath);
			this.scheduleChange();
		};
		this.watcher
			.on('add', (p) => onFsEvent(p))
			.on('change', (p) => onFsEvent(p))
			.on('unlink', (p) => onFsEvent(p, true))
			// Empty folders don't touch the note index, but the sidebar tree still
			// needs to learn about them — nudge the renderer to refetch folders.
			.on('addDir', () => this.scheduleChange())
			.on('unlinkDir', () => this.scheduleChange());
	}

	/** Coalesce bursty watcher events into a single UI refresh. */
	private scheduleChange(): void {
		if (this.changeTimer) clearTimeout(this.changeTimer);
		this.changeTimer = setTimeout(() => this.onChange(), 120);
	}

	// --- operations the renderer calls -------------------------------------

	async read(id: string): Promise<string> {
		return fs.readFile(path.join(this.root, id), 'utf8');
	}

	/**
	 * Write body to disk and re-index synchronously so the UI stays coherent. A file that
	 * doesn't have `expect` (any more) is left alone: its text comes back instead.
	 */
	async write(id: string, content: string, expect?: string): Promise<string | void> {
		const absPath = path.join(this.root, id);
		const disk = await fs.readFile(absPath, 'utf8').catch(() => null);
		// Unchanged content: skip the write so the mtime (list order) stays put.
		if (disk === content) return;
		if (expect !== undefined && disk !== null && disk !== expect) return disk;
		await fs.mkdir(path.dirname(absPath), { recursive: true });
		await fs.writeFile(absPath, content, 'utf8');
		await this.indexFile(absPath);
		this.scheduleChange();
	}

	/**
	 * Absolute path of a workspace image, for the `fr5a:` protocol: null for
	 * anything outside the workspace, that isn't an image, or that sits in a
	 * dot-folder other than `.fr5a/assets`.
	 */
	assetPath(rel: string): string | null {
		const root = path.resolve(this.root);
		const abs = path.resolve(root, rel.replace(/^[/\\]+/, ''));
		return abs.startsWith(root + path.sep) && isAssetPathAllowed(this.relId(abs)) ? abs : null;
	}

	/**
	 * Write an image (pasted / dropped into a note) at workspace path `rel`; a
	 * taken name gets a numeric suffix. Returns the path written.
	 */
	async saveAsset(rel: string, data: Uint8Array): Promise<string> {
		const dest = this.safeSubdir(rel);
		if (!dest || !isAssetPathAllowed(dest)) throw new Error(`Not an image path: ${rel}`);
		const target = await this.uniquePath(path.join(this.root, dest));
		await fs.mkdir(path.dirname(target), { recursive: true });
		await fs.writeFile(target, data);
		// A new image folder outside `.fr5a/` shows up in the sidebar.
		this.scheduleChange();
		return this.toId(target).replace(/\\/g, '/');
	}

	/** Image files under workspace folder `dir` (recursive; app or non-hidden folders only). */
	async listImages(dir: string): Promise<string[]> {
		const from = this.safeSubdir(dir);
		if (!from || (isHiddenPath(from) && !isAppAssetPath(`${from}/x.png`))) return [];
		const files: string[] = [];
		await this.collectFiles(path.join(this.root, from), files);
		return files
			.map((f) => this.relId(f))
			.filter((id) => isAssetPathAllowed(id))
			.sort();
	}

	/** Every file of sync mode `mode`; rejects when a folder can't be read (see `PlatformApi`). */
	async listFilesOf(mode: SyncMode, policy: SyncPolicy | null): Promise<SyncFile[]> {
		const out: SyncFile[] = [];
		const walk = async (dir: string, rel: string): Promise<void> => {
			const entries = await fs.readdir(dir, { withFileTypes: true });
			// A nested repo is synced by itself.
			if (rel && entries.some((e) => e.name === '.git')) return;
			for (const entry of entries) {
				if (neverSynced(entry.name)) continue;
				const abs = path.join(dir, entry.name);
				const id = `${rel}${entry.name.normalize('NFC')}`;
				if (entry.isDirectory()) await walk(abs, `${id}/`);
				else if (entry.isFile() && !id.startsWith(INCOMING) && modeOf(policy, id) === mode) {
					const info = await lstat(abs);
					// Gone since the folder was read: deleted, not unreadable.
					if (info) out.push({ path: id, mtime: info.mtimeMs, size: info.size });
				}
			}
		};
		await walk(this.root, '');
		return out;
	}

	/**
	 * Where file `rel` is (or would be) on disk, refusing anything outside the notes: `..`, git's
	 * files, a link anywhere on the way, a nested repo. Finds names macOS spells its own way (NFD).
	 */
	private async filePath(rel: string): Promise<string> {
		const err = filePathError(rel);
		if (err) throw new Error(err);
		const refuse = () => new Error(`Not a file of your notes: ${rel}`);
		let at = this.root;
		const parts = rel.split('/');
		for (const [i, part] of parts.entries()) {
			let next = path.join(at, part);
			let info = await lstat(next);
			if (!info) {
				const other = path.join(at, part.normalize('NFD'));
				info = await lstat(other);
				if (info) next = other;
			}
			at = next;
			if (!info) continue;
			const last = i === parts.length - 1;
			if (info.isSymbolicLink() || (last ? !info.isFile() : !info.isDirectory())) throw refuse();
			if (!last && (await lstat(path.join(at, '.git')))) throw refuse();
		}
		return at;
	}

	async readBytes(rel: string): Promise<Uint8Array | null> {
		const file = await this.filePath(rel);
		return fs.readFile(file).catch((err) => {
			if (missing(err)) return null;
			throw err;
		});
	}

	/** Through a temporary file, so a crash never leaves half a note. The watcher re-indexes. */
	async writeBytes(rel: string, data: Uint8Array, mtime: number): Promise<void> {
		const target = await this.filePath(rel);
		const tmp = await this.filePath(`${INCOMING}${randomBytes(8).toString('hex')}`);
		await fs.mkdir(path.join(this.root, INCOMING_DIR), { recursive: true });
		try {
			await fs.writeFile(tmp, data);
			await fs.utimes(tmp, new Date(), new Date(mtime));
			await fs.mkdir(path.dirname(target), { recursive: true });
			await fs.rename(tmp, target);
		} catch (err) {
			await fs.rm(tmp, { force: true });
			throw err;
		}
		await this.filesChanged(target);
	}

	async removeFile(rel: string): Promise<void> {
		const target = await this.filePath(rel);
		await fs.rm(target, { force: true });
		for (let dir = path.dirname(target); dir !== this.root; dir = path.dirname(dir))
			try {
				await fs.rmdir(dir);
			} catch {
				break; // not empty
			}
		await this.filesChanged(target);
	}

	private async filesChanged(abs: string): Promise<void> {
		if (this.isNote(abs) && isScannedPath(this.relId(abs))) await this.indexFile(abs);
		this.scheduleChange();
	}

	/**
	 * Run a storage plan (Settings → Advanced → Folders & storage): rewrite links, move
	 * images and saved chats into `.fr5a/`, mtimes kept. See main/storageMigration.ts.
	 */
	async migrateStorage(plan: StoragePlan): Promise<StorageResult> {
		const res = await applyStorageMigration(this.root, plan);
		for (const id of res.written) await this.indexFile(path.join(this.root, id));
		for (const [from, to] of res.renamed) {
			if (!this.isNote(to)) continue;
			this.index.remove(from);
			await this.indexFile(path.join(this.root, to));
		}
		this.scheduleChange();
		return { moved: res.moved, rewritten: res.rewritten, skipped: res.skipped };
	}

	/**
	 * Create a fresh note with a unique filename derived from `title`, inside the
	 * workspace-relative `folder` (defaults to the root). When `content` is given
	 * it becomes the file body verbatim (used when a draft written in the editor
	 * is first saved — the typed H1 names the file).
	 */
	async create(title = 'Untitled', folder = '', content?: string): Promise<NoteMeta> {
		const base = noteFileStem(title);
		const heading = title.trim().replace(/[/\\?%*:|"<>]/g, '-') || 'Untitled';
		// Guard against a folder escaping the workspace (e.g. `..`).
		const dir = this.safeSubdir(folder);
		let name = `${base}.md`;
		let n = 1;
		// Avoid clobbering an existing file.
		while (await this.exists(path.join(this.root, dir, name))) {
			name = `${base}_${++n}.md`;
		}
		const id = dir ? `${dir}/${name}` : name;
		await this.write(id, content ?? `# ${heading}\n\n`);
		const raw = await this.read(id);
		const stat = await fs.stat(path.join(this.root, id));
		return this.buildMeta(path.join(this.root, id), raw, stat.mtimeMs);
	}

	/**
	 * Create an empty sub-directory named `name` inside `parent`
	 * (workspace-relative, '' = root). Returns the new folder's relative id.
	 */
	async createFolder(name: string, parent = ''): Promise<string> {
		const clean = name.trim().replace(/[/\\?%*:|"<>]/g, '-');
		if (!clean) throw new Error('Folder name is empty');
		const dir = this.safeSubdir(parent);
		let rel = dir ? `${dir}/${clean}` : clean;
		let n = 1;
		while (await this.exists(path.join(this.root, rel))) {
			rel = dir ? `${dir}/${clean} ${++n}` : `${clean} ${++n}`;
		}
		await fs.mkdir(path.join(this.root, rel), { recursive: true });
		this.scheduleChange();
		return rel;
	}

	/** Every sub-directory in the workspace (relative paths), including empty ones. */
	async listFolders(): Promise<string[]> {
		const out: string[] = [];
		await this.collectDirs(this.root, out);
		return out.sort();
	}

	/** Recursively collect sub-directory paths, skipping dot-dirs and node_modules. */
	private async collectDirs(dir: string, out: string[]): Promise<void> {
		let entries: import('node:fs').Dirent[];
		try {
			entries = await fs.readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (!entry.isDirectory()) continue;
			if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
			const full = path.join(dir, entry.name);
			out.push(this.toId(full));
			await this.collectDirs(full, out);
		}
	}

	/** Normalise a caller-supplied folder to a safe, workspace-relative path. */
	private safeSubdir(folder: string): string {
		const norm = path.normalize(folder).replace(/^([/\\]|\.\.?([/\\]|$))+/, '');
		return norm === '.' ? '' : norm.replace(/\\/g, '/');
	}

	/**
	 * Move / rename a note to workspace path `to` (its folder is created). A
	 * taken name gets a numeric suffix; returns the note's final id.
	 */
	async move(id: string, to: string): Promise<string> {
		const from = this.safeSubdir(id);
		let dest = this.safeSubdir(to);
		if (dest && !noteExt(dest)) dest += noteExt(from) || '.md';
		const err = noteMoveError(from, dest);
		if (err) throw new Error(err);
		if (dest === from) return from;
		const src = path.join(this.root, from);
		// A case-only rename is the same file on case-insensitive disks: no suffix.
		const target =
			dest.toLowerCase() === from.toLowerCase()
				? path.join(this.root, dest)
				: await this.uniquePath(path.join(this.root, dest));
		await fs.mkdir(path.dirname(target), { recursive: true });
		await fs.rename(src, target);
		this.index.remove(from);
		await this.indexFile(target);
		this.scheduleChange();
		return this.toId(target).replace(/\\/g, '/');
	}

	/**
	 * Move / rename a folder (with everything in it) to workspace path `to`.
	 * Refused when `to` exists, lies inside the folder, or the folder holds a
	 * nested git repo (its sync setup is tied to the path).
	 */
	async moveFolder(dir: string, to: string): Promise<string> {
		const from = this.safeSubdir(dir);
		const dest = this.safeSubdir(to);
		if (dest === from) return from;
		const err = folderMoveError(from, dest);
		if (err) throw new Error(err);
		const src = path.join(this.root, from);
		const target = path.join(this.root, dest);
		if (dest.toLowerCase() !== from.toLowerCase() && (await this.exists(target))) {
			throw new Error(`“${dest}” already exists.`);
		}
		if (await this.holdsRepo(src)) {
			throw new Error(`“${from}” has its own git repo — move it outside fr5a.`);
		}
		await fs.mkdir(path.dirname(target), { recursive: true });
		await fs.rename(src, target);
		this.index.removeUnder(from);
		const files: string[] = [];
		await this.collect(target, files);
		await Promise.all(files.map((f) => this.indexFile(f)));
		this.scheduleChange();
		return dest;
	}

	/** True when `dir` or anything below it is a git repo (has a `.git`). */
	private async holdsRepo(dir: string): Promise<boolean> {
		let entries: import('node:fs').Dirent[];
		try {
			entries = await fs.readdir(dir, { withFileTypes: true });
		} catch {
			return false;
		}
		for (const entry of entries) {
			if (entry.name === '.git') return true;
			if (entry.isDirectory() && entry.name !== 'node_modules') {
				if (await this.holdsRepo(path.join(dir, entry.name))) return true;
			}
		}
		return false;
	}

	/**
	 * Soft-delete: move the note into `.fr5a_trash`, mirroring its original
	 * relative path so it can be restored to exactly where it came from. The
	 * trash dir is dot-prefixed, so the scanner/watcher ignore it — trashed notes
	 * never pollute the live index.
	 */
	async delete(id: string): Promise<void> {
		const src = path.join(this.root, id);
		// A locked note is protected: refuse to delete until it's unlocked.
		try {
			const raw = await fs.readFile(src, 'utf8');
			if (/^\s*<!--\s*locked:\s*true\s*-->\s*$/im.test(raw)) {
				throw new Error(`Note is locked: ${id}`);
			}
		} catch (err) {
			// Re-throw the lock error; ignore a missing file (nothing to delete).
			if (err instanceof Error && err.message.startsWith('Note is locked')) throw err;
		}
		const dest = await this.uniquePath(path.join(this.root, TRASH_DIR, id));
		try {
			await fs.mkdir(path.dirname(dest), { recursive: true });
			await fs.rename(src, dest);
		} catch {
			// Cross-device or vanished file: fall back to a hard delete.
			await fs.rm(src, { force: true });
		}
		this.index.remove(id);
		this.scheduleChange();
	}

	/**
	 * Soft-delete a folder: every file in it moves into `.fr5a_trash` at its
	 * mirrored path (notes show up in the trash, restorable one by one), then
	 * the emptied tree goes. Refused for a nested git repo or locked notes.
	 */
	async deleteFolder(dir: string): Promise<void> {
		const from = this.safeSubdir(dir);
		const err = folderDeleteError(from);
		if (err) throw new Error(err);
		const src = path.join(this.root, from);
		if (await this.holdsRepo(src)) {
			throw new Error(`“${from}” has its own git repo — move it outside fr5a.`);
		}
		const files: string[] = [];
		await this.collectFiles(src, files);
		for (const f of files) {
			if (!this.isNote(f)) continue;
			const raw = await fs.readFile(f, 'utf8').catch(() => '');
			if (/^\s*<!--\s*locked:\s*true\s*-->\s*$/im.test(raw)) {
				throw new Error(`“${this.toId(f)}” is locked — unlock it first.`);
			}
		}
		for (const f of files) {
			const dest = await this.uniquePath(path.join(this.root, TRASH_DIR, this.toId(f)));
			await fs.mkdir(path.dirname(dest), { recursive: true });
			await fs.rename(f, dest).catch(() => fs.rm(f, { force: true }));
		}
		await fs.rm(src, { recursive: true, force: true });
		this.index.removeUnder(from);
		this.scheduleChange();
	}

	/** Every file under `dir` (any type, dot-files included). */
	private async collectFiles(dir: string, out: string[]): Promise<void> {
		let entries: import('node:fs').Dirent[];
		try {
			entries = await fs.readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) await this.collectFiles(full, out);
			else if (entry.isFile()) out.push(full);
		}
	}

	/** List the notes currently sitting in `.fr5a_trash` (ids include the prefix). */
	async listTrash(): Promise<NoteMeta[]> {
		const trashRoot = path.join(this.root, TRASH_DIR);
		const files: string[] = [];
		await this.collectAll(trashRoot, files);
		const metas = await Promise.all(
			files.map(async (absPath) => {
				try {
					const [raw, stat] = await Promise.all([fs.readFile(absPath, 'utf8'), fs.stat(absPath)]);
					return this.buildMeta(absPath, raw, stat.mtimeMs);
				} catch {
					return null;
				}
			})
		);
		return metas.filter((m): m is NoteMeta => m !== null).sort((a, b) => b.mtime - a.mtime);
	}

	/** The original workspace-relative path a trashed note came from. */
	private originalId(trashId: string): string {
		const prefix = `${TRASH_DIR}/`;
		return trashId.startsWith(prefix) ? trashId.slice(prefix.length) : path.basename(trashId);
	}

	/** Move a trashed note back to its original location (deduping on collision). */
	async restore(trashId: string): Promise<string> {
		const src = path.join(this.root, trashId);
		const targetId = this.originalId(trashId);
		const dest = await this.uniquePath(path.join(this.root, targetId));
		await fs.mkdir(path.dirname(dest), { recursive: true });
		await fs.rename(src, dest);
		const restoredId = this.toId(dest);
		await this.indexFile(dest);
		this.scheduleChange();
		return restoredId;
	}

	/** Permanently remove a note from the trash. */
	async permanentDelete(trashId: string): Promise<void> {
		await fs.rm(path.join(this.root, trashId), { force: true });
		this.scheduleChange();
	}

	/** Collect every note under `dir`, including dot-dirs (used for the trash). */
	private async collectAll(dir: string, out: string[]): Promise<void> {
		let entries: import('node:fs').Dirent[];
		try {
			entries = await fs.readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) await this.collectAll(full, out);
			else if (entry.isFile() && this.isNote(full)) out.push(full);
		}
	}

	/** Return `p`, or `p` with a numeric suffix if it already exists. */
	private async uniquePath(p: string): Promise<string> {
		if (!(await this.exists(p))) return p;
		const dir = path.dirname(p);
		const ext = path.extname(p);
		const base = path.basename(p, ext);
		let n = 1;
		let candidate = path.join(dir, `${base} ${++n}${ext}`);
		while (await this.exists(candidate)) {
			candidate = path.join(dir, `${base} ${++n}${ext}`);
		}
		return candidate;
	}

	private async exists(p: string): Promise<boolean> {
		try {
			await fs.access(p);
			return true;
		} catch {
			return false;
		}
	}

	async stop(): Promise<void> {
		if (this.changeTimer) clearTimeout(this.changeTimer);
		await this.watcher?.close();
		this.watcher = null;
	}
}
