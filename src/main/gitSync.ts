import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { SyncOptions } from '../shared/multiSync';
import { AGENT_DIR, modeOf, notSent, PRIVATE_DIR, type SyncPolicy } from '../shared/syncPolicy';
import {
	MARKERS,
	type ConflictFile,
	type ResolveChoice,
	type SyncErrorCode,
	type SyncResult
} from '../shared/types';

/**
 * Git sync for the workspace, driven through the system `git` CLI (no bundled
 * git library). It never rewrites pushed history: no rebase, no force push, no
 * hard reset (one exception, `startAgain`: the branch leaves its history, which stays on the
 * device under a ref of its own) — a pull is always commit-then-merge, so local edits end up in a
 * commit before anything from the remote touches the working tree. A push
 * sends the notes as they are at that moment: the app's own unpushed commits
 * are folded into one first (`squashUnpushed`), so an earlier state, like a
 * note before it was encrypted, never leaves the device.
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

/** Repo-relative path → its mtime before a merge; null when it wasn't on disk. */
type FileTimes = Record<string, number | null>;

/** File times kept across a merge stopped on conflicts (in the git dir, never synced). */
interface SavedTimes {
	theirs: string;
	times: FileTimes;
}
const TIMES_FILE = 'fr5a-mtimes.json';

/**
 * Git config: the app connected this repo and its history hasn't met the remote's yet, so the
 * two may be unrelated. Any other repo whose remote turns out to be a different project is
 * refused, as git does: a background sync must never send notes there.
 */
export const JOIN = 'fr5a.join';

/** Git config: the remote (its URL) this history was found to hold nothing but git's own files for. */
const FRESH = 'fr5a.fresh';
/** The history from before a fresh start: this device's own, never pushed. */
const BEFORE = 'refs/fr5a/before-private';
const NOT_READY = 'The server is still making this account private. Sync again in a moment.';

interface RunResult {
	code: number;
	stdout: string;
	stderr: string;
}

// Never block on a prompt (credentials, merge message editor) — the app has no terminal. Nor on
// a connection that went dead (the laptop slept): a minute without a byte ends it.
const GIT_ENV = {
	GIT_TERMINAL_PROMPT: '0',
	GIT_EDITOR: 'true',
	GIT_MERGE_AUTOEDIT: 'no',
	GIT_ASKPASS: '',
	SSH_ASKPASS: '',
	GIT_SSH_COMMAND:
		process.env.GIT_SSH_COMMAND ??
		'ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=20',
	GIT_HTTP_LOW_SPEED_LIMIT: '1',
	GIT_HTTP_LOW_SPEED_TIME: '60',
	LC_ALL: 'C'
};

