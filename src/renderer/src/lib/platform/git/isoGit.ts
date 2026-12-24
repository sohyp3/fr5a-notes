import './bufferShim';
import git, { Errors, type HttpClient, type PromiseFsClient } from 'isomorphic-git';
import {
	MARKERS,
	isTrackedNote,
	isTrackedChange,
	type ChangeStatus,
	type ConflictFile,
	type GitChange,
	type ResolveChoice,
	type SyncErrorCode,
	type SyncResult
} from '../../../../../shared/types';
import type { SyncOptions } from '../../../../../shared/multiSync';
import {
	AGENT_DIR,
	modeOf,
	notSent,
	PRIVATE_DIR,
	type SyncPolicy
} from '../../../../../shared/syncPolicy';
import { mergeDriver } from './mergeDriver';

/**
 * Git sync on top of isomorphic-git, for hosts without a git binary (Android).
 * Same contract as the desktop `main/gitSync.ts`: never rewrite history (one
 * exception, `startAgain`: the branch leaves its history, which stays here) — a
 * pull is always commit-local-edits-then-merge, push is never forced, and a
 * conflicted merge is left pending for `resolve` / `abort`.
 *
 * `fs` and `http` are injected so the same code runs on Capacitor (device) and
 * on Node (tests, against a real bare repo).
 */

export class GitSyncError extends Error {
	constructor(
		readonly code: SyncErrorCode,
		message: string
	) {
		super(message);
		this.name = 'GitSyncError';
	}
}

export interface IsoGitDeps {
	fs: PromiseFsClient;
	http: HttpClient;
	/** Working-copy root as the fs client sees it. */
	dir: string;
	/** GitHub personal access token (HTTPS basic auth), if one is stored. */
	getToken(): Promise<string | null>;
	/** A pull wrote notes from the remote (whatever comes of the push after it). */
	onReceive?(): void;
	/** Run a step that rewrites notes while no save does: each waits for the other. */
	alone?<T>(step: () => Promise<T>): Promise<T>;
	/** Which files git may send (read again for every step); null = all of them. */
	policy?(): Promise<SyncPolicy | null>;
}

const REMOTE = 'origin';
const DEFAULT_BRANCH = 'main';
/** Pending-merge bookkeeping (isomorphic-git has no MERGE_HEAD of its own). */
const MERGE_STATE = 'fr5a-merge.json';
const FALLBACK_AUTHOR = { name: 'fr5a', email: 'fr5a@localhost' };
/** How far back to look for the commit that last changed a file new to this device. */
const TIME_WALK_LIMIT = 200;
/** Git's empty tree: the merge base of unrelated histories. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** Git config: the remote (its URL) this history was found to hold nothing but git's own files for. */
const FRESH = 'fr5a.fresh';
/** The history from before a fresh start: this device's own, never pushed. */
const BEFORE = 'refs/fr5a/before-private';
const NOT_READY = 'The server is still making this account private. Sync again in a moment.';

/** Repo-relative path → its mtime before a merge; null when it wasn't on disk. */
type FileTimes = Record<string, number | null>;

interface MergeState {
	branch: string;
	ours: string;
	theirs: string;
	/** Conflicted paths not yet resolved. */
	paths: string[];
	/** File times from before the merge, put back as it's resolved or aborted. */
	times?: FileTimes;
	/** Its notes are still being written: found at the next sync, the merge starts over. */
	half?: boolean;
}

/** `fs.promises.utimes` when the fs client has one (Node; a native plugin on Android). */
type Utimes = (path: string, atime: Date, mtime: Date) => Promise<void>;

/** Map an isomorphic-git / transport failure onto the desktop error codes. */
export function classify(err: unknown): GitSyncError {
	if (err instanceof GitSyncError) return err;
	const e = err as { code?: string; data?: { statusCode?: number }; message?: string };
	const message = e?.message ?? String(err);
	if (e?.code === Errors.HttpError.code) {
		const status = e.data?.statusCode ?? 0;
		if (status === 401 || status === 403) return new GitSyncError('auth', message);
		if (status === 404) return new GitSyncError('no-remote', message);
		return new GitSyncError('network', message);
	}
	if (e?.code === Errors.UserCanceledError.code) return new GitSyncError('auth', message);
	if (e?.code === Errors.SmartHttpError.code) return new GitSyncError('network', message);
	if (/fetch|network|timed? ?out|ENOTFOUND|ECONNREFUSED|unable to resolve host/i.test(message))
		return new GitSyncError('network', message);
	return new GitSyncError('git', message);
}

