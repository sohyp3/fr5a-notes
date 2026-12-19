import { describe, expect, it } from 'vitest';
import { connectRoot, createMultiSync, withNestedIgnored, type RepoSync } from './multiSync';
import type { SyncErrorCode, SyncResult } from './types';

class E extends Error {
	constructor(
		readonly code: SyncErrorCode,
		msg: string
	) {
		super(msg);
	}
}

function repo(over: Partial<RepoSync> = {}, log: string[] = [], name = ''): RepoSync {
	const ok = async (): Promise<SyncResult> => ({ status: 'ok' });
	return {
		pull: async () => (log.push(`pull ${name}`), ok()),
		push: async () => (log.push(`push ${name}`), ok()),
		resolve: ok,
		abort: async () => {},
		inMerge: async () => false,
		...over
	};
}

describe('createMultiSync', () => {
	it('syncs every repo in order', async () => {
		const log: string[] = [];
		const m = createMultiSync(
			[
				{ rel: '', sync: repo({}, log, 'root') },
				{ rel: 'private', sync: repo({}, log, 'private') }
			],
			(c, msg) => new E(c, msg)
		);
		expect(await m.sync()).toEqual({ status: 'ok', sent: false });
		expect(log).toEqual(['push root', 'push private']);
	});

	it('skips repos without a remote, but fails when none synced', async () => {
		const noRemote = repo({ push: async () => Promise.reject(new E('no-remote', 'none')) });
		const m = createMultiSync(
			[
				{ rel: '', sync: noRemote },
				{ rel: 'private', sync: repo() }
			],
			(c, msg) => new E(c, msg)
		);
		expect(await m.sync()).toEqual({ status: 'ok', sent: false });
		const only = createMultiSync([{ rel: '', sync: noRemote }], (c, msg) => new E(c, msg));
		await expect(only.sync()).rejects.toMatchObject({ code: 'no-remote' });
	});

	it('names the repo in hard errors', async () => {
		const m = createMultiSync(
			[
				{ rel: '', sync: repo() },
				{
					rel: 'private',
					sync: repo({ push: async () => Promise.reject(new E('auth', 'denied')) })
				}
			],
			(c, msg) => new E(c, msg)
		);
		await expect(m.sync()).rejects.toMatchObject({ code: 'auth', message: 'private: denied' });
	});

	it('prefixes conflicts and routes resolve to the merging repo', async () => {
		let resolved: unknown = null;
		const conflicted = repo({
			push: async () => ({ status: 'conflict', files: [{ path: 'a.md', mine: '1', theirs: '2' }] }),
			inMerge: async () => true,
			resolve: async (c) => ((resolved = c), { status: 'ok' })
		});
		const log: string[] = [];
		const m = createMultiSync(
			[
				{ rel: 'private', sync: conflicted },
				{ rel: '', sync: repo({}, log, 'root') }
			],
			(c, msg) => new E(c, msg)
		);
		expect(await m.sync()).toEqual({
			status: 'conflict',
			files: [{ path: 'private/a.md', mine: '1', theirs: '2' }]
		});
		expect(log).toEqual([]); // stopped at the conflict
		await m.resolve([{ path: 'private/a.md', pick: 'mine' }]);
		expect(resolved).toEqual([{ path: 'a.md', pick: 'mine' }]);
	});

	it('a background sync goes on past a conflict and names every one at the end', async () => {
		const log: string[] = [];
		const stuck = (path: string) =>
			repo({
				push: async (o) => (log.push(`quiet ${o?.quiet}`), { status: 'blocked', paths: [path] })
			});
		const m = createMultiSync(
			[
				{ rel: 'private', sync: stuck('a.md') },
				{ rel: 'work', sync: repo({}, log, 'work') },
				{ rel: '', sync: stuck('b.md') }
			],
			(c, msg) => new E(c, msg)
		);
		expect(await m.sync({ quiet: true })).toEqual({
			status: 'blocked',
			paths: ['private/a.md', 'b.md']
		});
		expect(log).toEqual(['quiet true', 'push work', 'quiet true']);
	});

	it('says so when any repo sent something', async () => {
		const sent = repo({ push: async () => ({ status: 'ok', sent: true }) });
		const m = createMultiSync(
			[
				{ rel: 'private', sync: sent },
				{ rel: '', sync: repo() }
			],
			(c, msg) => new E(c, msg)
		);
		expect(await m.sync()).toEqual({ status: 'ok', sent: true });
	});
});