export function classify(stderr: string): SyncErrorCode {
	if (
		/Authentication failed|could not read (Username|Password)|terminal prompts disabled|Permission denied \(publickey|Host key verification failed|returned error: 40[13]|access denied|invalid credentials/i.test(
			stderr
		)
	)
		return 'auth';
	if (
		/Could not resolve host|unable to access|Connection (refused|timed out)|Network is unreachable/i.test(
			stderr
		)
	)
		return 'network';
	if (/does not appear to be a git repository|No such remote|repository .* not found/i.test(stderr))
		return 'no-remote';
	return 'git';
}

/** `Authorization` header value for a sync token (the hosted vault, GitHub). */
export function basicAuth(token: string): string {
	return `Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
}

/**
 * Env vars that add `http.extraHeader: Authorization: …` to one git command,
 * appended after any `GIT_CONFIG_*` entries already in `env`. The token never
 * goes into `.git/config`, a URL, or a log.
 */
export function authEnv(header: string, env: NodeJS.ProcessEnv = process.env) {
	const n = Math.max(0, Number.parseInt(env.GIT_CONFIG_COUNT ?? '', 10) || 0);
	return {
		GIT_CONFIG_COUNT: String(n + 1),
		[`GIT_CONFIG_KEY_${n}`]: 'http.extraHeader',
		[`GIT_CONFIG_VALUE_${n}`]: `Authorization: ${header}`
	};
}

export interface GitSyncOptions {
	/** `Authorization` header for remote commands (fetch, push, clone, ls-remote); null = system credentials. */
	getAuthHeader?: () => string | null | Promise<string | null>;
	/** A pull wrote notes from the remote (whatever comes of the push after it). */
	onReceive?: () => void;
	/** Which files git may send (read again for every step); null = all of them. */
	policy?: () => Promise<SyncPolicy | null>;
}

export function createGitSync(root: string, opts: GitSyncOptions = {}) {
	/** `remote`: a command that talks to the remote, so it gets the auth header (if any). */
	async function run(
		args: string[],
		allowFail = false,
		remote = false,
		extra: { input?: string; env?: NodeJS.ProcessEnv } = {}
	): Promise<RunResult> {
		const header = remote ? await opts.getAuthHeader?.() : null;
		const env = { ...process.env, ...GIT_ENV, ...extra.env };
		if (header) Object.assign(env, authEnv(header, env));
		return new Promise((resolve, reject) => {
			const child = execFile(
				'git',
				args,
				{ cwd: root, env, maxBuffer: 64 * 1024 * 1024 },
				(err, stdout, stderr) => {
					const e = err as (NodeJS.ErrnoException & { code?: string | number }) | null;
					if (e && e.code === 'ENOENT') {
						reject(new GitSyncError('no-git', 'git was not found on PATH.'));
						return;
					}
					const code = e ? (typeof e.code === 'number' ? e.code : 1) : 0;
					if (code !== 0 && !allowFail) {
						const msg = (stderr || stdout || `git ${args[0]} failed`).trim();
						reject(new GitSyncError(classify(msg), msg));
						return;
					}
					resolve({ code, stdout, stderr });
				}
			);
			if (extra.input !== undefined) {
				child.stdin?.on('error', () => {}); // git ended first: its exit code says why
				child.stdin?.end(extra.input);
			}
		});
	}

	async function ensureRepo(): Promise<void> {
		const r = await run(['rev-parse', '--is-inside-work-tree'], true);
		if (r.code !== 0 || r.stdout.trim() !== 'true')
			throw new GitSyncError('not-a-repo', 'The notes folder is not a git repository.');
	}

	/** `-c user.*` fallbacks so committing works on machines with no git identity set. */
	async function identityArgs(): Promise<string[]> {
		const name = (await run(['config', 'user.name'], true)).stdout.trim();
		const email = (await run(['config', 'user.email'], true)).stdout.trim();
		const args: string[] = [];
		if (!name) args.push('-c', 'user.name=fr5a');
		if (!email) args.push('-c', 'user.email=fr5a@localhost');
		return args;
	}

	async function currentBranch(): Promise<string> {
		const r = await run(['symbolic-ref', '--short', 'HEAD'], true);
		if (r.code !== 0)
			throw new GitSyncError('git', 'HEAD is detached; check out a branch to sync.');
		return r.stdout.trim();
	}

	/** Where this branch syncs to: its configured upstream, else `origin/<branch>`. */
	async function upstream(): Promise<{ remote: string; branch: string }> {
		const local = await currentBranch();
		const remotes = (await run(['remote'])).stdout.split('\n').filter(Boolean);
		if (remotes.length === 0) throw new GitSyncError('no-remote', 'No git remote is configured.');
		const cfgRemote = (await run(['config', `branch.${local}.remote`], true)).stdout.trim();
		const cfgMerge = (await run(['config', `branch.${local}.merge`], true)).stdout.trim();
		const remote =
			cfgRemote && remotes.includes(cfgRemote)
				? cfgRemote
				: remotes.includes('origin')
					? 'origin'
					: remotes[0];
		const branch = cfgMerge ? cfgMerge.replace(/^refs\/heads\//, '') : local;
		return { remote, branch };
	}

	async function revParse(ref: string): Promise<string | null> {
		const r = await run(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], true);
		return r.code === 0 ? r.stdout.trim() : null;
	}

	async function mergeInProgress(): Promise<boolean> {
		return (await revParse('MERGE_HEAD')) !== null;
	}

	async function unmergedPaths(): Promise<string[]> {
		const r = await run(['diff', '--name-only', '-z', '--diff-filter=U']);
		return r.stdout.split('\0').filter(Boolean);
	}

	/** Content of `file` at merge stage 2 (ours) or 3 (theirs); null when that side deleted it. */
	async function stage(file: string, n: 2 | 3): Promise<string | null> {
		const r = await run(['show', `:${n}:${file}`], true);
		return r.code === 0 ? r.stdout : null;
	}

	async function conflicts(): Promise<ConflictFile[]> {
		const files: ConflictFile[] = [];
		for (const p of await unmergedPaths()) {
			files.push({ path: p, mine: await stage(p, 2), theirs: await stage(p, 3) });
		}
		return files;
	}

	/**
	 * While a conflict waits, the notes read as they did on this device, without git's markers:
	 * whoever goes on writing just does. `resolve` and `abort` keep what was written by then.
	 */
	async function keepOurs(files: ConflictFile[]): Promise<void> {
		for (const { path: p, mine, theirs } of files) {
			const disk = await fs.readFile(absOf(p), 'utf8').catch(() => null);
			if (mine === null) {
				if (disk === theirs) await fs.rm(absOf(p), { force: true });
			} else if (disk !== null && disk !== mine && MARKERS.test(disk))
				await run(['--literal-pathspecs', 'checkout', '--ours', '--', p]);
		}
	}

	// --- file times ---------------------------------------------------------
	// A merge rewrites every file the remote changed, and the fresh mtime would
	// sort the note to the top of the list as if it had just been edited here.
	// So a pull keeps each file's time from before it; a file new to this device
	// gets the time of the last commit that changed it.

	const absOf = (p: string) => path.join(root, p);
	const statOf = (p: string) => fs.stat(absOf(p)).catch(() => null);

	/** Files that differ between two commits (every file of `b` when `a` is null). */
	async function changedFiles(a: string | null, b: string): Promise<string[]> {
		const r = a
			? await run(['diff', '--name-only', '-z', '--no-renames', a, b])
			: await run(['ls-tree', '-r', '--name-only', '-z', b]);
		return r.stdout.split('\0').filter(Boolean);
	}

	/** Times of the files a merge of `theirs` into `ours` may rewrite. */
	async function timesBefore(ours: string | null, theirs: string): Promise<FileTimes> {
		const paths = await changedFiles(ours, theirs);
		const stats = await Promise.all(paths.map(statOf));
		return Object.fromEntries(
			paths.map((p, i) => [p, stats[i]?.isFile() ? stats[i].mtimeMs : null])
		);
	}

	/** When each path was last changed in `ref`'s history (author time). */
	async function commitTimes(paths: string[], ref: string): Promise<Map<string, number>> {
		const out = new Map<string, number>();
		for (let i = 0; i < paths.length; i += 200) {
			const r = await run(
				[
					'--literal-pathspecs',
					'log',
					'-z',
					'--format=%x01%at',
					'--name-only',
					ref,
					'--',
					...paths.slice(i, i + 200)
				],
				true
			);
			// `\x01<time>\0\n<path>\0<path>\0` per commit, newest first.
			let at = 0;
			for (const token of r.stdout.split('\0')) {
				if (token.startsWith('\x01')) at = Number(token.slice(1)) * 1000;
				else {
					const p = token.replace(/^\n/, '');
					if (p && at && !out.has(p)) out.set(p, at);
				}
			}
		}
		return out;
	}

	async function setMtime(p: string, ms: number): Promise<void> {
		const st = await statOf(p);
		if (st) await fs.utimes(absOf(p), st.atime, ms / 1000).catch(() => {});
	}

	/**
	 * Put back the times from before a merge (`only`: just these paths); files
	 * the merge created get their last commit's time from `ref`.
	 */
	async function restoreTimes(times: FileTimes, ref: string, only?: string[]): Promise<void> {
		const fresh: string[] = [];
		for (const p of only ?? Object.keys(times)) {
			if (!(p in times)) continue;
			const now = await statOf(p);
			const before = times[p];
			if (!now?.isFile()) continue;
			if (before === null) fresh.push(p);
			else if (now.mtimeMs !== before) await setMtime(p, before);
		}
		if (fresh.length) for (const [p, at] of await commitTimes(fresh, ref)) await setMtime(p, at);
	}

	/** Where git keeps `name` for this repo (inside its `.git`). */
	async function gitPath(name: string): Promise<string> {
		return path.resolve(root, (await run(['rev-parse', '--git-path', name])).stdout.trim());
	}
	const timesFile = () => gitPath(TIMES_FILE);

	async function saveTimes(saved: SavedTimes | null): Promise<void> {
		const file = await timesFile();
		if (saved) await fs.writeFile(file, JSON.stringify(saved), 'utf8');
		else await fs.rm(file, { force: true });
	}

	/** Times saved by the pull that started the merge in progress (not a merge begun elsewhere). */
	async function pendingTimes(): Promise<SavedTimes | null> {
		try {
			const saved = JSON.parse(await fs.readFile(await timesFile(), 'utf8')) as SavedTimes;
			return saved.theirs === (await revParse('MERGE_HEAD')) ? saved : null;
		} catch {
			return null;
		}
	}

	/** After a clone: every file gets the time of the last commit that changed it. */
	async function commitTimesAfterClone(): Promise<void> {
		const head = await revParse('HEAD');
		if (!head) return;
		const fresh = (await changedFiles(null, head)).map((p) => [p, null]);
		await restoreTimes(Object.fromEntries(fresh), head);
	}

	// --- files git may not send ------------------------------------------------

	const split = (out: string) => out.split('\0').filter(Boolean);
	/** Paths go through stdin: no limit on how many, and none is read as an option or a pattern. */
	const byStdin = ['--pathspec-from-file=-', '--pathspec-file-nul'];
	const UNTRACK = ['--literal-pathspecs', 'rm', '-f', '--cached', '--quiet', '--ignore-unmatch'];

	async function policyNow(): Promise<SyncPolicy | null> {
		try {
			return (await opts.policy?.()) ?? null;
		} catch (err) {
			throw new GitSyncError('git', (err as Error).message);
		}
	}

	/** What git may send; null = everything: no policy, and nothing in `PRIVATE_DIR`. */
	async function sendable(): Promise<((path: string) => boolean) | null> {
		const policy = await policyNow();
		if (!policy) {
			// A folder that can't be read counts as one with files.
			const none = await fs.readdir(path.join(root, PRIVATE_DIR)).then(
				(names) => names.length === 0,
				(err) => (err as { code?: string }).code === 'ENOENT'
			);
			if (none) return null;
		}
		return (p) => modeOf(policy, p) === 'ai';
	}

	/** Stage what git may send. The rest leaves the index and stays on disk. */
	async function stageAllowed(ai: (path: string) => boolean): Promise<void> {
		const status = ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'];
		const changed = split((await run(status)).stdout)
			.filter((row) => row[1] !== ' ')
			.map((row) => row.slice(3))
			.filter(ai);
		if (changed.length)
			await run(['--literal-pathspecs', 'add', '-A', ...byStdin], false, false, {
				input: changed.join('\0')
			});
		const kept = split((await run(['ls-files', '-z'])).stdout).filter((p) => !ai(p));
		if (kept.length) await run([...UNTRACK, ...byStdin], false, false, { input: kept.join('\0') });
	}

	/**
	 * `theirs` without the files git may not send: what there is to merge. Merging them would
	 * stop on a conflict (changed there, gone from git here) or write over the ones on disk.
	 */
	async function withoutPrivate(theirs: string): Promise<string> {
		const ai = await sendable();
		if (!ai) return theirs;
		const files = split((await run(['ls-tree', '-r', '-z', '--name-only', theirs])).stdout);
		const out = files.filter((p) => !ai(p));
		if (!out.length) return theirs;
		const index = path.resolve(root, await gitPath('fr5a-index'));
		const env = { GIT_INDEX_FILE: index };
		try {
			await run(['read-tree', theirs], false, false, { env });
			await run([...UNTRACK, ...byStdin], false, false, { env, input: out.join('\0') });
			const tree = (await run(['write-tree'], false, false, { env })).stdout.trim();
			const message = `sync: ${new Date().toISOString()}`;
			const args = ['commit-tree', '-p', theirs, '-m', message, tree];
			return (await run([...(await identityArgs()), ...args])).stdout.trim();
		} finally {
			await fs.rm(index, { force: true });
		}
	}

	/** Every file `commit` or its history holds (`without`: leaving out that commit's history). */
	async function filesEver(commit: string, without: string | null = null): Promise<string[]> {
		const log = ['log', '-m', '--format=', '--name-only', '--no-renames', '-z', '--root'];
		const not = without ? ['--not', without] : [];
		const added = split((await run([...log, '--diff-filter=AMT', commit, ...not])).stdout);
		const tree = split((await run(['ls-tree', '-r', '-z', '--name-only', commit])).stdout);
		return [...added, ...tree];
	}

	/** The last look before a push: no commit it sends may hold a file that isn't for git. */
	async function checkSent(remoteHead: string | null): Promise<void> {
		const ai = await sendable();
		if (!ai) return;
		const bad = (await filesEver('HEAD', remoteHead)).find((p) => !ai(p));
		if (bad !== undefined) throw new GitSyncError('git', notSent(bad));
	}

	// --- a history that starts again -------------------------------------------

	const onlySettings = async (commit: string, policy: SyncPolicy) =>
		(await filesEver(commit)).every((p) => modeOf(policy, p) === 'ai');

	/** With `all`, this branch may not go on from a history that holds notes. */
	async function mustStartAgain(remote: string, branch: string): Promise<boolean> {
		const policy = await policyNow();
		const head = policy?.all ? await revParse('HEAD') : null;
		if (!policy || !head) return false;
		const url = (await run(['remote', 'get-url', remote])).stdout.trim();
		if ((await run(['config', FRESH], true)).stdout.trim() === url) return false;
		if (!(await onlySettings(head, policy))) return true;
		// Remembered once the remote is known to be clean too: a merge would bring its history here.
		const theirs = await revParse(`refs/remotes/${remote}/${branch}`);
		if (theirs && (await onlySettings(theirs, policy))) await run(['config', FRESH, url]);
		return false;
	}

	/**
	 * Keep `head` under `BEFORE`, with a commit on top when `files`, about to be written, would
	 * replace something on disk that it doesn't have.
	 */
	async function keepHistory(head: string, files: string[]): Promise<void> {
		// A file where one of `files` needs a folder goes too, and so does a folder in its place.
		const above = files.flatMap((f) => f.split('/').map((_, i, all) => all.slice(0, i + 1)));
		const replaced: string[] = [];
		for (const p of new Set(above.map((parts) => parts.join('/')))) {
			const st = await fs.lstat(absOf(p)).catch(() => null);
			if (st && (!st.isDirectory() || files.includes(p))) replaced.push(p);
		}
		let kept = head;
		if (replaced.length) {
			const index = await gitPath('fr5a-index');
			const env = { GIT_INDEX_FILE: index };
			try {
				await run(['read-tree', head], false, false, { env });
				const add = ['--literal-pathspecs', 'add', '-A', '-f', ...byStdin];
				await run(add, false, false, { env, input: replaced.join('\0') });
				const tree = (await run(['write-tree'], false, false, { env })).stdout.trim();
				if (tree !== (await run(['rev-parse', `${head}^{tree}`])).stdout.trim()) {
					const args = ['commit-tree', '-p', head, '-m', `sync: ${new Date().toISOString()}`, tree];
					kept = (await run([...(await identityArgs()), ...args])).stdout.trim();
				}
			} finally {
				await fs.rm(index, { force: true });
			}
		}
		for (let i = 1; ; i++) {
			const ref = i === 1 ? BEFORE : `${BEFORE}-${i}`;
			const there = await revParse(ref);
			if (there === null) {
				await run(['update-ref', ref, kept]);
				return;
			}
			// Kept already, by a start that stopped halfway.
			const same = (await run(['diff', '--quiet', there, kept], true)).code === 0;
			if (same && (await isAncestor(head, there))) return;
		}
	}

	/**
	 * Agent settings on disk that aren't in `files`, the remote's: teammates it erased. Left there,
	 * the next commit would send them back.
	 */
	async function goneSettings(policy: SyncPolicy, files: string[]): Promise<string[]> {
		const args = ['ls-files', '-c', '-o', '-z', '--', AGENT_DIR, `.fr5a_trash/${AGENT_DIR}`];
		const theirs = new Set(files);
		const gone: string[] = [];
		for (const p of new Set(split((await run(args)).stdout)))
			// `/` at the end: a git repo of its own, which no commit takes.
			if (!theirs.has(p) && !p.endsWith('/') && modeOf(policy, p) === 'ai')
				if (await fs.lstat(absOf(p)).catch(() => null)) gone.push(p);
		return gone;
	}

	/**
	 * Leave this branch's history and go on from the remote's. The notes on disk aren't touched,
	 * git just no longer tracks them. The agent's settings become the remote's; what was here is
	 * in the kept history.
	 *
	 * The branch moves last: until then `HEAD` still holds notes (or shares nothing with the
	 * remote), so after a stop anywhere before
	 * it the next pull does all of this again, and each part may run twice. After it the files and
	 * the index are already in place, and that pull only has the config left to set.
	 */
	async function startAgain(remote: string, branch: string): Promise<void> {
		await run(['fetch', '--quiet', remote], false, true);
		const policy = await policyNow();
		const head = await revParse('HEAD');
		const theirs = await revParse(`refs/remotes/${remote}/${branch}`);
		if (!policy || !head || !theirs || !(await onlySettings(theirs, policy)))
			throw new GitSyncError('git', NOT_READY);
		const files = await changedFiles(null, theirs);
		const gone = await goneSettings(policy, files);
		await keepHistory(head, [...files, ...gone]);
		for (const p of gone) {
			await fs.rm(absOf(p));
			let at = path.dirname(p);
			try {
				for (; at.includes(`${AGENT_DIR}/`); at = path.dirname(at)) await fs.rmdir(absOf(at));
			} catch {
				// Something else is still in it.
			}
		}
		await run(['read-tree', theirs]);
		// Every one of them is `ai`: `onlySettings` looked.
		await run(['checkout-index', '-f', '-u', '-z', '--stdin'], false, false, {
			input: files.map((f) => `${f}\0`).join('')
		});
		await run(['update-ref', '-m', 'fr5a: start again', 'HEAD', theirs, head]);
		await run(['config', '--unset', JOIN], true);
		await run(['config', FRESH, (await run(['remote', 'get-url', remote])).stdout.trim()]);
		opts.onReceive?.();
	}

	/** Stage everything and commit it as `sync: <timestamp>`; no-op on a clean tree. */
	async function commitAll(): Promise<void> {
		const ai = await sendable();
		if (ai) await stageAllowed(ai);
		else await run(['add', '-A']);
		const staged = await run(['diff', '--cached', '--quiet'], true);
		if (staged.code === 0) return;
		await run([
			...(await identityArgs()),
			'commit',
			'--no-verify',
			'-m',
			`sync: ${new Date().toISOString()}`
		]);
	}

	/** Two versions of a `.gitignore` keep the lines of both: nobody should have to settle one. */
	async function joinIgnoreFiles(): Promise<void> {
		const file = await gitPath('info/attributes');
		const text = await fs.readFile(file, 'utf8').catch(() => '');
		if (/^\.gitignore\s.*\bmerge\b/m.test(text)) return;
		await fs.mkdir(path.dirname(file), { recursive: true });
		await fs.writeFile(file, `${text.replace(/([^\n])$/, '$1\n')}.gitignore merge=union\n`);
	}

	/**
	 * Files a merge of `theirs` would leave in conflict, found without touching the notes.
	 * Empty when there are none, or when this git can't tell (before 2.38).
	 */
	async function wouldConflict(theirs: string, unrelated: string[]): Promise<string[]> {
		const args = ['--write-tree', '--name-only', '--no-messages', '-z', ...unrelated];
		const r = await run(['merge-tree', ...args, 'HEAD', theirs], true);
		// Exit 1 = conflicts: the merged tree's id, then the files.
		return r.code === 1 ? r.stdout.split('\0').slice(1).filter(Boolean) : [];
	}

	/**
	 * Commit local edits, fetch, and merge the upstream branch (never rebase).
	 * A merge that stops on conflicts is left in progress for `resolve`/`abort`; a `quiet`
	 * one isn't started, so nothing half-merged waits under someone who is writing.
	 */
	async function pull({ quiet = false }: SyncOptions = {}): Promise<SyncResult> {
		await ensureRepo();
		if (await mergeInProgress()) {
			const files = await conflicts();
			if (files.length > 0) {
				if (quiet) return { status: 'blocked', paths: files.map((f) => f.path) };
				await keepOurs(files);
				return { status: 'conflict', files };
			}
			if (!(await pendingTimes())) throw new GitSyncError('git', 'A merge is already in progress.');
			// The app's own merge, every file settled and only the commit missing: it closed then.
			await run([...(await identityArgs()), 'commit', '--no-edit', '--no-verify']);
			await saveTimes(null);
		}
		const { remote, branch } = await upstream();
		if (await mustStartAgain(remote, branch)) await startAgain(remote, branch);
		await commitAll();
		await run(['fetch', '--quiet', remote], false, true);
		let theirs = `refs/remotes/${remote}/${branch}`;
		let theirsOid = await revParse(theirs);
		if (theirsOid === null) return { status: 'ok' }; // remote branch not created yet
		// A repo the server made anew: nothing to merge with, even when only settings were here.
		if ((await policyNow())?.all && (await sharesNothing(theirsOid))) {
			await startAgain(remote, branch);
			await commitAll();
			return { status: 'ok' };
		}
		const joining = (await run(['config', JOIN], true)).stdout.trim() !== '';
		const joined = async (): Promise<SyncResult> => {
			if (joining) await run(['config', '--unset', JOIN], true);
			return { status: 'ok' };
		};
		// Nothing new: the notes stay as they are.
		if (await isAncestor(theirsOid, 'HEAD')) return joined();
		// What was saved while it fetched: git doesn't merge over uncommitted edits.
		await commitAll();
		const allowed = await withoutPrivate(theirsOid);
		if (allowed !== theirsOid) theirs = theirsOid = allowed;
		await joinIgnoreFiles();
		const unrelated = joining ? ['--allow-unrelated-histories'] : [];
		if (quiet) {
			const paths = await wouldConflict(theirsOid, unrelated);
			if (paths.length > 0) return { status: 'blocked', paths };
		}
		const times = await timesBefore(await revParse('HEAD'), theirsOid);
		const merge = await run(
			[...(await identityArgs()), 'merge', '--no-edit', '--no-verify', ...unrelated, theirs],
			true
		);
		if (merge.code === 0) {
			await restoreTimes(times, theirsOid);
			opts.onReceive?.();
			return joined();
		}
		const files = await conflicts();
		if (files.length > 0) {
			await saveTimes({ theirs: theirsOid, times });
			await keepOurs(files);
			await restoreTimes(times, theirsOid);
			if (!quiet) return { status: 'conflict', files };
			// A git that couldn't tell beforehand: put the notes back.
			await abort();
			return { status: 'blocked', paths: files.map((f) => f.path) };
		}
		const msg = (merge.stderr || merge.stdout).trim();
		throw new GitSyncError(classify(msg), msg || 'git merge failed');
	}

	/** This branch has commits, and none in common with `theirs`. */
	async function sharesNothing(theirs: string): Promise<boolean> {
		if (!(await revParse('HEAD'))) return false;
		return (await run(['merge-base', 'HEAD', theirs], true)).code === 1;
	}

	/** Commit `a` is `b` or in its history. */
	async function isAncestor(a: string, b: string): Promise<boolean> {
		return (await run(['merge-base', '--is-ancestor', a, b], true)).code === 0;
	}

	/**
	 * Fold the commits no remote has into one, when they are all the app's own (`sync: …`
	 * commits and merges); commits made by hand keep their history. It goes on top of what
	 * they were made on: the remote branch and, after a move from another remote, what that
	 * one has, so no history is flattened. Nothing is committed when the result equals the
	 * remote.
	 */
	async function squashUnpushed(remoteHead: string | null): Promise<void> {
		if (!remoteHead || !(await isAncestor(remoteHead, 'HEAD'))) return;
		const lines = async (...args: string[]) => (await run(args)).stdout.split('\n').filter(Boolean);
		// `>` a commit no remote has, `-` one that a remote has and such a commit sits on.
		const log = await lines('log', '--boundary', '--format=%m%H %s', 'HEAD', '--not', '--remotes');
		const known = log.filter((l) => l[0] === '-').map((l) => l.slice(1, l.indexOf(' ')));
		const mine = log.length - known.length;
		if (mine < 2 || log.some((l) => !/^(-|>\w+ (sync: |Merge ))/.test(l))) return;
		const parents = await lines('merge-base', '--independent', ...known);
		const same = await run(['diff', '--quiet', parents[0], 'HEAD'], true);
		if (parents.length === 1 && same.code === 0) {
			await run(['reset', '--soft', parents[0]]);
			return;
		}
		const sign = (await run(['config', '--bool', 'commit.gpgSign'], true)).stdout.trim();
		const folded = await run([
			...(await identityArgs()),
			'commit-tree',
			...parents.flatMap((p) => ['-p', p]),
			...(sign === 'true' ? ['-S'] : []),
			'-m',
			`sync: ${new Date().toISOString()}`,
			'HEAD^{tree}'
		]);
		await run(['reset', '--soft', folded.stdout.trim()]);
	}

	/** Commit everything, pull (merge), fold the app's unpushed commits, then push. Stops at a conflict. */
	async function push(how: SyncOptions = {}): Promise<SyncResult> {
		const pulled = await pull(how);
		if (pulled.status !== 'ok') return pulled;
		const { remote, branch } = await upstream();
		const remoteHead = await revParse(`refs/remotes/${remote}/${branch}`);
		await squashUnpushed(remoteHead);
		const head = await revParse('HEAD');
		if (head === null || head === remoteHead) return { status: 'ok', sent: false };
		await checkSent(remoteHead);
		const local = await currentBranch();
		const hasUpstream = (await run(['config', `branch.${local}.merge`], true)).stdout.trim() !== '';
		await run(
			['push', ...(hasUpstream ? [] : ['-u']), remote, `HEAD:refs/heads/${branch}`],
			false,
			true
		);
		return { status: 'ok', sent: true };
	}

	/** Write the chosen content for each conflicted file, stage it, and conclude the merge. */
	async function resolve(choices: ResolveChoice[]): Promise<SyncResult> {
		await ensureRepo();
		if (!(await mergeInProgress())) throw new GitSyncError('git', 'No merge is in progress.');
		const pending = new Set(await unmergedPaths());
		const saved = await pendingTimes();
		const absRoot = path.resolve(root);
		for (const choice of choices) {
			if (!pending.has(choice.path))
				throw new GitSyncError('git', `${choice.path} is not a conflicted file.`);
			const abs = path.resolve(absRoot, choice.path);
			if (!abs.startsWith(absRoot + path.sep))
				throw new GitSyncError('git', `${choice.path} is outside the notes folder.`);
			// 'mine' is the file as it is: this device's, with what was written since (`keepOurs`).
			const mine = !('content' in choice) && choice.pick === 'mine';
			if ('content' in choice) {
				await fs.mkdir(path.dirname(abs), { recursive: true });
				await fs.writeFile(abs, choice.content, 'utf8');
			} else if (!mine) {
				if ((await stage(choice.path, 3)) === null) await fs.rm(abs, { force: true });
				else await run(['--literal-pathspecs', 'checkout', '--theirs', '--', choice.path]);
			}
			if (await statOf(choice.path)) {
				if (saved && !mine) await restoreTimes(saved.times, saved.theirs, [choice.path]);
				await run(['--literal-pathspecs', 'add', '--', choice.path]);
			} else {
				const args = ['rm', '--quiet', '--cached', '--ignore-unmatch', '--', choice.path];
				await run(['--literal-pathspecs', ...args]);
			}
		}
		const left = await unmergedPaths();
		if (left.length > 0) return { status: 'conflict', files: await conflicts() };
		await run([...(await identityArgs()), 'commit', '--no-edit', '--no-verify']);
		await saveTimes(null);
		return { status: 'ok' };
	}

	/** Abandon an in-progress merge, restoring the pre-pull state. */
	async function abort(): Promise<void> {
		await ensureRepo();
		const saved = await pendingTimes();
		// What was written since the merge began stays. Git would drop it from a conflicted
		// note, and refuse to abort over any other the merge changed.
		const mine = new Map((await conflicts()).map((f) => [f.path, f.mine]));
		const since = new Map<string, Buffer | null>();
		const edited = (await run(['diff', '--name-only', '-z'])).stdout.split('\0').filter(Boolean);
		for (const p of new Set(edited)) {
			const disk = await fs.readFile(absOf(p)).catch(() => null);
			const text = disk?.toString('utf8') ?? null;
			if (mine.has(p) && (text === mine.get(p) || MARKERS.test(text ?? ''))) continue;
			since.set(p, disk);
		}
		const merged = [...since.keys()].filter((p) => !mine.has(p));
		if (merged.length) await run(['--literal-pathspecs', 'checkout', '--', ...merged]);
		await run(['merge', '--abort']);
		if (saved) {
			// Back to the times from before the pull (files it brought in are gone).
			const times = Object.entries(saved.times).filter(([, t]) => t !== null);
			await restoreTimes(Object.fromEntries(times), saved.theirs);
		}
		for (const [p, disk] of since) {
			if (disk) {
				await fs.mkdir(path.dirname(absOf(p)), { recursive: true });
				await fs.writeFile(absOf(p), disk);
			} else await fs.rm(absOf(p), { force: true });
		}
		await saveTimes(null);
	}

	/** A merge is stopped awaiting resolve/abort (false when not a repo). */
	async function inMerge(): Promise<boolean> {
		const r = await run(['rev-parse', '--is-inside-work-tree'], true);
		return r.code === 0 && (await mergeInProgress());
	}

	/** URL of the remote this branch syncs to, or null. */
	async function remoteUrl(): Promise<string | null> {
		try {
			await ensureRepo();
			const { remote } = await upstream();
			return (await run(['remote', 'get-url', remote], true)).stdout.trim() || null;
		} catch {
			return null;
		}
	}

	/** This device has commits its remote didn't have when last seen. */
	async function unsent(): Promise<boolean> {
		try {
			const { remote, branch } = await upstream();
			const head = await revParse('HEAD');
			const theirs = await revParse(`refs/remotes/${remote}/${branch}`);
			return !!head && !(theirs && (await isAncestor(head, theirs)));
		} catch {
			return false;
		}
	}

	/** The default branch in `git ls-remote --symref` output. */
	const defaultBranch = (refs: string) => /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(refs)?.[1];

	/**
	 * Sync this branch with `url` from now on. The remote it had stays in the repo under its
	 * name, with all it has: only where this branch fetches from and pushes to changes.
	 */
	async function moveTo(url: string): Promise<void> {
		if (await mergeInProgress())
			throw new GitSyncError('git', 'Settle the open conflict first: press Sync.');
		const local = await currentBranch();
		// Asked before anything changes: a bad address or token leaves the folder as it was.
		const refs = (await run(['ls-remote', '--symref', url], false, true)).stdout;
		const branch = refs.includes(`\trefs/heads/${local}\n`)
			? local
			: (defaultBranch(refs) ?? 'main');
		const remotes = (await run(['remote'])).stdout.split('\n').filter(Boolean);
		let name: string | undefined;
		for (const r of remotes)
			if ((await run(['remote', 'get-url', r], true)).stdout.trim() === url) name = r;
		if (!name) {
			name = 'fr5a';
			for (let i = 2; remotes.includes(name); i++) name = `fr5a-${i}`;
			await run(['remote', 'add', name, url]);
		}
		await run(['config', JOIN, 'true']);
		await run(['config', `branch.${local}.remote`, name]);
		await run(['config', `branch.${local}.merge`, `refs/heads/${branch}`]);
	}

	/**
	 * First-run setup (`syncSetup`): an empty folder clones `url`; a folder with
	 * notes (or an empty remote) becomes a repo in place pointing at it, and the
	 * first pull merges the two histories (`JOIN`). A repo with no remote gets `url`
	 * as `origin`; one that syncs elsewhere is refused, or moves there (`replace`).
	 */
	async function connect(url: string, replace = false): Promise<void> {
		const inRepo = await run(['rev-parse', '--is-inside-work-tree'], true);
		if (inRepo.code === 0 && inRepo.stdout.trim() === 'true') {
			const current = await remoteUrl();
			if (current && current !== url) {
				if (!replace)
					throw new GitSyncError('git', `This notes folder already syncs with ${current}.`);
				return moveTo(url);
			}
			if (!current) await run(['remote', 'add', 'origin', url]);
			await run(['config', JOIN, 'true']);
			return;
		}
		// Check the URL and credentials before touching disk; learn the default branch.
		const branch = defaultBranch(
			(await run(['ls-remote', '--symref', url, 'HEAD'], false, true)).stdout
		);
		const local = (await fs.readdir(root).catch(() => [] as string[])).filter(
			(n) => n !== '.DS_Store'
		);
		if (local.length === 0 && branch) {
			await run(['clone', '--quiet', url, '.'], false, true);
			await commitTimesAfterClone();
			return;
		}
		await run(['init', '--quiet']);
		await run(['symbolic-ref', 'HEAD', `refs/heads/${branch ?? 'main'}`]);
		await run(['remote', 'add', 'origin', url]);
		await run(['config', JOIN, 'true']);
	}

	return { push, pull, resolve, abort, inMerge, remoteUrl, unsent, commitTimesAfterClone, connect };
}

export type GitSync = ReturnType<typeof createGitSync>;
