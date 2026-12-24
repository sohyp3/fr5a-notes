import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authEnv, basicAuth, createGitSync, GitSyncError } from './gitSync';
import { workspaceChanges } from './gitChanges';
import { workspaceSync } from './repos';
import { readPolicy, writePolicy } from './syncPolicy';
import type { SyncPolicy } from '../shared/syncPolicy';

// Integration tests: a temp bare repo acting as the remote, and two clones (A, B)
// acting as two machines syncing the same notes folder.

let tmp: string;
let bare: string;
let a: string;
let b: string;
let n = 0;

function git(cwd: string, ...args: string[]): string {
	return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
const write = (dir: string, file: string, body: string) =>
	fs.writeFileSync(path.join(dir, file), body, 'utf8');
const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), 'utf8');
const head = (dir: string) => git(dir, 'rev-parse', 'HEAD').trim();
const status = (dir: string) => git(dir, 'status', '--porcelain');
const mergeHead = (dir: string) => fs.existsSync(path.join(dir, '.git', 'MERGE_HEAD'));
const OLD = Date.UTC(2020, 0, 1);
const mtime = (dir: string, file: string) => fs.statSync(path.join(dir, file)).mtimeMs;
/** Backdate a file, as if last edited long ago. */
const age = (dir: string, file: string, ms = OLD) =>
	fs.utimesSync(path.join(dir, file), ms / 1000, ms / 1000);
/** Commit everything with a fixed author date (epoch seconds) and push it. */
function pushAt(dir: string, seconds: number): void {
	const env = { ...process.env, GIT_AUTHOR_DATE: `@${seconds} +0000` };
	execFileSync('git', ['add', '-A'], { cwd: dir });
	execFileSync('git', ['commit', '--quiet', '-m', 'dated'], { cwd: dir, env });
	git(dir, 'push', '--quiet');
}

function clone(name: string): string {
	const dir = path.join(tmp, name);
	git(tmp, 'clone', '--quiet', bare, dir);
	git(dir, 'config', 'user.name', name);
	git(dir, 'config', 'user.email', `${name}@test`);
	return dir;
}

beforeAll(() => {
	tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fr5a-sync-'));
	// Isolate from the developer's global git config (signing, hooks, aliases…).
	const gitconfig = path.join(tmp, 'gitconfig');
	fs.writeFileSync(gitconfig, '[init]\n\tdefaultBranch = main\n');
	process.env.GIT_CONFIG_GLOBAL = gitconfig;
	process.env.GIT_CONFIG_NOSYSTEM = '1';
});

afterAll(() => {
	fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
	// Fresh remote + two clones per test, seeded with one shared note.
	n++;
	bare = path.join(tmp, `remote${n}.git`);
	git(tmp, 'init', '--quiet', '--bare', bare);
	const seed = clone(`seed${n}`);
	write(seed, 'note.md', '# Note\n\nline one\nline two\nline three\n');
	git(seed, 'add', '-A');
	git(seed, 'commit', '--quiet', '-m', 'seed');
	git(seed, 'push', '--quiet', '-u', 'origin', 'main');
	a = clone(`a${n}`);
	b = clone(`b${n}`);
});

/** Make A and B both change the same line of note.md; A pushes first. */
async function makeConflict(): Promise<void> {
	write(a, 'note.md', '# Note\n\nline one\nline two FROM A\nline three\n');
	await createGitSync(a).push();
	write(b, 'note.md', '# Note\n\nline one\nline two FROM B\nline three\n');
}

