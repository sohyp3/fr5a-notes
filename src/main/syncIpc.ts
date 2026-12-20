import { basicAuth, createGitSync, GitSyncError } from './gitSync';
import {
	workspaceRevert,
	workspaceStash,
	workspaceStashApply,
	workspaceStashDrop,
	workspaceStashes
} from './gitStash';
import { readPolicy, writePolicy } from './syncPolicy';
import { addRepo, findNestedRepos, ignoreNested, listRepos, URL_RE, workspaceSync } from './repos';
import { createLock, LOCK_WAIT } from '../shared/lock';
import { connectRoot } from '../shared/multiSync';
import { Channels } from '../shared/types';
import type {
	ConflictFile,
	GitOpResponse,
	ResolveChoice,
	SyncResponse,
	SyncResult,
	SyncStatus
} from '../shared/types';

/**
 * IPC surface for git sync. Kept free of `electron` imports so tests can drive
 * the real handlers with a stand-in `ipcMain` against a temp repo.
 */

/** The subset of `ipcMain` used here. */
export interface IpcLike {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- mirrors ipcMain.handle
	handle(channel: string, listener: (event: unknown, ...args: any[]) => unknown): void;
}

export interface SyncIpcDeps {
	/** Current workspace root, or null when no folder is open. */
	getRoot(): string | null;
	/** Push an event to the main window's renderer. */
	emit(channel: string, ...args: unknown[]): void;
	/** A pull/push stopped on conflicts — open the conflict window. */
	openConflicts(files: ConflictFile[]): void;
	/** The merge was resolved or aborted — close the conflict window. */
	closeConflicts(): void;
	/** Move a note to the trash (reverting a note the last commit doesn't have). */
	trash(id: string): Promise<void>;
	/** The root repo's sync token (`syncSetup`), kept in secure storage; null = system credentials. */
	getToken(): string | null | Promise<string | null>;
	/** Save the token, or delete it with null. */
	setToken(token: string | null): void | Promise<void>;
}

/** Secret name of the root repo's sync token. */
export const SYNC_TOKEN = 'sync:token';