export function createIsoGitSync({
	fs,
	http,
	dir,
	getToken,
	onReceive,
	alone = (step) => step(),
	policy
}: IsoGitDeps) {
	const gitdir = `${dir}/.git`;
	const cache = {};
	const base = { fs, dir, gitdir, cache };

	async function onAuth() {
		const token = await getToken();
		if (!token) return { cancel: true };
		// GitHub accepts a PAT as the basic-auth username.
		return { username: token, password: 'x-oauth-basic' };
	}
	const onAuthFailure = () => ({ cancel: true as const });
	const net = { http, onAuth, onAuthFailure };

	async function exists(p: string): Promise<boolean> {
		try {
			await fs.promises.stat(p);
			return true;
		} catch {
			return false;
		}
	}

	async function isRepo(): Promise<boolean> {
		return exists(gitdir);
	}

	async function ensureRepo(): Promise<void> {
		if (!(await isRepo()))
			throw new GitSyncError('not-a-repo', 'The notes folder is not a git repository.');
	}

	async function author() {
		const name = await git.getConfig({ ...base, path: 'user.name' });
		const email = await git.getConfig({ ...base, path: 'user.email' });
		return { name: name || FALLBACK_AUTHOR.name, email: email || FALLBACK_AUTHOR.email };
	}

	async function currentBranch(): Promise<string> {
		const b = await git.currentBranch({ ...base, fullname: false });
		if (!b) throw new GitSyncError('git', 'HEAD is detached; check out a branch to sync.');
		return b;
	}

	async function resolveRef(ref: string): Promise<string | null> {
		try {
			return await git.resolveRef({ ...base, ref });
		} catch {
			return null;
		}
	}

	async function ensureRemote(): Promise<void> {
		const remotes = await git.listRemotes({ ...base });
		if (!remotes.some((r) => r.remote === REMOTE))
			throw new GitSyncError('no-remote', 'No git remote is configured.');
	}

	// --- merge bookkeeping --------------------------------------------------

	async function readState(): Promise<MergeState | null> {
		try {
			const raw = await fs.promises.readFile(`${gitdir}/${MERGE_STATE}`, 'utf8');
			return JSON.parse(raw as string) as MergeState;
		} catch {
			return null;
		}
	}

	async function writeState(state: MergeState | null): Promise<void> {
		const p = `${gitdir}/${MERGE_STATE}`;
		if (state) await fs.promises.writeFile(p, JSON.stringify(state), 'utf8');
		else await fs.promises.unlink(p).catch(() => {});
	}

	async function blobAt(oid: string, filepath: string): Promise<string | null> {
		try {
			const { blob } = await git.readBlob({ ...base, oid, filepath });
			return new TextDecoder().decode(blob);
		} catch {
			return null;
		}
	}

	// --- file times ---------------------------------------------------------
	// A merge rewrites every file the remote changed, and the fresh mtime would
	// sort the note to the top of the list as if it had just been edited here.
	// So a pull keeps each file's time from before it; a file new to this device
	// gets the time of the last commit that changed it. Skipped when the fs
	// client can't set times.

	const utimes = (fs.promises as { utimes?: Utimes }).utimes?.bind(fs.promises);

	/** Files that differ between two commits (every file of `b` when `a` is null). */
	async function changedFiles(a: string | null, b: string): Promise<string[]> {
		const out: string[] = [];
		await git.walk({
			...base,
			trees: a ? [git.TREE({ ref: a }), git.TREE({ ref: b })] : [git.TREE({ ref: b })],
			map: async (filepath, entries) => {
				const [x, y] = a ? entries : [null, entries[0]];
				const [tx, ty] = [await x?.type(), await y?.type()];
				// Same blob, or a subtree with nothing changed inside: don't descend.
				if (tx === ty && (await x?.oid()) === (await y?.oid())) return null;
				if (tx === 'blob' || ty === 'blob') out.push(filepath);
			}
		});
		return out;
	}

	async function mtimeOf(filepath: string): Promise<number | null> {
		try {
			const st = await fs.promises.stat(`${dir}/${filepath}`);
			return st.isFile() ? st.mtimeMs : null;
		} catch {
			return null;
		}
	}

	async function timesOf(paths: string[]): Promise<FileTimes> {
		if (!utimes) return {};
		const times = await Promise.all(paths.map(mtimeOf));
		return Object.fromEntries(paths.map((p, i) => [p, times[i]]));
	}

	/**
	 * When each path was last changed in `ref`'s first-parent history (author
	 * time). Paths older than the walk reaches get the oldest commit's time.
	 */
	async function commitTimes(paths: string[], ref: string): Promise<Map<string, number>> {
		const want = new Set(paths);
		const out = new Map<string, number>();
		let oid: string | null = ref;
		let at = 0;
		for (let i = 0; oid && want.size && i < TIME_WALK_LIMIT; i++) {
			const { commit } = await git.readCommit({ ...base, oid });
			const parent: string | null = commit.parent[0] ?? null;
			at = commit.author.timestamp * 1000;
			for (const p of await changedFiles(parent, oid)) if (want.delete(p)) out.set(p, at);
			oid = parent;
		}
		if (at) for (const p of want) out.set(p, at);
		return out;
	}

	async function setMtime(filepath: string, ms: number): Promise<void> {
		const t = new Date(ms);
		await utimes?.(`${dir}/${filepath}`, t, t).catch(() => {});
	}

	/**
	 * Put back the times from before a merge (`only`: just these paths); files
	 * the merge created get their last commit's time from `ref`.
	 */
	async function restoreTimes(times: FileTimes, ref: string, only?: string[]): Promise<void> {
		if (!utimes) return;
		const fresh: string[] = [];
		for (const p of only ?? Object.keys(times)) {
			if (!(p in times)) continue;
			const now = await mtimeOf(p);
			const before = times[p];
			if (now === null) continue;
			if (before === null) fresh.push(p);
			else if (now !== before) await setMtime(p, before);
		}
		if (fresh.length) for (const [p, at] of await commitTimes(fresh, ref)) await setMtime(p, at);
	}

	// --- deletions ----------------------------------------------------------
	// A note deleted on the remote has to go here too: left on disk, the next
	// commit would add it back and push it back to the remote.

	/** Delete files the merge took away, then the folders that leaves empty. */
	async function removeFiles(paths: string[]): Promise<void> {
		const folders = new Set<string>();
		for (const filepath of paths) {
			await fs.promises.unlink(`${dir}/${filepath}`).catch(() => {});
			// The Capacitor fs reports a failed delete as a missing file: check.
			if ((await mtimeOf(filepath)) !== null)
				throw new GitSyncError('git', `Couldn't delete ${filepath}, which the remote deleted.`);
			for (let i = filepath.lastIndexOf('/'); i > 0; i = filepath.lastIndexOf('/', i - 1))
				folders.add(filepath.slice(0, i));
		}
		// Deepest first, so a folder emptied by removing its subfolders goes too.
		for (const folder of [...folders].sort((a, b) => b.length - a.length)) {
			const p = `${dir}/${folder}`;
			const left = (await fs.promises.readdir(p).catch(() => null)) as string[] | null;
			if (left?.length === 0) await fs.promises.rmdir(p).catch(() => {});
		}
	}

	/** Files of `a` that `b` doesn't have. */
	async function removedFiles(a: string, b: string): Promise<string[]> {
		const out: string[] = [];
		await git.walk({
			...base,
			trees: [git.TREE({ ref: a }), git.TREE({ ref: b })],
			map: async (filepath, [x, y]) => {
				if ((await x?.oid()) === (await y?.oid())) return null;
				if ((await x?.type()) === 'blob' && !y) out.push(filepath);
			}
		});
		return out;
	}

	/**
	 * A merge stopped on conflicts leaves the index as it was, bar the
	 * conflicted files and the edits both sides made: what only the remote
	 * changed is written to disk but not staged, and what it deleted stays on
	 * disk and staged. The merge commit is made from the index, so resolving
	 * would undo the remote's edits and bring back what it deleted. Take the
	 * remote's side of every path only it changed, on disk and in the index.
	 */
	async function takeTheirs(ours: string, theirs: string, conflicted: Set<string>): Promise<void> {
		const [mergeBase] = await git.findMergeBase({ ...base, oids: [ours, theirs] });
		const take: [string, string | null][] = [];
		await git.walk({
			...base,
			trees: [
				git.TREE({ ref: ours }),
				git.TREE({ ref: mergeBase ?? EMPTY_TREE }),
				git.TREE({ ref: theirs })
			],
			map: async (filepath, [o, b, t]) => {
				// Nothing the remote changed in here.
				if ((await b?.oid()) === (await t?.oid())) return null;
				const types = [await o?.type(), await b?.type(), await t?.type()];
				if (conflicted.has(filepath) || types.some((x) => x && x !== 'blob')) return;
				const [oo, bo, to] = [await o?.oid(), await b?.oid(), await t?.oid()];
				if (oo === bo) take.push([filepath, to ?? null]);
			}
		});
		const deleted: string[] = [];
		for (const [filepath, oid] of take) {
			if (oid === null) {
				deleted.push(filepath);
				await git.remove({ ...base, filepath });
			} else {
				const abs = `${dir}/${filepath}`;
				const { blob } = await git.readBlob({ ...base, oid });
				await mkdirp(abs.slice(0, abs.lastIndexOf('/')));
				await fs.promises.writeFile(abs, blob);
				await git.add({ ...base, filepath });
			}
		}
		await removeFiles(deleted);
	}

	async function conflictsOf(state: MergeState): Promise<ConflictFile[]> {
		return Promise.all(
			state.paths.map(async (p) => ({
				path: p,
				mine: await blobAt(state.ours, p),
				theirs: await blobAt(state.theirs, p)
			}))
		);
	}

	/** Conflicted files of the pending merge (empty when none). */
	async function conflicts(): Promise<ConflictFile[]> {
		const state = await readState();
		return state ? conflictsOf(state) : [];
	}

	/**
	 * While a conflict waits, the notes read as they did on this device, without git's markers:
	 * whoever goes on writing just does. `resolve` and `abort` keep what was written by then.
	 */
	async function keepOurs({ ours, theirs, paths }: MergeState): Promise<void> {
		for (const p of paths) {
			const disk = await readText(p);
			const mine = await blobAt(ours, p);
			if (mine === null) {
				if (disk === (await blobAt(theirs, p))) await removeFiles([p]);
			} else if (disk !== null && disk !== mine && MARKERS.test(disk)) await writeBlob(ours, p);
		}
	}

	/** Put `filepath` on disk as commit `oid` has it. */
	async function writeBlob(oid: string, filepath: string): Promise<void> {
		const abs = `${dir}/${filepath}`;
		const { blob } = await git.readBlob({ ...base, oid, filepath });
		await mkdirp(abs.slice(0, abs.lastIndexOf('/')));
		await fs.promises.writeFile(abs, blob);
	}

	// --- working tree -------------------------------------------------------

	async function policyNow(): Promise<SyncPolicy | null> {
		try {
			return (await policy?.()) ?? null;
		} catch (err) {
			throw new GitSyncError('git', (err as Error).message);
		}
	}

	/** What git may send; null = everything: no policy, and nothing in `PRIVATE_DIR`. */
	async function sendable(): Promise<((path: string) => boolean) | null> {
		const rules = await policyNow();
		if (!rules) {
			// A folder that can't be read counts as one with files.
			const none = await (fs.promises.readdir(`${dir}/${PRIVATE_DIR}`) as Promise<string[]>).then(
				(names) => names.length === 0,
				(err) => (err as { code?: string }).code === 'ENOENT'
			);
			if (none) return null;
		}
		return (p) => modeOf(rules, p) === 'ai';
	}

	/** Tree `oid` without the files git may not send; null when nothing is left. */
	async function allowedTree(
		ai: (path: string) => boolean,
		oid: string,
		at = ''
	): Promise<string | null> {
		const { tree } = await git.readTree({ ...base, oid });
		const left: typeof tree = [];
		for (const entry of tree) {
			const p = at + entry.path;
			if (entry.type === 'tree') {
				const sub = await allowedTree(ai, entry.oid, `${p}/`);
				if (sub) left.push(sub === entry.oid ? entry : { ...entry, oid: sub });
			} else if (ai(p)) left.push(entry);
		}
		if (!left.length) return null;
		const same = left.length === tree.length && left.every((e, i) => e === tree[i]);
		return same ? oid : git.writeTree({ ...base, tree: left });
	}

	/**
	 * `theirs` without the files git may not send: what there is to merge. Merging them would
	 * stop on a conflict (changed there, gone from git here) or write over the ones on disk.
	 */
	async function withoutPrivate(theirs: string): Promise<string> {
		const ai = await sendable();
		if (!ai) return theirs;
		const { tree } = (await git.readCommit({ ...base, oid: theirs })).commit;
		const allowed = await allowedTree(ai, tree);
		if (allowed === tree) return theirs;
		return git.commit({
			...base,
			message: `sync: ${new Date().toISOString()}`,
			author: await author(),
			tree: allowed ?? EMPTY_TREE,
			parent: [theirs],
			noUpdateBranch: true
		});
	}

	/** The last look before a push: no commit it sends may hold a file that isn't for git. */
	async function checkSent(head: string, remoteHead: string | null): Promise<void> {
		const ai = await sendable();
		if (!ai) return;
		const check = (paths: string[]) => {
			const bad = paths.find((p) => !ai(p));
			if (bad !== undefined) throw new GitSyncError('git', notSent(bad));
		};
		check(await git.listFiles({ ...base, ref: head }));
		const { parent } = (await git.readCommit({ ...base, oid: head })).commit;
		// Nearly always the one folded commit on top of the remote.
		if (parent.every((p) => p === remoteHead)) return;
		const known = new Set(
			remoteHead ? (await git.log({ ...base, ref: remoteHead })).map((c) => c.oid) : []
		);
		for (const { oid } of await git.log({ ...base, ref: head })) {
			if (known.has(oid)) continue;
			check(await git.listFiles({ ...base, ref: oid }));
		}
	}

	// --- a history that starts again -----------------------------------------

	/** No file `commit` or its history (as far back as it is here) holds is a note. */
	async function onlySettings(commit: string, rules: SyncPolicy): Promise<boolean> {
		const seen = new Set<string>();
		const clean = async (oid: string, at: string): Promise<boolean> => {
			if (seen.has(at + oid)) return true;
			seen.add(at + oid);
			for (const e of (await git.readTree({ ...base, oid })).tree) {
				const p = at + e.path;
				if (!(e.type === 'tree' ? await clean(e.oid, `${p}/`) : modeOf(rules, p) === 'ai'))
					return false;
			}
			return true;
		};
		const queue = [commit];
		const visited = new Set(queue);
		for (let oid = queue.pop(); oid; oid = queue.pop()) {
			const read = await git.readCommit({ ...base, oid }).catch((err) => {
				// A shallow history ends in commits whose parents aren't here.
				if (oid === commit || err.code !== Errors.NotFoundError.code) throw err;
				return null;
			});
			if (!read) continue;
			if (!(await clean(read.commit.tree, ''))) return false;
			for (const p of read.commit.parent)
				if (!visited.has(p)) {
					visited.add(p);
					queue.push(p);
				}
		}
		return true;
	}

	/** With `all`, this branch may not go on from a history that holds notes. */
	async function mustStartAgain(branch: string): Promise<boolean> {
		const rules = await policyNow();
		const head = rules?.all ? await resolveRef('HEAD') : null;
		if (!rules || !head) return false;
		const url = await remoteUrl();
		if ((await git.getConfig({ ...base, path: FRESH })) === url) return false;
		if (!(await onlySettings(head, rules))) return true;
		// Remembered once the remote is known to be clean too: a merge would bring its history here.
		const theirs = await resolveRef(`refs/remotes/${REMOTE}/${branch}`);
		if (theirs && (await onlySettings(theirs, rules)))
			await git.setConfig({ ...base, path: FRESH, value: url ?? undefined });
		return false;
	}

	/** Every file at `filepath`: itself, or all of a folder's. */
	async function filesAt(filepath: string): Promise<string[]> {
		const abs = `${dir}/${filepath}`;
		if (!(await fs.promises.lstat(abs)).isDirectory()) return [filepath];
		const out: string[] = [];
		for (const name of (await fs.promises.readdir(abs)) as string[]) {
			if (name === '.git')
				throw new GitSyncError('git', `${filepath} is a git repository, and a file on the server.`);
			out.push(...(await filesAt(`${filepath}/${name}`)));
		}
		return out;
	}

	/** Tree `oid` with `files` (path → blob) put in. */
	async function treeWith(oid: string | null, files: Map<string, string>): Promise<string> {
		const old = oid ? (await git.readTree({ ...base, oid })).tree : [];
		const entries = new Map(old.map((e) => [e.path, e]));
		const folders = new Map<string, Map<string, string>>();
		for (const [p, blob] of files) {
			const i = p.indexOf('/');
			if (i < 0) {
				const was = entries.get(p);
				const mode = was?.type === 'blob' ? was.mode : '100644';
				entries.set(p, { mode, path: p, oid: blob, type: 'blob' });
			} else {
				const name = p.slice(0, i);
				folders.set(name, (folders.get(name) ?? new Map()).set(p.slice(i + 1), blob));
			}
		}
		for (const [name, inside] of folders) {
			const was = entries.get(name);
			const sub = await treeWith(was?.type === 'tree' ? was.oid : null, inside);
			entries.set(name, { mode: '040000', path: name, oid: sub, type: 'tree' });
		}
		return git.writeTree({ ...base, tree: [...entries.values()] });
	}

	/** What on disk writing `files` replaces: also a file where one of them needs a folder. */
	async function replacedBy(files: string[]): Promise<string[]> {
		const all = new Set(files);
		const above = files.flatMap((f) => f.split('/').map((_, i, parts) => parts.slice(0, i + 1)));
		const out: string[] = [];
		for (const p of new Set(above.map((parts) => parts.join('/')))) {
			const st = await fs.promises.lstat(`${dir}/${p}`).catch((err: { code?: string }) => {
				if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
				throw err;
			});
			if (st && (!st.isDirectory() || all.has(p))) out.push(p);
		}
		return out;
	}

	/** Keep `head` under `BEFORE`, with a commit on top when `replaced` holds what it doesn't have. */
	async function keepHistory(head: string, replaced: string[]): Promise<void> {
		const treeOf = async (oid: string) => (await git.readCommit({ ...base, oid })).commit.tree;
		const blobs = new Map<string, string>();
		for (const p of (await Promise.all(replaced.map(filesAt))).flat()) {
			const blob = (await fs.promises.readFile(`${dir}/${p}`)) as Uint8Array;
			blobs.set(p, await git.writeBlob({ ...base, blob }));
		}
		const was = await treeOf(head);
		const tree = blobs.size ? await treeWith(was, blobs) : was;
		let kept = head;
		if (tree !== was)
			kept = await git.commit({
				...base,
				message: `sync: ${new Date().toISOString()}`,
				author: await author(),
				tree,
				parent: [head],
				noUpdateBranch: true
			});
		for (let i = 1; ; i++) {
			const ref = i === 1 ? BEFORE : `${BEFORE}-${i}`;
			const there = await resolveRef(ref);
			if (there === null) {
				await git.writeRef({ ...base, ref, value: kept });
				return;
			}
			// Kept already, by a start that stopped halfway.
			if ((await treeOf(there)) === tree && (await contains(there, head))) return;
		}
	}

	/**
	 * Agent settings on disk that aren't in `files`, the remote's: teammates it erased. Left there,
	 * the next commit would send them back.
	 */
	async function goneSettings(rules: SyncPolicy, files: string[]): Promise<string[]> {
		const theirs = new Set(files);
		const gone: string[] = [];
		const look = async (at: string): Promise<void> => {
			const st = await fs.promises.lstat(`${dir}/${at}`).catch(() => null);
			if (!st) return;
			if (!st.isDirectory()) {
				if (!theirs.has(at) && modeOf(rules, at) === 'ai') gone.push(at);
				return;
			}
			const names = (await fs.promises.readdir(`${dir}/${at}`)) as string[];
			// A git repo of its own: no commit takes it.
			if (!names.includes('.git')) for (const name of names) await look(`${at}/${name}`);
		};
		await look(AGENT_DIR);
		await look(`.fr5a_trash/${AGENT_DIR}`);
		return gone;
	}

	/**
	 * Leave this branch's history and go on from the remote's. The notes on disk aren't touched,
	 * git just no longer tracks them. The agent's settings become the remote's; what was here is
	 * in the kept history.
	 *
	 * The branch moves last: until then `HEAD` still holds notes (or shares nothing with the
	 * remote), so after a stop anywhere before it the next pull does all of this again, and each
	 * part may run twice. After it that pull only has the config left to set.
	 */
	async function startAgain(branch: string): Promise<void> {
		const fetched = await fetchBranch(branch);
		const rules = await policyNow();
		const head = await resolveRef('HEAD');
		const theirs = fetched ? await resolveRef(`refs/remotes/${REMOTE}/${branch}`) : null;
		if (!rules || !head || !theirs || !(await onlySettings(theirs, rules)))
			throw new GitSyncError('git', NOT_READY);
		// Every one of them is `ai`: `onlySettings` looked. (Never `checkout`: it deletes notes.)
		const files = (await changedFiles(null, theirs)).map(safePath);
		await alone(async () => {
			const gone = await goneSettings(rules, files);
			const replaced = [...(await replacedBy(files)), ...gone];
			await keepHistory(head, replaced);
			for (const p of replaced) await rmrf(`${dir}/${p}`);
			for (const p of gone) {
				// Its folder too, once that is empty.
				let at = p.slice(0, p.lastIndexOf('/'));
				while (at.includes(`${AGENT_DIR}/`)) {
					if (((await fs.promises.readdir(`${dir}/${at}`)) as string[]).length) break;
					await fs.promises.rmdir(`${dir}/${at}`);
					at = at.slice(0, at.lastIndexOf('/'));
				}
			}
			for (const p of files) await writeBlob(theirs, p);
			const wanted = new Set(files);
			for (const filepath of await git.listFiles({ ...base }))
				if (!wanted.has(filepath)) await git.remove({ ...base, filepath });
			for (const filepath of files) await git.resetIndex({ ...base, filepath, ref: theirs });
			await git.writeRef({ ...base, ref: `refs/heads/${branch}`, value: theirs, force: true });
		});
		await git.setConfig({ ...base, path: FRESH, value: (await remoteUrl()) ?? undefined });
		onReceive?.();
	}

	/** Stage everything (adds, edits, deletions) and commit; no-op on a clean tree. */
	async function commitAll(): Promise<void> {
		const rules = await policyNow();
		const ai = (p: string) => modeOf(rules, p) === 'ai';
		const rows = await git.statusMatrix({ ...base });
		// What git may not send leaves the index and stays on disk.
		const changed = rows.filter(([p, h, w, s]) =>
			ai(p) ? !(h === 1 && w === 1 && s === 1) : h === 1 || s !== 0
		);
		if (changed.length === 0) return;
		for (const [filepath, , w] of changed) {
			if (w === 0 || !ai(filepath)) await git.remove({ ...base, filepath });
			else await git.add({ ...base, filepath });
		}
		const after = await git.statusMatrix({ ...base });
		const head = await resolveRef('HEAD');
		// Nothing staged differs from HEAD (e.g. an add then delete of an untracked file).
		if (head && after.every(([, h, , s]) => (h === 1 && s === 1) || (h === 0 && s === 0))) return;
		await git.commit({
			...base,
			message: `sync: ${new Date().toISOString()}`,
			author: await author()
		});
	}

	async function setUpstream(branch: string): Promise<void> {
		await git.setConfig({ ...base, path: `branch.${branch}.remote`, value: REMOTE });
		await git.setConfig({ ...base, path: `branch.${branch}.merge`, value: `refs/heads/${branch}` });
	}

	// --- operations ---------------------------------------------------------

	/**
	 * Sync with `url` from now on, on its `branch`. The old remote stays under another name with
	 * what this device knows of it, so its history is never folded (`squashUnpushed`). The
	 * notes themselves don't change here; the URL goes last, as the step that counts.
	 */
	async function moveTo(url: string, from: string, branch: string): Promise<void> {
		if (await inMerge())
			throw new GitSyncError('git', 'Settle the open conflict first: press Sync.');
		const remotes = (await git.listRemotes({ ...base })).map((r) => r.remote);
		let old = 'before';
		for (let i = 2; remotes.includes(old); i++) old = `before-${i}`;
		await git.addRemote({ ...base, remote: old, url: from });
		for (const b of await git.listBranches({ ...base, remote: REMOTE })) {
			const value = await resolveRef(`refs/remotes/${REMOTE}/${b}`);
			if (value && b !== 'HEAD')
				await git.writeRef({ ...base, ref: `refs/remotes/${old}/${b}`, value, force: true });
			await git.deleteRef({ ...base, ref: `refs/remotes/${REMOTE}/${b}` });
		}
		if (branch !== (await currentBranch())) {
			const value = await resolveRef('HEAD');
			const ref = `refs/heads/${branch}`;
			if (value) await git.writeRef({ ...base, ref, value, force: true });
			await git.writeRef({ ...base, ref: 'HEAD', value: ref, force: true, symbolic: true });
		}
		await git.setConfig({ ...base, path: `remote.${REMOTE}.url`, value: url });
	}

	/**
	 * First-run setup: clone `url` into the (empty) notes folder. If notes
	 * already exist locally, or the remote is empty, init in place and point
	 * `origin` at `url` instead — the next pull merges the two histories. Notes that
	 * sync elsewhere are refused, or move there (`replace`).
	 */
	async function connect(url: string, replace = false): Promise<void> {
		const current = await remoteUrl();
		if (current === url) return;
		if (current && !replace)
			throw new GitSyncError('git', `These notes already sync with ${current}.`);
		// Refuse early (and without touching disk) when the URL or token is bad.
		let info: Awaited<ReturnType<typeof git.getRemoteInfo>>;
		try {
			info = await git.getRemoteInfo({ ...net, url });
		} catch (err) {
			throw classify(err);
		}
		const remoteHead = info.HEAD?.replace(/^refs\/heads\//, '');
		if (current) {
			const local = await currentBranch();
			// `refs.heads` nests branch names by folder: { feature: { x: oid } }.
			const same = local.split('/').reduce((o, name) => o?.[name], info.refs?.heads);
			const branch = typeof same === 'string' ? local : remoteHead || DEFAULT_BRANCH;
			return moveTo(url, current, branch);
		}
		const remoteEmpty = !info.refs?.heads || Object.keys(info.refs.heads).length === 0;
		const local = (await fs.promises.readdir(dir).catch(() => [])) as string[];
		if (local.length === 0 && !remoteEmpty) {
			try {
				await git.clone({ ...base, ...net, url, singleBranch: true, ref: remoteHead });
			} catch (err) {
				await rmrf(gitdir);
				throw classify(err);
			}
			// Every file is new here: each gets the time of its last commit.
			const head = await resolveRef('HEAD');
			if (head && utimes) {
				const fresh = (await changedFiles(null, head)).map((p) => [p, null]);
				await restoreTimes(Object.fromEntries(fresh), head);
			}
			return;
		}
		await git.init({ ...base, defaultBranch: remoteHead || DEFAULT_BRANCH });
		await git.addRemote({ ...base, remote: REMOTE, url });
	}

	async function rmrf(p: string): Promise<void> {
		let st;
		try {
			st = await fs.promises.lstat(p);
		} catch {
			return;
		}
		if (st.isDirectory()) {
			for (const name of (await fs.promises.readdir(p)) as string[]) await rmrf(`${p}/${name}`);
			await fs.promises.rmdir(p);
		} else await fs.promises.unlink(p);
	}

	/** Fetch `branch`; false when the remote (a brand-new empty one) doesn't have it yet. */
	async function fetchBranch(branch: string): Promise<boolean> {
		try {
			await git.fetch({ ...base, ...net, remote: REMOTE, ref: branch, singleBranch: true });
			return true;
		} catch (err) {
			if ((err as { code?: string }).code === Errors.NotFoundError.code) return false;
			throw classify(err);
		}
	}

	/**
	 * Commit local edits, fetch, merge the upstream branch (never rebase). A `quiet` pull
	 * gives up on a conflict before anything changes, so nothing waits half-merged.
	 */
	async function pull({ quiet = false }: SyncOptions = {}): Promise<SyncResult> {
		await ensureRepo();
		const pending = await readState();
		if (pending?.half) await abort();
		else if (pending) {
			if (quiet) return { status: 'blocked', paths: pending.paths };
			await alone(() => keepOurs(pending));
			return { status: 'conflict', files: await conflictsOf(pending) };
		}
		await ensureRemote();
		const branch = await currentBranch();
		if (await mustStartAgain(branch)) await startAgain(branch);
		await commitAll();
		if (!(await fetchBranch(branch))) return { status: 'ok' };
		const theirs = await resolveRef(`refs/remotes/${REMOTE}/${branch}`);
		if (!theirs) return { status: 'ok' };
		const head = await resolveRef('HEAD');
		// Nothing new: leave the tree alone.
		if (head && (await contains(head, theirs))) return { status: 'ok' };
		// A repo the server made anew: nothing to merge with, even when only settings were here.
		if (head && (await policyNow())?.all) {
			const common = await git.findMergeBase({ ...base, oids: [head, theirs] });
			if (!common.length) {
				await startAgain(branch);
				await commitAll();
				return { status: 'ok' };
			}
		}
		return alone(() => mergeIn(branch, theirs, quiet));
	}

	/**
	 * Merge the fetched `theirs`, and write the notes it changes. The branch moves last: cut off
	 * before that (a phone stops an app in the background), the notes written so far are this
	 * device's own edits at the next sync, which merges again.
	 */
	async function mergeIn(branch: string, fetched: string, quiet: boolean): Promise<SyncResult> {
		// What was saved during the fetch goes in too.
		await commitAll();
		const theirs = await withoutPrivate(fetched);
		const ours = await resolveRef('HEAD');
		const times = await timesOf(await changedFiles(ours, theirs));
		const merge = async (abortOnConflict: boolean) =>
			git.merge({
				...base,
				ours: branch,
				theirs,
				abortOnConflict,
				noUpdateBranch: true,
				allowUnrelatedHistories: true,
				mergeDriver,
				author: await author(),
				message: `Merge ${REMOTE}/${branch} into ${branch}`
			});
		let merged = theirs; // nothing written here yet: the remote's branch as it is
		if (ours) {
			try {
				merged = (await merge(true)).oid ?? ours;
			} catch (err) {
				const paths = conflictedPaths(err);
				if (!paths) throw classify(err);
				if (quiet) return { status: 'blocked', paths };
				const state: MergeState = { branch, ours, theirs, paths, times };
				await writeState({ ...state, half: true });
				// This one writes every note again, the conflicted ones with markers.
				const all = { ...(await timesOf(await git.listFiles({ ...base }))), ...times };
				await merge(false).catch((e) => {
					if (!conflictedPaths(e)) throw classify(e);
				});
				await takeTheirs(ours, theirs, new Set(paths));
				await keepOurs(state);
				await restoreTimes(all, theirs);
				await writeState(state);
				return { status: 'conflict', files: await conflictsOf(state) };
			}
		}
		// Local edits were committed above, so the files the merge changed match the old HEAD
		// and a forced checkout only moves them to the result. Only those files, and not one
		// written since by something that doesn't wait (`alone`): it keeps the device's text.
		const changed: string[] = [];
		for (const p of await changedFiles(ours, merged))
			if (!ours || !(await editedSince(ours, p))) changed.push(p);
		if (changed.length)
			await git.checkout({
				...base,
				ref: merged,
				noUpdateHead: true,
				force: true,
				filepaths: ours ? changed : undefined
			});
		// Checkout deletes what the remote deleted but leaves its folders (and
		// a delete the fs failed silently): finish the job.
		const rewritten = new Set(changed);
		if (ours) await removeFiles((await removedFiles(ours, merged)).filter((p) => rewritten.has(p)));
		await git.writeRef({ ...base, ref: `refs/heads/${branch}`, value: merged, force: true });
		if (!ours) await setUpstream(branch);
		await restoreTimes(times, theirs, changed);
		if (changed.length) onReceive?.();
		return { status: 'ok' };
	}

	/** The files a merge stopped on; null when it failed for another reason. */
	function conflictedPaths(err: unknown): string[] | null {
		return (err as { code?: string }).code === Errors.MergeConflictError.code
			? (err as InstanceType<typeof Errors.MergeConflictError>).data.filepaths
			: null;
	}

	/** `oid` is `other` or has it in its history. */
	async function contains(oid: string, other: string): Promise<boolean> {
		return oid === other || (await git.isDescendent({ ...base, oid, ancestor: other, depth: -1 }));
	}

	/** The file on disk isn't what commit `ref` has (a file gone from disk doesn't count). */
	async function editedSince(ref: string, filepath: string): Promise<boolean> {
		const disk = await fs.promises.readFile(`${dir}/${filepath}`).catch(() => null);
		if (disk === null) return false;
		const object = typeof disk === 'string' ? new TextEncoder().encode(disk) : disk;
		const { oid } = await git.hashBlob({ object });
		const had = await git.readBlob({ ...base, oid: ref, filepath }).catch(() => null);
		return had?.oid !== oid;
	}

	/**
	 * Fold the unpushed commits (all the app's own here: sync commits, merges)
	 * into one on top of the remote branch, so a push sends the notes as they
	 * are now and an earlier state, like a note before it was encrypted, never
	 * leaves the device. What another remote has (the one these notes synced with
	 * before) stays as it is, under the new commit.
	 */
	async function squashUnpushed(branch: string, remoteHead: string | null): Promise<void> {
		const head = await resolveRef('HEAD');
		if (!remoteHead || !head || head === remoteHead) return;
		const parents = [remoteHead];
		for (const ref of await otherRemoteRefs()) {
			const theirs = await resolveRef(ref);
			const [known] = theirs ? await git.findMergeBase({ ...base, oids: [head, theirs] }) : [];
			if (known && !(await contains(remoteHead, known))) parents.push(known);
		}
		const { tree, parent } = (await git.readCommit({ ...base, oid: head })).commit;
		if (parent.length === parents.length && parent.every((p) => parents.includes(p))) return; // already one
		if (!(await contains(head, remoteHead))) return;
		const there = (await git.readCommit({ ...base, oid: remoteHead })).commit.tree;
		// Nothing differs from the remote: nothing to send.
		if (parents.length === 1 && tree === there) {
			await git.writeRef({ ...base, ref: `refs/heads/${branch}`, value: remoteHead, force: true });
			return;
		}
		await git.commit({
			...base,
			message: `sync: ${new Date().toISOString()}`,
			author: await author(),
			tree,
			parent: parents
		});
	}

	/** What this device knows of the remotes it synced with before. */
	async function otherRemoteRefs(): Promise<string[]> {
		const refs: string[] = [];
		for (const { remote } of await git.listRemotes({ ...base }))
			if (remote !== REMOTE)
				for (const b of await git.listBranches({ ...base, remote }))
					refs.push(`refs/remotes/${remote}/${b}`);
		return refs;
	}

	/** Pull (merge), fold the unpushed commits, then push. Stops at a conflict; never forces. */
	async function push(opts: SyncOptions = {}): Promise<SyncResult> {
		const pulled = await pull(opts);
		if (pulled.status !== 'ok') return pulled;
		const branch = await currentBranch();
		const remoteHead = await resolveRef(`refs/remotes/${REMOTE}/${branch}`);
		await squashUnpushed(branch, remoteHead);
		const head = await resolveRef('HEAD');
		if (head === null || head === remoteHead) return { status: 'ok', sent: false };
		await checkSent(head, remoteHead);
		let res;
		try {
			res = await git.push({
				...base,
				...net,
				remote: REMOTE,
				ref: branch,
				remoteRef: branch,
				force: false
			});
		} catch (err) {
			throw classify(err);
		}
		if (!res.ok) throw new GitSyncError('git', res.error || 'Push was rejected.');
		await setUpstream(branch);
		// This remote has their history now, so there's nothing left to keep from folding.
		for (const ref of await otherRemoteRefs()) await git.deleteRef({ ...base, ref });
		return { status: 'ok', sent: true };
	}

	function safePath(p: string): string {
		const parts = p.split('/');
		if (!p || p.startsWith('/') || parts.some((s) => s === '..' || s === '' || s === '.git'))
			throw new GitSyncError('git', `${p} is outside the notes folder.`);
		return p;
	}

	async function mkdirp(p: string): Promise<void> {
		if (p === dir || (await exists(p))) return;
		await mkdirp(p.slice(0, p.lastIndexOf('/')));
		await fs.promises.mkdir(p).catch(() => {});
	}

	/** Write the chosen side (or manual content) per file; conclude the merge when none remain. */
	async function resolve(choices: ResolveChoice[]): Promise<SyncResult> {
		await ensureRepo();
		const state = await readState();
		if (!state) throw new GitSyncError('git', 'No merge is in progress.');
		return alone(() => settle(state, choices));
	}

	async function settle(state: MergeState, choices: ResolveChoice[]): Promise<SyncResult> {
		const pending = new Set(state.paths);
		for (const choice of choices) {
			if (!pending.has(choice.path))
				throw new GitSyncError('git', `${choice.path} is not a conflicted file.`);
			const filepath = safePath(choice.path);
			const abs = `${dir}/${filepath}`;
			// 'mine' is the file as it is: this device's, with what was written since (`keepOurs`).
			if ('content' in choice || choice.pick === 'theirs') {
				if ('content' in choice) {
					await mkdirp(abs.slice(0, abs.lastIndexOf('/')));
					await fs.promises.writeFile(abs, choice.content, 'utf8');
				} else if ((await blobAt(state.theirs, filepath)) === null) await removeFiles([filepath]);
				else await writeBlob(state.theirs, filepath);
				await restoreTimes(state.times ?? {}, state.theirs, [filepath]);
			}
			if ((await mtimeOf(filepath)) === null) await git.remove({ ...base, filepath });
			else await git.add({ ...base, filepath });
			pending.delete(filepath);
		}
		if (pending.size > 0) {
			const next = { ...state, paths: [...pending] };
			await writeState(next);
			return { status: 'conflict', files: await conflictsOf(next) };
		}
		await git.commit({
			...base,
			message: `Merge ${REMOTE}/${state.branch} into ${state.branch}`,
			parent: [state.ours, state.theirs],
			author: await author()
		});
		await writeState(null);
		return { status: 'ok' };
	}

	/** Abandon the pending merge: restore the pre-merge (committed local) tree. */
	async function abort(): Promise<void> {
		await ensureRepo();
		const state = await readState();
		if (!state) throw new GitSyncError('git', 'No merge is in progress.');
		return alone(() => undo(state));
	}

	async function undo(state: MergeState): Promise<void> {
		// What was written since the merge began stays: it isn't the merge's.
		const since = new Map<string, Uint8Array | null>();
		const readBytes = (p: string) =>
			fs.promises.readFile(`${dir}/${p}`).catch(() => null) as Promise<Uint8Array | null>;
		for (const [p, , disk, staged] of await git.statusMatrix({ ...base }))
			if (staged !== 0 && disk !== 1 && disk !== staged) since.set(p, await readBytes(p));
		for (const p of state.paths) {
			const disk = await readText(p);
			if (disk === (await blobAt(state.ours, p)) || (disk && MARKERS.test(disk))) since.delete(p);
			else since.set(p, await readBytes(p));
			await git.resetIndex({ ...base, filepath: p, ref: state.ours });
		}
		// Files the merge brought in (in theirs, not ours) and left untouched since.
		const ours = new Set(await git.listFiles({ ...base, ref: state.ours }));
		const added: string[] = [];
		for (const filepath of await git.listFiles({ ...base, ref: state.theirs })) {
			if (ours.has(filepath)) continue;
			const disk = await fs.promises.readFile(`${dir}/${filepath}`, 'utf8').catch(() => null);
			if (disk !== null && disk === (await blobAt(state.theirs, filepath))) added.push(filepath);
		}
		await git.checkout({ ...base, ref: state.branch, force: true });
		for (const filepath of added) {
			await git.remove({ ...base, filepath }).catch(() => {});
			await fs.promises.unlink(`${dir}/${filepath}`).catch(() => {});
		}
		// Back to the times from before the pull (files it brought in are gone).
		const times = Object.entries(state.times ?? {}).filter(([, t]) => t !== null);
		await restoreTimes(Object.fromEntries(times), state.theirs);
		for (const [p, bytes] of since) {
			const abs = `${dir}/${p}`;
			if (bytes) {
				await mkdirp(abs.slice(0, abs.lastIndexOf('/')));
				await fs.promises.writeFile(abs, bytes);
			} else await fs.promises.unlink(abs).catch(() => {});
		}
		await writeState(null);
	}

	/** `origin`'s URL, or null when not connected yet. */
	async function remoteUrl(): Promise<string | null> {
		if (!(await isRepo())) return null;
		return (await git.getConfig({ ...base, path: `remote.${REMOTE}.url` })) ?? null;
	}

	/** This device has commits its remote didn't have when last seen. */
	async function unsent(): Promise<boolean> {
		if (!(await remoteUrl())) return false;
		const head = await resolveRef('HEAD');
		const theirs = await resolveRef(`refs/remotes/${REMOTE}/${await currentBranch()}`);
		if (!head || head === theirs) return false;
		// Ahead first: that's found at once, where looking for `head` reads the whole history.
		if (!theirs || (await contains(head, theirs))) return true;
		return !(await contains(theirs, head));
	}

	/** A merge is stopped awaiting resolve/abort. */
	async function inMerge(): Promise<boolean> {
		return (await readState()) !== null;
	}

	/**
	 * Notes that differ from HEAD (read-only git status), with the committed
	 * text for a diff. Null when the folder isn't a repo yet.
	 */
	async function changes(): Promise<GitChange[] | null> {
		if (!(await isRepo())) return null;
		const head = await resolveRef('HEAD');
		// Files git may not send have no committed text to compare with.
		const rules = await policyNow().catch(() => null);
		const rows = await git.statusMatrix({
			...base,
			filter: (f) => isTrackedChange(f) && modeOf(rules, f) === 'ai'
		});
		const out: GitChange[] = [];
		for (const [filepath, h, w] of rows) {
			// [HEAD, WORKDIR, STAGE]: 1/1 = unchanged on disk; 0/0 = gone everywhere.
			if ((h === 1 && w === 1) || (h === 0 && w === 0)) continue;
			const status: ChangeStatus = h === 0 ? 'added' : w === 0 ? 'deleted' : 'modified';
			out.push({
				path: filepath,
				status,
				before: h === 1 && head ? await blobAt(head, filepath) : null,
				after:
					w === 0
						? null
						: ((await fs.promises.readFile(`${dir}/${filepath}`, 'utf8').catch(() => null)) as
								string | null)
			});
		}
		return out;
	}

	/** Stop tracking everything under `folder` (it became its own repo); files stay on disk. */
	async function untrack(folder: string): Promise<void> {
		if (!(await isRepo())) return;
		const prefix = `${safePath(folder)}/`;
		for (const filepath of await git.listFiles({ ...base }))
			if (filepath.startsWith(prefix)) await git.remove({ ...base, filepath });
	}

	// --- stash: snapshots under .git/ (never synced). isomorphic-git's own
	// stash leaves new files out, and would sweep up every tracked change.

	const stashDir = `${gitdir}/fr5a-stash`;

	async function readText(filepath: string): Promise<string | null> {
		return (await fs.promises.readFile(`${dir}/${filepath}`, 'utf8').catch(() => null)) as
			string | null;
	}

	/** Put each note back to HEAD; returns the ones HEAD doesn't have (left on disk, unstaged). */
	async function revert(paths: string[]): Promise<string[]> {
		if (paths.some((p) => !isTrackedNote(safePath(p))))
			throw new GitSyncError('git', 'Only notes can be reverted.');
		await ensureRepo();
		const head = await resolveRef('HEAD');
		const fresh: string[] = [];
		for (const p of paths) {
			const filepath = safePath(p);
			let blob: Uint8Array | null = null;
			if (head)
				blob = await git.readBlob({ ...base, oid: head, filepath }).then(
					(r) => r.blob,
					() => null
				);
			if (!blob) {
				await git.remove({ ...base, filepath }).catch(() => {});
				fresh.push(filepath);
				continue;
			}
			const abs = `${dir}/${filepath}`;
			await mkdirp(abs.slice(0, abs.lastIndexOf('/')));
			await fs.promises.writeFile(abs, blob);
			await git.resetIndex({ ...base, filepath }).catch(() => {});
		}
		return fresh;
	}

	/** Stashes, newest first (paths relative to this repo). */
	async function stashes(): Promise<StashSnapshot[]> {
		const names = (await fs.promises.readdir(stashDir).catch(() => [])) as string[];
		const out: StashSnapshot[] = [];
		for (const name of names.filter((n) => n.endsWith('.json'))) {
			try {
				out.push(JSON.parse((await fs.promises.readFile(`${stashDir}/${name}`, 'utf8')) as string));
			} catch {
				// A torn write: skip it.
			}
		}
		return out.sort((a, b) => b.date - a.date);
	}

	/** Snapshot these notes' changes, then put them back to HEAD (new ones are removed). */
	async function stashPush(paths: string[], message: string): Promise<void> {
		await ensureRepo();
		if (await readState()) throw new GitSyncError('git', 'Finish the pending merge first.');
		const want = new Set(paths.map(safePath));
		if ([...want].some((p) => !isTrackedNote(p)))
			throw new GitSyncError('git', 'Only notes can be stashed.');
		const files = ((await changes()) ?? []).filter((c) => want.has(c.path));
		if (!files.length) throw new GitSyncError('git', 'No changes to stash.');
		const date = Date.now();
		const id = `${date.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
		await mkdirp(stashDir);
		const snap: StashSnapshot = { id, message, date, files };
		await fs.promises.writeFile(`${stashDir}/${id}.json`, JSON.stringify(snap), 'utf8');
		for (const p of await revert(files.map((f) => f.path)))
			await fs.promises.unlink(`${dir}/${p}`).catch(() => {});
	}

	async function stashOf(id: string): Promise<StashSnapshot> {
		const snap = (await stashes()).find((s) => s.id === id);
		if (!snap) throw new GitSyncError('git', 'That stash no longer exists.');
		return snap;
	}

	/**
	 * Write the stashed notes back (and drop the stash when `drop`). Refuses
	 * when a note no longer reads as it did when stashed — edits typed since,
	 * or a sync that changed it — so nothing is overwritten.
	 */
	async function stashApply(id: string, drop: boolean): Promise<void> {
		await ensureRepo();
		const snap = await stashOf(id);
		const dirty = new Set(((await changes()) ?? []).map((c) => c.path));
		const blocked: string[] = [];
		for (const f of snap.files) {
			const now = await readText(safePath(f.path));
			if (now !== f.before && now !== f.after) blocked.push(f.path);
		}
		if (blocked.length) {
			const names = `${blocked.slice(0, 3).join(', ')}${blocked.length > 3 ? '…' : ''}`;
			throw new GitSyncError(
				'git',
				blocked.some((p) => dirty.has(p))
					? `Your edits to ${names} would be overwritten — stash or revert them first.`
					: `${names} changed in a sync since this stash was made; applying it would undo that.`
			);
		}
		for (const f of snap.files) {
			const abs = `${dir}/${safePath(f.path)}`;
			if (f.after === null) {
				await fs.promises.unlink(abs).catch(() => {});
			} else {
				await mkdirp(abs.slice(0, abs.lastIndexOf('/')));
				await fs.promises.writeFile(abs, f.after, 'utf8');
			}
		}
		if (drop) await stashDrop(id);
	}

	async function stashDrop(id: string): Promise<void> {
		await stashOf(id);
		await fs.promises.unlink(`${stashDir}/${id}.json`);
	}

	return {
		isRepo,
		connect,
		pull,
		push,
		resolve,
		abort,
		conflicts,
		remoteUrl,
		unsent,
		inMerge,
		changes,
		untrack,
		revert,
		stashes,
		stashPush,
		stashApply,
		stashDrop
	};
}

/** A stash kept as a snapshot under `.git/fr5a-stash/` (paths relative to the repo). */
export interface StashSnapshot {
	id: string;
	message: string;
	date: number;
	files: GitChange[];
}

export type IsoGitSync = ReturnType<typeof createIsoGitSync>;