describe('gitSync', () => {
	it('syncs hidden maps, assets and saved chats but not device-only AI sessions', async () => {
		for (const dir of ['.fr5a/maps', '.fr5a/assets', '.fr5a/chats', '.fr5a/sessions/device'])
			fs.mkdirSync(path.join(a, dir), { recursive: true });
		write(a, '.fr5a/maps/Plan.canvas', '{"nodes":[],"edges":[]}');
		fs.writeFileSync(path.join(a, '.fr5a/assets/photo.png'), Buffer.from([1, 2, 3]));
		write(a, '.fr5a/chats/Talk.md', '# Talk');
		write(a, '.fr5a/sessions/.gitignore', 'device/\n');
		write(a, '.fr5a/sessions/device/private.md', '# Private');
		await createGitSync(a).push();
		await createGitSync(b).pull();
		expect(read(b, '.fr5a/maps/Plan.canvas')).toContain('nodes');
		expect(fs.readFileSync(path.join(b, '.fr5a/assets/photo.png'))).toEqual(Buffer.from([1, 2, 3]));
		expect(read(b, '.fr5a/chats/Talk.md')).toBe('# Talk');
		expect(fs.existsSync(path.join(b, '.fr5a/sessions/device/private.md'))).toBe(false);
		write(a, '.fr5a/maps/Plan.canvas', '{"nodes":[{"id":"new"}],"edges":[]}');
		fs.renameSync(path.join(a, '.fr5a/chats/Talk.md'), path.join(a, '.fr5a/chats/Renamed.md'));
		await createGitSync(a).push();
		await createGitSync(b).pull();
		expect(read(b, '.fr5a/maps/Plan.canvas')).toContain('new');
		expect(fs.existsSync(path.join(b, '.fr5a/chats/Talk.md'))).toBe(false);
		expect(read(b, '.fr5a/chats/Renamed.md')).toBe('# Talk');
		fs.rmSync(path.join(a, '.fr5a/maps/Plan.canvas'));
		await createGitSync(a).push();
		await createGitSync(b).pull();
		expect(fs.existsSync(path.join(b, '.fr5a/maps/Plan.canvas'))).toBe(false);
	});
	it('push commits all changes as "sync: <timestamp>" and pushes them', async () => {
		write(a, 'new.md', '# New\n');
		write(a, 'note.md', read(a, 'note.md') + 'more\n');
		expect(await createGitSync(a).push()).toEqual({ status: 'ok', sent: true });

		const subject = git(bare, 'log', '-1', '--format=%s', 'main').trim();
		expect(subject).toMatch(/^sync: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
		expect(git(bare, 'rev-parse', 'main').trim()).toBe(head(a));
		expect(git(bare, 'show', 'main:new.md')).toBe('# New\n');
		expect(status(a)).toBe('');
	});

	it('push sends the notes as they are now: earlier pulled states never leave', async () => {
		const sync = createGitSync(a);
		write(a, 'secret.md', 'my password is hunter2\n');
		await sync.pull(); // commits the plain text locally
		write(b, 'other.md', '# From B\n');
		await createGitSync(b).push(); // the remote moves meanwhile
		write(a, 'secret.md', '-----BEGIN PGP MESSAGE-----\nciphertext\n-----END PGP MESSAGE-----\n');
		await sync.pull(); // merges B's commit
		expect(await sync.push()).toEqual({ status: 'ok', sent: true });

		// One new commit on top of B's, holding the encrypted state only.
		expect(git(bare, 'log', '--format=%s', 'main').trim().split('\n')).toHaveLength(3);
		expect(git(bare, 'rev-list', '--parents', '-n', '1', 'main').trim().split(' ')).toHaveLength(2);
		expect(git(bare, 'show', 'main:secret.md')).toContain('ciphertext');
		expect(git(bare, 'show', 'main:other.md')).toBe('# From B\n');
		expect(git(bare, 'log', '-p', 'main')).not.toContain('hunter2');
		expect(head(a)).toBe(git(bare, 'rev-parse', 'main').trim());
	});

	it('keeps commits made by hand as they are', async () => {
		write(a, 'x.md', 'x\n');
		git(a, 'add', '-A');
		git(a, 'commit', '--quiet', '-m', 'my own commit');
		write(a, 'y.md', 'y\n');
		await createGitSync(a).push();
		expect(git(bare, 'log', '--format=%s', 'main')).toContain('my own commit');
	});

	it('push with nothing new sends nothing', async () => {
		expect(await createGitSync(a).push()).toEqual({ status: 'ok', sent: false });
	});

	it('pull fast-forwards when only the remote moved', async () => {
		write(a, 'from-a.md', 'hello from A\n');
		await createGitSync(a).push();

		expect(await createGitSync(b).pull()).toEqual({ status: 'ok' });
		expect(head(b)).toBe(head(a)); // fast-forward: no merge commit
		expect(read(b, 'from-a.md')).toBe('hello from A\n');
		expect(status(b)).toBe('');
	});

	it('pull auto-merges edits to different files', async () => {
		write(a, 'a.md', 'A side\n');
		await createGitSync(a).push();
		write(b, 'b.md', 'B side\n');
		git(b, 'add', '-A');
		git(b, 'commit', '--quiet', '-m', 'b local');

		expect(await createGitSync(b).pull()).toEqual({ status: 'ok' });
		expect(read(b, 'a.md')).toBe('A side\n');
		expect(read(b, 'b.md')).toBe('B side\n');
		expect(git(b, 'rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ')).toHaveLength(3);
		expect(git(b, 'log', '--format=%s').split('\n')).not.toContain(expect.stringMatching(/rebase/));
		expect(mergeHead(b)).toBe(false);
		expect(status(b)).toBe('');

		// And B can push the merge back; A then sees both files.
		expect(await createGitSync(b).push()).toEqual({ status: 'ok', sent: true });
		expect(await createGitSync(a).pull()).toEqual({ status: 'ok' });
		expect(read(a, 'b.md')).toBe('B side\n');
	});

	it('a pull deletes what the remote deleted, through a conflicted merge too', async () => {
		fs.mkdirSync(path.join(a, 'dir'));
		write(a, 'dir/x.md', '# X\n');
		write(a, 'gone.md', '# Gone\n');
		await createGitSync(a).push();
		await createGitSync(b).pull();
		fs.rmSync(path.join(a, 'dir'), { recursive: true });
		fs.rmSync(path.join(a, 'gone.md'));
		await makeConflict();
		const sync = createGitSync(b);
		expect((await sync.pull()).status).toBe('conflict');
		expect(fs.existsSync(path.join(b, 'gone.md'))).toBe(false);
		expect(fs.existsSync(path.join(b, 'dir'))).toBe(false);
		await sync.resolve([{ path: 'note.md', pick: 'mine' }]);
		expect(await sync.push()).toEqual({ status: 'ok', sent: true });
		expect(git(bare, 'ls-tree', '-r', '--name-only', 'main').trim()).toBe('note.md');
	});

	it('a same-line edit returns a conflict list with mine and theirs', async () => {
		await makeConflict();
		const result = await createGitSync(b).pull();

		expect(result).toEqual({
			status: 'conflict',
			files: [
				{
					path: 'note.md',
					mine: '# Note\n\nline one\nline two FROM B\nline three\n',
					theirs: '# Note\n\nline one\nline two FROM A\nline three\n'
				}
			]
		});
		expect(mergeHead(b)).toBe(true);
	});

	it('push stops at a conflict without pushing', async () => {
		await makeConflict();
		const remoteBefore = git(bare, 'rev-parse', 'main').trim();
		const result = await createGitSync(b).push();
		expect(result.status).toBe('conflict');
		expect(git(bare, 'rev-parse', 'main').trim()).toBe(remoteBefore);
	});

	it('resolve with "mine" keeps the local version and completes the merge', async () => {
		await makeConflict();
		const sync = createGitSync(b);
		await sync.pull();

		expect(await sync.resolve([{ path: 'note.md', pick: 'mine' }])).toEqual({ status: 'ok' });
		expect(read(b, 'note.md')).toBe('# Note\n\nline one\nline two FROM B\nline three\n');
		expect(mergeHead(b)).toBe(false);
		expect(status(b)).toBe('');
		expect(git(b, 'rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ')).toHaveLength(3);

		expect(await sync.push()).toEqual({ status: 'ok', sent: true });
		expect(await createGitSync(a).pull()).toEqual({ status: 'ok' });
		expect(read(a, 'note.md')).toBe('# Note\n\nline one\nline two FROM B\nline three\n');
	});

	it('resolve with "theirs" takes the remote version', async () => {
		await makeConflict();
		const sync = createGitSync(b);
		await sync.pull();

		expect(await sync.resolve([{ path: 'note.md', pick: 'theirs' }])).toEqual({ status: 'ok' });
		expect(read(b, 'note.md')).toBe('# Note\n\nline one\nline two FROM A\nline three\n');
		expect(mergeHead(b)).toBe(false);
		expect(status(b)).toBe('');
	});

	it('resolve with a manual edit writes exactly that content', async () => {
		await makeConflict();
		const sync = createGitSync(b);
		const result = await sync.pull();
		expect(result.status).toBe('conflict');

		const manual = '# Note\n\nline one\nline two FROM A and B\nline three\n';
		expect(await sync.resolve([{ path: 'note.md', content: manual }])).toEqual({ status: 'ok' });
		expect(read(b, 'note.md')).toBe(manual);
		expect(git(b, 'show', 'HEAD:note.md')).toBe(manual);
		expect(mergeHead(b)).toBe(false);
		expect(status(b)).toBe('');
	});

	it('resolve rejects paths that are not conflicted', async () => {
		await makeConflict();
		const sync = createGitSync(b);
		await sync.pull();
		await expect(sync.resolve([{ path: '../escape.md', content: 'x' }])).rejects.toBeInstanceOf(
			GitSyncError
		);
		expect(mergeHead(b)).toBe(true);
	});

	it('abort restores the pre-pull state', async () => {
		await makeConflict();
		git(b, 'add', '-A');
		git(b, 'commit', '--quiet', '-m', 'b local');
		const before = head(b);
		const contentBefore = read(b, 'note.md');

		const sync = createGitSync(b);
		expect((await sync.pull()).status).toBe('conflict');

		await sync.abort();
		expect(head(b)).toBe(before);
		expect(read(b, 'note.md')).toBe(contentBefore);
		expect(mergeHead(b)).toBe(false);
		expect(status(b)).toBe('');
	});

	it('keeps note times across a pull; notes new here get their commit time', async () => {
		age(b, 'note.md');
		write(a, 'note.md', read(a, 'note.md') + 'from A\n');
		write(a, 'from-a.md', '# From A\n');
		pushAt(a, 1600000000);
		write(b, 'b-only.md', '# B\n'); // a local commit too: a real merge
		expect(await createGitSync(b).pull()).toEqual({ status: 'ok' });

		expect(read(b, 'note.md')).toContain('from A');
		expect(mtime(b, 'note.md')).toBe(OLD);
		expect(mtime(b, 'from-a.md')).toBe(1600000000 * 1000);
		expect(status(b)).toBe('');
	});

	it('keeps note times through a conflicted pull and its resolve', async () => {
		write(a, 'from-a.md', '# From A\n');
		await makeConflict();
		age(b, 'note.md');
		const sync = createGitSync(b);
		expect((await sync.pull()).status).toBe('conflict');
		expect(mtime(b, 'from-a.md')).toBe(
			Number(git(b, 'log', '-1', '--format=%at', 'origin/main')) * 1000
		);
		expect(await sync.resolve([{ path: 'note.md', pick: 'theirs' }])).toEqual({ status: 'ok' });
		expect(read(b, 'note.md')).toContain('FROM A');
		expect(mtime(b, 'note.md')).toBe(OLD);
	});

	it('keeps note times through an abort', async () => {
		await makeConflict();
		age(b, 'note.md');
		const sync = createGitSync(b);
		expect((await sync.pull()).status).toBe('conflict');
		await sync.abort();
		expect(read(b, 'note.md')).toContain('FROM B');
		expect(mtime(b, 'note.md')).toBe(OLD);
	});

	it("dates a fresh clone by each file's last commit", async () => {
		write(a, 'later.md', '# Later\n');
		pushAt(a, 1600000000);
		const c = clone(`c${n}`);
		await createGitSync(c).commitTimesAfterClone();
		expect(mtime(c, 'later.md')).toBe(1600000000 * 1000);
		expect(mtime(c, 'note.md')).toBe(
			Number(git(c, 'log', '-1', '--format=%at', '--', 'note.md')) * 1000
		);
	});

	it('pull with uncommitted edits loses nothing', async () => {
		write(a, 'note.md', '# Note\n\nline one\nline two\nline three\nappended by A\n');
		write(a, 'a-only.md', 'A\n');
		await createGitSync(a).push();

		// B: an uncommitted edit to a tracked file, plus a brand new untracked file.
		write(b, 'note.md', '# Note edited by B\n\nline one\nline two\nline three\n');
		write(b, 'draft.md', 'unsaved B draft\n');

		expect(await createGitSync(b).pull()).toEqual({ status: 'ok' });
		expect(read(b, 'note.md')).toBe(
			'# Note edited by B\n\nline one\nline two\nline three\nappended by A\n'
		);
		expect(read(b, 'draft.md')).toBe('unsaved B draft\n');
		expect(read(b, 'a-only.md')).toBe('A\n');
		expect(git(b, 'log', '--format=%s')).toMatch(/^sync: /m);
		expect(status(b)).toBe('');
	});

	it('uncommitted edits that conflict are still preserved as "mine" and survive abort', async () => {
		await makeConflict(); // B's edit is uncommitted here
		const sync = createGitSync(b);
		const result = await sync.pull();
		expect(result).toMatchObject({
			status: 'conflict',
			files: [{ path: 'note.md', mine: '# Note\n\nline one\nline two FROM B\nline three\n' }]
		});
		await sync.abort();
		expect(read(b, 'note.md')).toBe('# Note\n\nline one\nline two FROM B\nline three\n');
		expect(status(b)).toBe('');
	});

	it('reports no-remote when the repo has no remote', async () => {
		const solo = path.join(tmp, `solo${n}`);
		git(tmp, 'init', '--quiet', solo);
		await expect(createGitSync(solo).pull()).rejects.toMatchObject({ code: 'no-remote' });
	});
});

describe('auth header env', () => {
	it('adds http.extraHeader as the first config entry', () => {
		expect(authEnv(basicAuth('tok'), {})).toEqual({
			GIT_CONFIG_COUNT: '1',
			GIT_CONFIG_KEY_0: 'http.extraHeader',
			GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from('x-access-token:tok').toString('base64')}`
		});
	});

	it('appends after config entries already in the env', () => {
		const env = authEnv('Basic abc', {
			GIT_CONFIG_COUNT: '2',
			GIT_CONFIG_KEY_0: 'a.b',
			GIT_CONFIG_VALUE_0: '1',
			GIT_CONFIG_KEY_1: 'c.d',
			GIT_CONFIG_VALUE_1: '2'
		});
		expect(env).toEqual({
			GIT_CONFIG_COUNT: '3',
			GIT_CONFIG_KEY_2: 'http.extraHeader',
			GIT_CONFIG_VALUE_2: 'Authorization: Basic abc'
		});
	});

	it('leaves remote commands alone without a token (system credentials)', async () => {
		const sync = createGitSync(a, { getAuthHeader: () => null });
		write(a, 'x.md', '# X\n');
		expect(await sync.push()).toEqual({ status: 'ok', sent: true });
	});
});

describe('with a sync policy', () => {
	const policy = (
		fallback: 'ai' | 'private',
		folders: Record<string, 'ai' | 'private' | 'device'> = {}
	): SyncPolicy => ({ schema: 1, default: fallback, folders });
	const sync = (dir: string, p: SyncPolicy | null) => createGitSync(dir, { policy: async () => p });
	const remoteFiles = () =>
		git(tmp, '--git-dir', bare, 'ls-tree', '-r', '-z', '--name-only', 'main')
			.split('\0')
			.filter(Boolean)
			.sort();
	/** Every path any commit on the remote ever had. */
	const everSent = () =>
		git(tmp, '--git-dir', bare, 'log', '-m', '--format=', '--name-only', '-z', 'main');
	const put = (dir: string, file: string, body: string) => {
		fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
		write(dir, file, body);
	};

	it('never sends what is not for git, whatever the name', async () => {
		const p = policy('ai', { Health: 'private', 'Health/Shared': 'ai', صحة: 'device' });
		const secret = ['Health/a b.md', 'Health/-x.md', 'Health/*.md', 'Health/"q".md', 'صحة/سر.md'];
		for (const f of [...secret, '.fr5a_trash/Health/old.md', '.fr5a/maps/m.canvas'])
			put(a, f, 'SECRET');
		for (const f of ['Health/Shared/ok.md', 'ملاحظة.md', '-dash.md', 'star*.md']) put(a, f, 'ok');
		expect(await sync(a, p).push()).toEqual({ status: 'ok', sent: true });
		expect(remoteFiles()).toEqual(
			['-dash.md', 'Health/Shared/ok.md', 'note.md', 'star*.md', 'ملاحظة.md'].sort()
		);
		for (const f of secret) expect(read(a, f)).toBe('SECRET');
		expect(await sync(a, p).push()).toEqual({ status: 'ok', sent: false });
	});

	it('sends only the folders it may when the rest is private', async () => {
		put(a, 'Work/x.md', 'x');
		put(a, 'diary.md', 'd');
		await sync(a, policy('private', { Work: 'ai', 'note.md': 'ai' })).push();
		expect(remoteFiles()).toEqual(['Work/x.md', 'note.md']);
	});

	it('a folder that turns private leaves the remote and stays on every device', async () => {
		put(a, 'Health/a.md', 'one');
		await sync(a, null).push();
		await sync(b, null).pull();
		const p = policy('ai', { Health: 'private' });
		write(a, 'Health/a.md', 'two, private now');
		await sync(a, p).push();
		expect(remoteFiles()).toEqual(['note.md']);
		expect(await sync(b, p).push()).toMatchObject({ status: 'ok' });
		expect(read(a, 'Health/a.md')).toBe('two, private now');
		expect(read(b, 'Health/a.md')).toBe('one');
		expect(remoteFiles()).toEqual(['note.md']);
		expect(git(tmp, '--git-dir', bare, 'log', '-p', 'main')).not.toContain('two, private now');
	});

	it('an edit the other device sent before it knew is no conflict and changes nothing here', async () => {
		put(a, 'Health/a.md', 'one\n');
		await sync(a, null).push();
		await sync(b, null).pull();
		write(a, 'Health/a.md', 'late edit\n');
		put(a, 'Health/new.md', 'new\n');
		write(a, 'note.md', 'from A\n');
		await sync(a, null).push();
		write(b, 'Health/a.md', 'mine\n');
		put(b, 'Health/new.md', 'mine too\n');
		const p = policy('ai', { Health: 'private' });
		expect(await sync(b, p).push({ quiet: true })).toEqual({ status: 'ok', sent: true });
		expect(read(b, 'Health/a.md')).toBe('mine\n');
		expect(read(b, 'Health/new.md')).toBe('mine too\n');
		expect(read(b, 'note.md')).toBe('from A\n');
		expect(remoteFiles()).toEqual(['note.md']);
		expect(status(b)).toBe('?? Health/\n');
	});

	it('what was committed but not sent before the folder turned private never leaves', async () => {
		put(a, 'Health/a.md', 'SECRET');
		await sync(a, null).pull(); // commits it
		write(a, 'note.md', 'x');
		await sync(a, policy('ai', { Health: 'private' })).push();
		expect(everSent()).not.toContain('Health');
	});

	it('refuses a commit made by hand that holds a private file', async () => {
		put(a, 'Health/a.md', 'SECRET');
		git(a, 'add', '-A');
		git(a, 'commit', '--quiet', '-m', 'by hand');
		const before = git(tmp, '--git-dir', bare, 'rev-parse', 'main');
		await expect(sync(a, policy('ai', { Health: 'private' })).push()).rejects.toThrow(
			'"Health/a.md" is private and was not sent.'
		);
		expect(git(tmp, '--git-dir', bare, 'rev-parse', 'main')).toBe(before);
		expect(read(a, 'Health/a.md')).toBe('SECRET');
	});

	it('without a policy, only the private folder of the app stays here', async () => {
		put(a, '.fr5a/private/chats/x.json', 'SECRET');
		put(a, '.fr5a/maps/x.canvas', '{}');
		put(a, 'Health/a.md', 'x');
		expect(await sync(a, null).push()).toEqual({ status: 'ok', sent: true });
		expect(remoteFiles()).toEqual(['.fr5a/maps/x.canvas', 'Health/a.md', 'note.md']);
		expect(everSent()).not.toContain('private');
		expect(read(a, '.fr5a/private/chats/x.json')).toBe('SECRET');
		expect(await sync(a, null).push()).toEqual({ status: 'ok', sent: false });
		git(a, 'add', '-A');
		git(a, 'commit', '--quiet', '-m', 'by hand');
		await expect(sync(a, null).push()).rejects.toThrow('is private and was not sent.');
	});

	it('a folder opened to AI again is sent', async () => {
		put(a, 'Health/a.md', 'x');
		await sync(a, policy('ai', { Health: 'private' })).push();
		await sync(a, policy('ai')).push();
		expect(remoteFiles()).toContain('Health/a.md');
	});

	it('is kept in the git dir; a damaged one stops every sync', async () => {
		const p = policy('ai', { Health: 'private' });
		expect(await readPolicy(a)).toBeNull();
		await writePolicy(a, p);
		expect(await readPolicy(a)).toEqual(p);
		expect(status(a)).toBe('');
		await expect(writePolicy(a, { schema: 9 })).rejects.toThrow('Not a valid sync policy.');
		put(a, 'Health/a.md', 'x');
		expect((await workspaceChanges(a, []))?.map((c) => c.path)).toEqual([]);
		await (await workspaceSync(a)).sync();
		expect(remoteFiles()).toEqual(['note.md']);
		fs.writeFileSync(path.join(a, '.git/fr5a-policy.json'), '{"schema":1');
		await expect((await workspaceSync(a)).sync()).rejects.toThrow(
			'The sync settings of this folder are damaged.'
		);
		expect(remoteFiles()).toEqual(['note.md']);
		await writePolicy(a, null);
		expect(await readPolicy(a)).toBeNull();
	});
});

describe('a history that starts again', () => {
	const all: SyncPolicy = { schema: 1, default: 'private', folders: {}, all: true };
	const AGENT = '.fr5a/agent/agent.yaml';
	const BEFORE = 'refs/fr5a/before-private';
	const sync = (dir: string) => createGitSync(dir, { policy: async () => all });
	const put = (dir: string, file: string, body: string) => {
		fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
		write(dir, file, body);
	};
	const notes = Array.from({ length: 20 }, (_, i) => `Folder ${i % 3}/ملاحظة ${i}.md`);
	const snapshot = () => notes.map((f) => [f, read(a, f), mtime(a, f)]);
	const ever = (dir: string, ...refs: string[]) =>
		git(dir, 'log', '-m', '--format=', '--name-only', '-z', ...refs);
	const refs = (dir: string) => git(dir, 'for-each-ref', BEFORE, `${BEFORE}*`);

	/** A bare repo with only the agent's settings, as the server makes it. */
	function freshRemote(at: string): void {
		const src = path.join(tmp, `fresh-src${n}`);
		git(tmp, 'init', '--quiet', src);
		put(src, AGENT, 'server\n');
		put(src, '.gitignore', '.fr5a_trash/\n');
		git(src, 'add', '-A');
		// Its own message: two made in the same second would else be the same commit.
		const message = `fresh ${crypto.randomUUID()}`;
		git(src, '-c', 'user.name=s', '-c', 'user.email=s@test', 'commit', '--quiet', '-m', message);
		fs.rmSync(at, { recursive: true, force: true });
		git(tmp, 'clone', '--quiet', '--bare', src, at);
	}

	beforeEach(() => {
		for (let c = 0; c < 5; c++) {
			for (const f of notes.slice(c * 4, c * 4 + 4)) put(a, f, `text ${f}\n`);
			if (c === 0) put(a, AGENT, 'old\n');
			git(a, 'add', '-A');
			git(a, 'commit', '--quiet', '-m', `sync: ${c}`);
		}
		git(a, 'push', '--quiet');
		for (const f of notes) age(a, f);
	});

	it('leaves the notes on disk, the remote without any, the old history here', async () => {
		freshRemote(bare);
		const old = head(a);
		write(a, notes[3], 'not in git yet\n');
		write(a, AGENT, 'edited here\n');
		const before = snapshot();
		expect(await sync(a).pull()).toEqual({ status: 'ok' });
		expect(await sync(a).push()).toMatchObject({ status: 'ok' });
		expect(snapshot()).toEqual(before);
		expect(read(a, 'note.md')).toContain('line one');
		expect(read(a, AGENT)).toBe('server\n');
		expect([...new Set(ever(bare, '--all').split('\0').filter(Boolean))].sort()).toEqual([
			AGENT,
			'.gitignore'
		]);
		for (const f of notes) expect(ever(a, BEFORE)).toContain(f);
		// What the server's copy replaced on disk is kept with it.
		expect(git(a, 'show', `${BEFORE}:${AGENT}`)).toBe('edited here\n');
		expect(git(a, 'rev-parse', `${BEFORE}~1`).trim()).toBe(old);

		// Once: a second pull changes nothing, and the settings sync as before.
		const now = [head(a), refs(a), mtime(a, AGENT)];
		expect(await sync(a).pull()).toEqual({ status: 'ok' });
		expect([head(a), refs(a), mtime(a, AGENT)]).toEqual(now);
		write(a, AGENT, 'changed\n');
		expect(await sync(a).push()).toEqual({ status: 'ok', sent: true });
		expect(git(bare, 'show', `main:${AGENT}`)).toBe('changed\n');
		expect(ever(bare, '--all')).not.toContain('.md');

		await writePolicy(a, all);
		expect(await workspaceChanges(a, [])).toEqual([]);
	});

	it('settings the server erased go from the disk too, into the old history', async () => {
		const [mate, late] = ['.fr5a/agent/agents/anna/prompt.md', '.fr5a/agent/workflows/w.yaml'];
		put(a, mate, 'You are Anna.\n');
		git(a, 'add', '-A');
		git(a, 'commit', '--quiet', '-m', 'sync: anna');
		put(a, late, 'not in git yet\n');
		put(a, '.fr5a/agent/memory/MEMORY.md', 'learned\n');
		freshRemote(bare);
		expect(await sync(a).push()).toMatchObject({ status: 'ok' });
		expect(fs.readdirSync(path.join(a, '.fr5a/agent')).sort()).toEqual(['agent.yaml', 'memory']);
		expect(git(a, 'show', `${BEFORE}:${mate}`)).toBe('You are Anna.\n');
		expect(git(a, 'show', `${BEFORE}:${late}`)).toBe('not in git yet\n');
		expect([...new Set(ever(bare, '--all').split('\0').filter(Boolean))].sort()).toEqual([
			AGENT,
			'.gitignore'
		]);
	});

	it('is refused while the remote still has notes, or no branch; nothing changes', async () => {
		write(a, notes[0], 'not in git yet\n');
		const state = () => [head(a), status(a), refs(a), snapshot(), read(a, AGENT)];
		const before = state();
		const refused = () =>
			expect(sync(a).push()).rejects.toThrow('The server is still making this account private.');
		await refused();
		// Gone from its tree, but not from its history.
		git(b, 'pull', '--quiet');
		git(b, 'rm', '-r', '--quiet', 'note.md', 'Folder 0', 'Folder 1', 'Folder 2');
		git(b, 'commit', '--quiet', '-m', 'gone');
		git(b, 'push', '--quiet');
		await refused();
		const empty = path.join(tmp, `empty${n}.git`);
		git(tmp, 'init', '--quiet', '--bare', empty);
		await sync(a).connect(empty, true);
		await refused();
		expect(state()).toEqual(before);
	});

	it.each([
		'fetch',
		`update-ref ${BEFORE}`,
		'read-tree',
		'checkout-index',
		'update-ref -m',
		'config --unset',
		'config fr5a.fresh'
	])('a stop after `git %s` is finished by the next pull', async (part) => {
		freshRemote(bare);
		const old = head(a);
		write(a, notes[3], 'not in git yet\n');
		const before = snapshot();
		// A git that does its work and then dies, as if the app had ended there (not on the spare index).
		const bin = path.join(tmp, `bin${n}`);
		const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
		fs.mkdirSync(bin);
		fs.writeFileSync(
			path.join(bin, 'git'),
			`#!/bin/sh\n"${real}" "$@" || exit\ncase "$GIT_INDEX_FILE$*" in "${part}"*) kill -9 $$;; esac\n`,
			{ mode: 0o755 }
		);
		const PATH = process.env.PATH;
		process.env.PATH = `${bin}:${PATH}`;
		try {
			// `--unset` may fail: there is mostly nothing to unset.
			await sync(a)
				.pull()
				.catch(() => {});
		} finally {
			process.env.PATH = PATH;
		}
		expect(snapshot()).toEqual(before);
		expect(await sync(a).pull()).toEqual({ status: 'ok' });
		expect(await sync(a).push()).toMatchObject({ status: 'ok' });
		expect(snapshot()).toEqual(before);
		expect(read(a, AGENT)).toBe('server\n');
		expect(ever(bare, '--all')).not.toContain('.md');
		expect(head(a)).toBe(git(bare, 'rev-parse', 'main').trim());
		expect(git(a, 'config', 'fr5a.fresh').trim()).toBe(bare);
		git(a, 'merge-base', '--is-ancestor', old, BEFORE);
		git(a, 'fsck', '--connectivity-only');
	});

	it('a repo that moves here from another remote', async () => {
		const other = path.join(tmp, `other${n}.git`);
		freshRemote(other);
		const before = snapshot();
		const theirs = git(a, 'rev-parse', 'refs/remotes/origin/main');
		await sync(a).connect(other, true);
		expect(await sync(a).push()).toMatchObject({ status: 'ok' });
		expect(snapshot()).toEqual(before);
		expect(ever(other, '--all')).not.toContain('.md');
		expect(git(a, 'rev-parse', 'refs/remotes/origin/main')).toBe(theirs);
		expect(git(a, 'config', '--default', '', 'fr5a.join').trim()).toBe('');
		expect(ever(a, BEFORE)).toContain(notes[0]);
	});

	it('a history of only settings starts again too when the remote was made anew', async () => {
		const settings = path.join(tmp, `settings${n}.git`);
		freshRemote(settings);
		git(a, 'remote', 'set-url', 'origin', settings);
		await sync(a).pull();
		put(a, '.fr5a/agent/mine.yaml', 'mine\n');
		await sync(a).push();
		const [old, before] = [head(a), snapshot()];
		git(a, 'update-ref', '-d', BEFORE);
		write(a, AGENT, 'edited here\n');

		// Made anew at the same address, first with a note still in it.
		const src = path.join(tmp, `fresh-src${n}`);
		fs.rmSync(src, { recursive: true });
		freshRemote(settings);
		const clean = git(settings, 'rev-parse', 'main').trim();
		git(src, 'checkout', '--quiet', '--orphan', 'other');
		put(src, 'left.md', 'x');
		git(src, 'add', '-A');
		git(src, '-c', 'user.name=s', '-c', 'user.email=s@test', 'commit', '--quiet', '-m', 'notes');
		git(src, 'push', '--quiet', '--force', settings, 'other:main');
		await expect(sync(a).push()).rejects.toThrow('The server is still making');
		expect(read(a, AGENT)).toBe('edited here\n');
		expect(refs(a)).toBe('');
		git(settings, 'update-ref', 'refs/heads/main', clean);

		// Without `all` it stays what it was: another project, refused.
		await expect(createGitSync(a).pull()).rejects.toThrow(/unrelated histories/);
		expect(await sync(a).push()).toMatchObject({ status: 'ok' });
		expect(snapshot()).toEqual(before);
		expect(read(a, AGENT)).toBe('server\n');
		expect(git(a, 'show', `${BEFORE}:${AGENT}`)).toBe('edited here\n');
		git(a, 'merge-base', '--is-ancestor', old, BEFORE);
		git(a, 'merge-base', '--is-ancestor', clean, 'HEAD');
		expect(head(a)).toBe(git(settings, 'rev-parse', 'main').trim());
		expect(ever(settings, 'main')).not.toContain('.md');
	});

	it('keeps an earlier kept history beside the new one', async () => {
		git(a, 'update-ref', BEFORE, 'HEAD~2');
		const [first, old] = [git(a, 'rev-parse', BEFORE), head(a)];
		freshRemote(bare);
		await sync(a).pull();
		expect(git(a, 'rev-parse', BEFORE)).toBe(first);
		git(a, 'merge-base', '--is-ancestor', old, `${BEFORE}-2`);
	});
});