export function registerSyncHandlers(ipc: IpcLike, deps: SyncIpcDeps) {
	const lock = createLock();
	/** Files of the merge currently awaiting resolve/abort, if any. */
	let pending: ConflictFile[] | null = null;
	/** The running sync wrote notes from elsewhere; null = another operation, which always does. */
	let received: boolean | null = null;
	const onReceive = () => {
		received = true;
	};

	async function guarded(
		op: () => Promise<SyncResult | void>,
		wait = LOCK_WAIT
	): Promise<SyncResponse> {
		if (!deps.getRoot())
			return { ok: false, error: { code: 'no-workspace', message: 'No notes folder is open.' } };
		if (!(await lock.take(wait)))
			return { ok: false, error: { code: 'busy', message: 'A sync is already running.' } };
		received = null;
		try {
			const result = (await op()) ?? { status: 'ok' };
			if (result.status === 'conflict') {
				pending = result.files;
				deps.emit(Channels.syncConflict, result.files);
				deps.openConflicts(result.files);
			} else {
				const hadConflicts = pending !== null;
				pending = null;
				if (hadConflicts) deps.closeConflicts();
				if (received !== false) deps.emit(Channels.syncDone);
			}
			return { ok: true, result };
		} catch (err) {
			// Sending failed, but notes from elsewhere came in before that.
			if (received) deps.emit(Channels.syncDone);
			return {
				ok: false,
				error: {
					code: err instanceof GitSyncError ? err.code : 'git',
					message: err instanceof Error ? err.message : String(err)
				}
			};
		} finally {
			lock.release();
		}
	}

	// The token goes to git per command as a header, never into `.git/config`.
	const header = (token: string | null) => (token ? basicAuth(token) : null);
	const getAuthHeader = async () => header(await deps.getToken());

	// The root repo plus any nested repos (each with its own remote).
	const sync = () => workspaceSync(deps.getRoot()!, { getAuthHeader, onReceive });

	const resolve = (choices: ResolveChoice[]) =>
		guarded(async () => (await sync()).resolve(choices));
	const abort = () => guarded(async () => (await sync()).abort());

	// `quiet`: a background sync. It leaves a conflict for the user's own sync.
	ipc.handle(Channels.syncNow, (_e, quiet?: boolean) => {
		if (quiet && pending)
			return { ok: true, result: { status: 'blocked', paths: pending.map((f) => f.path) } };
		return guarded(async () => {
			received = false;
			const result = await (await sync()).sync({ quiet });
			return result.status === 'ok' ? { ...result, received } : result;
		}, 0);
	});
	ipc.handle(Channels.syncResolve, (_e, choices: ResolveChoice[]) => resolve(choices));
	ipc.handle(Channels.syncAbort, abort);
	ipc.handle(Channels.syncConflicts, () => pending ?? []);
	// Give a folder its own repo (clone into it, or init in place) and sync it once.
	ipc.handle(Channels.syncAddRepo, (_e, folder: string, url: string) =>
		guarded(() => addRepo(deps.getRoot()!, folder, url))
	);
	// First-run setup from a URL + token (the hosted vault): clone, or connect the
	// folder in place, then pull. A repo that already syncs elsewhere is refused, or
	// moves there (`replace`).
	ipc.handle(Channels.syncSetup, async (_e, url: string, token: string, replace?: boolean) => {
		const remote = String(url ?? '').trim();
		if (!URL_RE.test(remote))
			return {
				ok: false,
				error: { code: 'no-remote', message: 'Use an https:// or SSH clone URL.' }
			} satisfies SyncResponse;
		return guarded(async () => {
			const root = deps.getRoot()!;
			const repo = (trial?: string | null) =>
				createGitSync(root, {
					policy: () => readPolicy(root),
					getAuthHeader: trial === undefined ? getAuthHeader : () => header(trial)
				});
			await connectRoot(repo, deps.setToken, remote, String(token ?? '').trim(), replace);
			await ignoreNested(root, await findNestedRepos(root));
			return repo().pull();
		});
	});
	ipc.handle(Channels.syncStatus, async (): Promise<SyncStatus> => {
		const root = deps.getRoot();
		const git = root ? createGitSync(root) : null;
		return {
			remote: (await git?.remoteUrl()) ?? null,
			hasToken: !!(await deps.getToken()),
			unsent: (await git?.unsent()) ?? false
		};
	});
	ipc.handle(Channels.syncPolicyGet, () => {
		const root = deps.getRoot();
		return root ? readPolicy(root) : null;
	});
	ipc.handle(Channels.syncPolicySet, (_e, policy: unknown) => {
		const root = deps.getRoot();
		if (!root) throw new Error('No notes folder is open.');
		return writePolicy(root, policy);
	});
	ipc.handle(Channels.syncForgetToken, () => deps.setToken(null));
	// Stash / revert (Changes view): one git op at a time, sharing the sync lock.
	async function exclusive(
		op: (root: string, nested: string[]) => Promise<string[] | void>
	): Promise<GitOpResponse> {
		const root = deps.getRoot();
		if (!root) return { ok: false, error: 'No notes folder is open.' };
		if (!(await lock.take(LOCK_WAIT)))
			return { ok: false, error: 'A sync is running — try again in a moment.' };
		try {
			const conflicts = await op(root, await findNestedRepos(root));
			return conflicts?.length ? { ok: true, conflicts } : { ok: true };
		} catch (err) {
			return { ok: false, error: err instanceof Error ? err.message : String(err) };
		} finally {
			lock.release();
		}
	}

	ipc.handle(Channels.gitStashes, async () => {
		const root = deps.getRoot();
		return root ? workspaceStashes(root, await findNestedRepos(root)) : [];
	});
	ipc.handle(Channels.gitStash, (_e, paths: string[], message: string) =>
		exclusive((root, nested) => workspaceStash(root, nested, paths, message))
	);
	ipc.handle(Channels.gitStashApply, (_e, repo: string, id: string, drop: boolean) =>
		exclusive((root, nested) => workspaceStashApply(root, nested, repo, id, drop))
	);
	ipc.handle(Channels.gitStashDrop, (_e, repo: string, id: string) =>
		exclusive((root, nested) => workspaceStashDrop(root, nested, repo, id))
	);
	ipc.handle(Channels.gitRevert, (_e, paths: string[]) =>
		exclusive(async (root, nested) => {
			for (const id of await workspaceRevert(root, nested, paths)) await deps.trash(id);
		})
	);

	ipc.handle(Channels.syncRepos, () => {
		const root = deps.getRoot();
		return root ? listRepos(root) : [];
	});

	return {
		/** One sync at a time: a quitting app waits on it for the last one. */
		lock,
		/** Abort the pending merge if one is still open (conflict window closed via its frame). */
		async abortPending(): Promise<void> {
			if (pending) await abort();
		},
		/**
		 * Before another folder opens: let a running sync finish, undo a merge that waits for
		 * answers (like Cancel), then keep syncs out until the returned function is called.
		 */
		async hold(): Promise<() => void> {
			await lock.take();
			if (pending) {
				lock.release();
				await abort();
				await lock.take();
			}
			if (pending) deps.closeConflicts();
			pending = null;
			return () => lock.release();
		}
	};
}