describe('connectRoot', () => {
	/** A root repo that syncs with `at`, whose servers take one token each. */
	function root(at: string | null, saved: string | null) {
		const tokens: Record<string, string> = { 'https://old': 'old', 'https://new': 'new' };
		const state = { at, saved, seen: [] as string[] };
		const git = (trial?: string | null) => ({
			remoteUrl: async () => state.at,
			async connect(url: string, replace?: boolean) {
				const token = trial === undefined ? state.saved : trial;
				state.seen.push(`${url} ${token}`);
				if (state.at && state.at !== url && !replace) throw new Error('already syncs');
				if (token !== tokens[url]) throw new Error('auth');
				state.at = url;
			}
		});
		const connect = (url: string, token: string, replace?: boolean) =>
			connectRoot(git, (t) => void (state.saved = t), url, token, replace);
		return { state, connect };
	}

	it('saves the token of a first server, and keeps it when none is given', async () => {
		const { state, connect } = root(null, null);
		await connect('https://old', 'old');
		await connect('https://old', '');
		expect(state).toMatchObject({ at: 'https://old', saved: 'old' });
	});

	it('moves with the new token; the old one never goes to the new server', async () => {
		const { state, connect } = root('https://old', 'old');
		await connect('https://new', 'new', true);
		expect(state).toEqual({ at: 'https://new', saved: 'new', seen: ['https://new new'] });
	});

	it('keeps the old server and its token when the new one refuses', async () => {
		const { state, connect } = root('https://old', 'old');
		await expect(connect('https://new', 'wrong', true)).rejects.toThrow('auth');
		await expect(connect('https://new', 'new')).rejects.toThrow('already syncs');
		expect(state).toMatchObject({ at: 'https://old', saved: 'old' });
	});
});

describe('withNestedIgnored', () => {
	it('adds anchored entries once', () => {
		const once = withNestedIgnored('node_modules\n', ['private', '.fr5a']);
		expect(once).toBe(
			'node_modules\n\n# fr5a: nested sync repos (they push to their own remotes)\n/private/\n/.fr5a/\n'
		);
		expect(withNestedIgnored(once!, ['private', '.fr5a'])).toBeNull();
		expect(withNestedIgnored('', ['x'])).toBe(
			'# fr5a: nested sync repos (they push to their own remotes)\n/x/\n'
		);
	});
});

describe('nested repo layout', () => {
	it('plans .gitignore entries per parent repo and orders deepest first', async () => {
		const { nestedIgnores, syncOrder, isReadOnlyRepo } = await import('./multiSync');
		expect(nestedIgnores(['private', '.fr5a', '.fr5a/skills/pack'])).toEqual([
			{ repo: '', entries: ['private', '.fr5a'] },
			{ repo: '.fr5a', entries: ['skills/pack'] }
		]);
		expect(syncOrder(['', 'private', '.fr5a/skills/pack', '.fr5a'])).toEqual([
			'.fr5a/skills/pack',
			'.fr5a',
			'private',
			''
		]);
		expect(isReadOnlyRepo('.fr5a/skills/pack')).toBe(true);
		expect(isReadOnlyRepo('.fr5a')).toBe(false);
	});

	it('pulls instead of pushing read-only repos', async () => {
		const log: string[] = [];
		const m = createMultiSync(
			[{ rel: '.fr5a/skills/p', sync: repo({}, log, 'pack'), readOnly: true }],
			(c, msg) => new E(c, msg)
		);
		await m.sync();
		expect(log).toEqual(['pull pack']);
	});
});
