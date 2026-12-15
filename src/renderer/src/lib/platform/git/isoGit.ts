import './bufferShim';
import git, { Errors, type HttpClient, type PromiseFsClient } from 'isomorphic-git';
import {
	isTrackedNote,
	isTrackedChange,
	type ChangeStatus,
	type ConflictFile,
	type GitChange,
	type ResolveChoice,
	type SyncErrorCode,
	type SyncResult
} from '../../../../../shared/types';

/**
 * Git sync on top of isomorphic-git, for hosts without a git binary (Android).
 * Same contract as the desktop `main/gitSync.ts`: never rewrite history — a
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

export function createIsoGitSync({ fs, http, dir, getToken }: IsoGitDeps) {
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

	/** Times of the files a merge of `theirs` into `ours` may rewrite. */
	async function timesBefore(ours: string | null, theirs: string): Promise<FileTimes> {
		if (!utimes) return {};
		const paths = await changedFiles(ours, theirs);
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

	// --- working tree -------------------------------------------------------

	/** Stage everything (adds, edits, deletions) and commit; no-op on a clean tree. */
	async function commitAll(): Promise<void> {
		const rows = await git.statusMatrix({ ...base });
		const changed = rows.filter(([, h, w, s]) => !(h === 1 && w === 1 && s === 1));
		if (changed.length === 0) return;
		for (const [filepath, , w] of changed) {
			if (w === 0) await git.remove({ ...base, filepath });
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
	 * First-run setup: clone `url` into the (empty) notes folder. If notes
	 * already exist locally, or the remote is empty, init in place and point
	 * `origin` at `url` instead — the next pull merges the two histories.
	 */
	async function connect(url: string): Promise<void> {
		if (await isRepo()) {
			await git.setConfig({ ...base, path: `remote.${REMOTE}.url`, value: url });
			return;
		}
		// Refuse early (and without touching disk) when the URL or token is bad.
		let info: Awaited<ReturnType<typeof git.getRemoteInfo>>;
		try {
			info = await git.getRemoteInfo({ ...net, url });
		} catch (err) {
			throw classify(err);
		}
		const remoteHead = info.HEAD?.replace(/^refs\/heads\//, '');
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

	/** Commit local edits, fetch, merge the upstream branch (never rebase). */
	async function pull(): Promise<SyncResult> {
		await ensureRepo();
		const pending = await readState();
		if (pending) return { status: 'conflict', files: await conflictsOf(pending) };
		await ensureRemote();
		const branch = await currentBranch();
		await commitAll();
		try {
			await git.fetch({ ...base, ...net, remote: REMOTE, ref: branch, singleBranch: true });
		} catch (err) {
			// A brand-new empty remote has no branch to fetch yet.
			if ((err as { code?: string }).code === Errors.NotFoundError.code) return { status: 'ok' };
			throw classify(err);
		}
		const theirs = await resolveRef(`refs/remotes/${REMOTE}/${branch}`);
		if (!theirs) return { status: 'ok' };
		const before = await resolveRef('HEAD');
		// Nothing new: leave the tree alone, notes may have been saved during the fetch.
		if (before && (await contains(before, theirs))) return { status: 'ok' };
		// Commit those too, so the merge has them.
		if (before) await commitAll();
		const ours = await resolveRef('HEAD');
		const times = await timesBefore(ours, theirs);
		if (!ours) {
			// Unborn local branch (nothing written yet): adopt the remote branch.
			await git.writeRef({ ...base, ref: `refs/heads/${branch}`, value: theirs, force: true });
			await git.checkout({ ...base, ref: branch });
			await restoreTimes(times, theirs);
			await setUpstream(branch);
			return { status: 'ok' };
		}
		try {
			await git.merge({
				...base,
				ours: branch,
				theirs: `refs/remotes/${REMOTE}/${branch}`,
				abortOnConflict: false,
				allowUnrelatedHistories: true,
				author: await author(),
				message: `Merge ${REMOTE}/${branch} into ${branch}`
			});
		} catch (err) {
			if ((err as { code?: string }).code === Errors.MergeConflictError.code) {
				const paths = (err as InstanceType<typeof Errors.MergeConflictError>).data.filepaths;
				const state: MergeState = { branch, ours, theirs, paths, times };
				await writeState(state);
				const conflicted = new Set(paths);
				await takeTheirs(ours, theirs, conflicted);
				// Conflicted files get their old time back as each one is resolved.
				await restoreTimes(
					times,
					theirs,
					Object.keys(times).filter((p) => !conflicted.has(p))
				);
				return { status: 'conflict', files: await conflictsOf(state) };
			}
			throw classify(err);
		}
		const head = await resolveRef('HEAD');
		if (!head || head === ours) return { status: 'ok' };
		// Local edits were committed above, so the files the merge changed match the
		// old HEAD and a forced checkout only moves them to the result (merge may have
		// updated the index already, which a plain checkout would take as current).
		// Only those files: the rest may have been saved again since. One of them saved
		// in that moment keeps the device's text too; the remote's stays in the history.
		const changed: string[] = [];
		for (const p of await changedFiles(ours, head))
			if (!(await editedSince(ours, p))) changed.push(p);
		if (changed.length)
			await git.checkout({ ...base, ref: branch, force: true, filepaths: changed });
		// Checkout deletes what the remote deleted but leaves its folders (and
		// a delete the fs failed silently): finish the job.
		const rewritten = new Set(changed);
		await removeFiles((await removedFiles(ours, head)).filter((p) => rewritten.has(p)));
		await restoreTimes(times, theirs, changed);
		return { status: 'ok' };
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
	 * leaves the device. A soft reset: the branch moves, the index (the merged
	 * tree after `pull`) is committed again.
	 */
	async function squashUnpushed(branch: string, remoteHead: string | null): Promise<void> {
		const head = await resolveRef('HEAD');
		if (!remoteHead || !head || head === remoteHead) return;
		const { commit } = await git.readCommit({ ...base, oid: head });
		if (commit.parent.length === 1 && commit.parent[0] === remoteHead) return; // already one
		if (!(await git.isDescendent({ ...base, oid: head, ancestor: remoteHead, depth: -1 }))) return;
		await git.writeRef({ ...base, ref: `refs/heads/${branch}`, value: remoteHead, force: true });
		const rows = await git.statusMatrix({ ...base });
		// Nothing staged differs from the remote: nothing to send.
		if (rows.every(([, h, , s]) => (h === 1 && s === 1) || (h === 0 && s === 0))) return;
		await git.commit({
			...base,
			message: `sync: ${new Date().toISOString()}`,
			author: await author()
		});
	}

	/** Pull (merge), fold the unpushed commits, then push. Stops at a conflict; never forces. */
	async function push(): Promise<SyncResult> {
		const pulled = await pull();
		if (pulled.status === 'conflict') return pulled;
		const branch = await currentBranch();
		const remoteHead = await resolveRef(`refs/remotes/${REMOTE}/${branch}`);
		await squashUnpushed(branch, remoteHead);
		const head = await resolveRef('HEAD');
		if (head === null || head === remoteHead)
			throw new GitSyncError('nothing-to-push', 'Nothing to push — already up to date.');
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
		return { status: 'ok' };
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
		const pending = new Set(state.paths);
		for (const choice of choices) {
			if (!pending.has(choice.path))
				throw new GitSyncError('git', `${choice.path} is not a conflicted file.`);
			const filepath = safePath(choice.path);
			const abs = `${dir}/${filepath}`;
			const content =
				'content' in choice
					? choice.content
					: await blobAt(choice.pick === 'mine' ? state.ours : state.theirs, filepath);
			if (content === null) {
				await removeFiles([filepath]);
				await git.remove({ ...base, filepath });
			} else {
				await mkdirp(abs.slice(0, abs.lastIndexOf('/')));
				await fs.promises.writeFile(abs, content, 'utf8');
				await restoreTimes(state.times ?? {}, state.theirs, [filepath]);
				await git.add({ ...base, filepath });
			}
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
		await writeState(null);
	}

	/** `origin`'s URL, or null when not connected yet. */
	async function remoteUrl(): Promise<string | null> {
		if (!(await isRepo())) return null;
		return (await git.getConfig({ ...base, path: `remote.${REMOTE}.url` })) ?? null;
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
		const rows = await git.statusMatrix({ ...base, filter: (f) => isTrackedChange(f) });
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
