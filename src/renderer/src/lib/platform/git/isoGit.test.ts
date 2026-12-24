import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import git, { type GitHttpRequest } from 'isomorphic-git';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createIsoGitSync, type IsoGitSync } from './isoGit';
import { cgiHttp, TOKEN } from './testRemote';
import { createGitSync } from '../../../../../main/gitSync';
import type { SyncPolicy } from '../../../../../shared/syncPolicy';

let tmp: string;
let remoteUrl: string;
let requests: GitHttpRequest[];
let token: string | null;

/** `onRequest` runs before each of its requests: what happens on the device during a sync. */
function client(name: string, onRequest?: () => void): { sync: IsoGitSync; dir: string } {
	const dir = path.join(tmp, name);
	fs.mkdirSync(dir, { recursive: true });
	const http = cgiHttp(tmp, requests);
	const sync = createIsoGitSync({
		fs,
		http: {
			request(req) {
				onRequest?.();
				return http.request(req);
			}
		},
		dir,
		getToken: async () => token
	});
	return { sync, dir };
}

const write = (dir: string, file: string, text: string) => {
	fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
	fs.writeFileSync(path.join(dir, file), text);
};
const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), 'utf8');
const has = (dir: string, file: string) => fs.existsSync(path.join(dir, file));
const OLD = Date.UTC(2020, 0, 1);
const mtime = (dir: string, file: string) => fs.statSync(path.join(dir, file)).mtimeMs;
/** Backdate a file, as if last edited long ago. */
const age = (dir: string, file: string, ms = OLD) =>
	fs.utimesSync(path.join(dir, file), ms / 1000, ms / 1000);
/** Author time (ms) of the newest commit on `ref`. */
const tipTime = async (dir: string, ref = 'HEAD') =>
	(await git.log({ fs, dir, ref, depth: 1 }))[0].commit.author.timestamp * 1000;
/** Branch tip in the bare remote, via the real git CLI. */
const remoteLog = () =>
	execFileSync('git', ['--git-dir', path.join(tmp, 'remote.git'), 'log', '--format=%s', 'main'], {
		encoding: 'utf8'
	})
		.trim()
		.split('\n');

/** Files on the remote's main branch. */
const remoteTree = () =>
	execFileSync(
		'git',
		['--git-dir', path.join(tmp, 'remote.git'), 'ls-tree', '-r', '--name-only', 'main'],
		{ encoding: 'utf8' }
	)
		.trim()
		.split('\n')
		.sort();

beforeEach(() => {
	tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fr5a-isogit-'));
	execFileSync('git', ['init', '--bare', '--initial-branch=main', path.join(tmp, 'remote.git')]);
	remoteUrl = 'https://github.test/remote.git';
	requests = [];
	token = TOKEN;
});

afterEach(() => {
	fs.rmSync(tmp, { recursive: true, force: true });
});

/** A: first to publish notes to the empty remote. B: clones afterwards. */
async function twoClones() {
	const a = client('a');
	await a.sync.connect(remoteUrl);
	write(a.dir, 'shared.md', '# Shared\n\none\ntwo\nthree\n');
	write(a.dir, 'a-only.md', '# A\n');
	expect(await a.sync.push()).toEqual({ status: 'ok', sent: true });
	const b = client('b');
	await b.sync.connect(remoteUrl);
	expect(read(b.dir, 'shared.md')).toBe('# Shared\n\none\ntwo\nthree\n');
	return { a, b };
}

describe('isomorphic-git sync', () => {
	it('transfers hidden maps, assets and saved chats but ignores device sessions', async () => {
		const a = client('a');
		await a.sync.connect(remoteUrl);
		write(a.dir, 'note.md', '# Note');
		write(a.dir, '.fr5a/maps/Ideas.canvas', '{"nodes":[],"edges":[]}');
		write(a.dir, '.fr5a/assets/photo.png', 'binary-placeholder');
		write(a.dir, '.fr5a/chats/Talk.md', '# Talk');
		write(a.dir, '.fr5a/sessions/.gitignore', 'device/\n');
		write(a.dir, '.fr5a/sessions/device/private.md', '# Private');
		await a.sync.push();
		expect(remoteTree()).toContain('.fr5a/maps/Ideas.canvas');
		expect(remoteTree()).not.toContain('.fr5a/sessions/device/private.md');
		const b = client('b');
		await b.sync.connect(remoteUrl);
		expect(read(b.dir, '.fr5a/chats/Talk.md')).toBe('# Talk');
		expect(read(b.dir, '.fr5a/assets/photo.png')).toBe('binary-placeholder');
		write(a.dir, '.fr5a/maps/Ideas.canvas', '{"nodes":[{"id":"n"}],"edges":[]}');
		await a.sync.push();
		await b.sync.pull();
		expect(read(b.dir, '.fr5a/maps/Ideas.canvas')).toContain('"n"');
		fs.rmSync(path.join(a.dir, '.fr5a/maps/Ideas.canvas'));
		await a.sync.push();
		await b.sync.pull();
		expect(has(b.dir, '.fr5a/maps/Ideas.canvas')).toBe(false);
	});
	it('clones, pushes and fast-forward pulls', async () => {
		const { a, b } = await twoClones();
		expect(remoteLog()).toHaveLength(1);

		write(a.dir, 'new.md', '# New from A\n');
		expect(await a.sync.push()).toEqual({ status: 'ok', sent: true });
		expect(await b.sync.pull()).toEqual({ status: 'ok' });
		expect(read(b.dir, 'new.md')).toBe('# New from A\n');
		// Fast-forward: B's HEAD is exactly the remote tip, no merge commit.
		const [bHead] = await git.log({ fs, dir: b.dir, depth: 1 });
		expect(bHead.commit.parent).toHaveLength(1);
	});

	it('push sends the notes as they are now: earlier pulled states never leave', async () => {
		const { a, b } = await twoClones();
		write(b.dir, 'secret.md', 'my password is hunter2\n');
		await b.sync.pull(); // commits the plain text locally
		write(a.dir, 'from-a.md', '# From A\n');
		await a.sync.push(); // the remote moves meanwhile
		write(
			b.dir,
			'secret.md',
			'-----BEGIN PGP MESSAGE-----\nciphertext\n-----END PGP MESSAGE-----\n'
		);
		await b.sync.pull(); // merges A's commit
		expect(await b.sync.push()).toEqual({ status: 'ok', sent: true });

		expect(remoteLog()).toHaveLength(3);
		const gitDir = ['--git-dir', path.join(tmp, 'remote.git')];
		const show = (spec: string) =>
			execFileSync('git', [...gitDir, 'show', spec], { encoding: 'utf8' });
		expect(show('main:secret.md')).toContain('ciphertext');
		expect(show('main:from-a.md')).toBe('# From A\n');
		expect(
			execFileSync('git', [...gitDir, 'log', '-p', 'main'], { encoding: 'utf8' })
		).not.toContain('hunter2');
		// B continues from the pushed commit with a clean tree.
		expect(await b.sync.push()).toEqual({ status: 'ok', sent: false });
	});

	it('auto-merges non-overlapping edits from both sides', async () => {
		const { a, b } = await twoClones();
		write(a.dir, 'shared.md', '# Shared\n\nONE (a)\ntwo\nthree\n');
		await a.sync.push();
		write(b.dir, 'shared.md', '# Shared\n\none\ntwo\nTHREE (b)\n');
		write(b.dir, 'b-only.md', '# B\n');
		expect(await b.sync.push()).toEqual({ status: 'ok', sent: true });
		expect(read(b.dir, 'shared.md')).toBe('# Shared\n\nONE (a)\ntwo\nTHREE (b)\n');

		expect(await a.sync.pull()).toEqual({ status: 'ok' });
		expect(read(a.dir, 'shared.md')).toBe('# Shared\n\nONE (a)\ntwo\nTHREE (b)\n');
		expect(read(a.dir, 'b-only.md')).toBe('# B\n');
		// B's merge was folded into one commit on top of A's before the push.
		const [tip] = await git.log({ fs, dir: a.dir, depth: 1 });
		expect(tip.commit.parent).toHaveLength(1);
		expect(remoteLog()).toHaveLength(3);
	});

	it('keeps uncommitted local edits across a pull', async () => {
		const { a, b } = await twoClones();
		write(a.dir, 'from-a.md', '# From A\n');
		await a.sync.push();
		// Edits sitting in B's working tree, never committed by the user.
		write(b.dir, 'a-only.md', '# A\n\nedited on B, not committed\n');
		write(b.dir, 'draft.md', '# Draft on B\n');
		expect(await b.sync.pull()).toEqual({ status: 'ok' });
		expect(read(b.dir, 'from-a.md')).toBe('# From A\n');
		expect(read(b.dir, 'a-only.md')).toBe('# A\n\nedited on B, not committed\n');
		expect(read(b.dir, 'draft.md')).toBe('# Draft on B\n');
	});

	it('keeps what is saved while a sync runs', async () => {
		const { a } = await twoClones();
		let during: (() => void) | undefined;
		const c = client('c', () => during?.());
		await c.sync.connect(remoteUrl);

		// Nothing new on the remote, then a change to another note, then to the same one.
		during = () => write(c.dir, 'a-only.md', '# A\n\ntyped during the sync\n');
		expect(await c.sync.pull()).toEqual({ status: 'ok' });
		expect(read(c.dir, 'a-only.md')).toBe('# A\n\ntyped during the sync\n');

		write(a.dir, 'shared.md', '# Shared\n\nONE (a)\ntwo\nthree\n');
		await a.sync.push();
		during = () => {
			write(c.dir, 'a-only.md', '# A\n\ntyped again\n');
			write(c.dir, 'new.md', '# New\n');
			write(c.dir, 'shared.md', '# Shared\n\none\ntwo\nTHREE (c)\n');
		};
		expect(await c.sync.pull()).toEqual({ status: 'ok' });
		expect(read(c.dir, 'a-only.md')).toBe('# A\n\ntyped again\n');
		expect(read(c.dir, 'new.md')).toBe('# New\n');
		expect(read(c.dir, 'shared.md')).toBe('# Shared\n\nONE (a)\ntwo\nTHREE (c)\n');

		// And the next push sends it all.
		during = undefined;
		expect(await c.sync.push()).toEqual({ status: 'ok', sent: true });
		expect(await a.sync.pull()).toEqual({ status: 'ok' });
		expect(read(a.dir, 'a-only.md')).toBe('# A\n\ntyped again\n');
		expect(read(a.dir, 'new.md')).toBe('# New\n');
	});

	it('deletes on pull what the remote deleted, with the folders it empties', async () => {
		const { a, b } = await twoClones();
		write(a.dir, 'dir/sub/x.md', '# X\n');
		await a.sync.push();
		await b.sync.pull();
		fs.rmSync(path.join(a.dir, 'a-only.md'));
		fs.rmSync(path.join(a.dir, 'dir'), { recursive: true });
		await a.sync.push();
		expect(await b.sync.pull()).toEqual({ status: 'ok' }); // fast-forward
		expect(has(b.dir, 'a-only.md')).toBe(false);
		expect(has(b.dir, 'dir')).toBe(false);
		expect(await b.sync.push()).toEqual({ status: 'ok', sent: false });
	});

	it('deletes what the remote deleted through a merge too', async () => {
		const { a, b } = await twoClones();
		write(a.dir, 'dir/x.md', '# X\n');
		await a.sync.push();
		await b.sync.pull();
		fs.rmSync(path.join(a.dir, 'dir'), { recursive: true });
		await a.sync.push();
		write(b.dir, 'b-only.md', '# B\n');
		expect(await b.sync.push()).toEqual({ status: 'ok', sent: true });
		expect(has(b.dir, 'dir')).toBe(false);
		expect(remoteTree()).toEqual(['a-only.md', 'b-only.md', 'shared.md']);
	});

	it('a conflicted pull keeps what the remote deleted deleted, and its edits, once resolved', async () => {
		const { a, b } = await twoClones();
		write(a.dir, 'dir/x.md', '# X\n');
		write(a.dir, 'other.md', '# Other\n');
		await a.sync.push();
		await b.sync.pull();
		fs.rmSync(path.join(a.dir, 'a-only.md'));
		fs.rmSync(path.join(a.dir, 'dir'), { recursive: true });
		write(a.dir, 'other.md', '# Other, edited by A\n');
		write(a.dir, 'new.md', '# New from A\n');
		write(a.dir, 'shared.md', '# Shared\n\nA\n');
		await a.sync.push();
		write(b.dir, 'shared.md', '# Shared\n\nB\n');
		expect((await b.sync.pull()).status).toBe('conflict');
		expect(has(b.dir, 'a-only.md')).toBe(false);
		expect(has(b.dir, 'dir')).toBe(false);
		expect(await b.sync.resolve([{ path: 'shared.md', pick: 'mine' }])).toEqual({ status: 'ok' });
		expect(await b.sync.push()).toEqual({ status: 'ok', sent: true });
		expect(remoteTree()).toEqual(['new.md', 'other.md', 'shared.md']);
		const show = (f: string) =>
			execFileSync('git', ['--git-dir', path.join(tmp, 'remote.git'), 'show', `main:${f}`], {
				encoding: 'utf8'
			});
		expect(show('other.md')).toBe('# Other, edited by A\n');
		expect(show('shared.md')).toBe('# Shared\n\nB\n');
	});

	it('an aborted conflicted pull puts back what the remote deleted', async () => {
		const { a, b } = await twoClones();
		fs.rmSync(path.join(a.dir, 'a-only.md'));
		write(a.dir, 'shared.md', '# Shared\n\nA\n');
		await a.sync.push();
		write(b.dir, 'shared.md', '# Shared\n\nB\n');
		expect((await b.sync.pull()).status).toBe('conflict');
		expect(has(b.dir, 'a-only.md')).toBe(false);
		await b.sync.abort();
		expect(read(b.dir, 'a-only.md')).toBe('# A\n');
		expect(read(b.dir, 'shared.md')).toBe('# Shared\n\nB\n');
		const status = await git.statusMatrix({ fs, dir: b.dir });
		expect(status.filter(([, h, w, s]) => !(h === 1 && w === 1 && s === 1))).toEqual([]);
	});

	it('keeps note times across a pull; notes new here get their commit time', async () => {
		const { a, b } = await twoClones();
		// A clone dates every file by the last commit that changed it.
		expect(mtime(b.dir, 'a-only.md')).toBe(await tipTime(b.dir));
		age(b.dir, 'shared.md');
		age(b.dir, 'a-only.md', OLD + 1000);
		write(a.dir, 'shared.md', '# Shared\n\none (a)\ntwo\nthree\n');
		write(a.dir, 'from-a.md', '# From A\n');
		await a.sync.push();
		write(b.dir, 'b-only.md', '# B\n'); // a local commit too: a real merge
		expect(await b.sync.pull()).toEqual({ status: 'ok' });

		expect(read(b.dir, 'shared.md')).toContain('one (a)');
		expect(mtime(b.dir, 'shared.md')).toBe(OLD);
		expect(mtime(b.dir, 'a-only.md')).toBe(OLD + 1000);
		expect(mtime(b.dir, 'from-a.md')).toBe(await tipTime(b.dir, 'refs/remotes/origin/main'));
		// The new times don't read as edits.
		expect(await b.sync.push()).toEqual({ status: 'ok', sent: true });
		expect((await b.sync.changes()) ?? []).toEqual([]);
	});

	async function conflicted(beforePull?: (dir: string) => void) {
		const { a, b } = await twoClones();
		write(a.dir, 'c1.md', 'base\n');
		write(a.dir, 'c2.md', 'base\n');
		write(a.dir, 'c3.md', 'base\n');
		write(a.dir, 'gone.md', 'base\n');
		await a.sync.push();
		await b.sync.pull();
		for (const f of ['c1.md', 'c2.md', 'c3.md']) write(a.dir, f, `theirs ${f}\n`);
		write(a.dir, 'gone.md', 'edited by A\n');
		write(a.dir, 'clean-a.md', '# clean from A\n');
		await a.sync.push();
		for (const f of ['c1.md', 'c2.md', 'c3.md']) write(b.dir, f, `mine ${f}\n`);
		fs.rmSync(path.join(b.dir, 'gone.md'));
		beforePull?.(b.dir);
		const res = await b.sync.pull();
		return { a, b, res };
	}

	const ageConflicted = (dir: string) =>
		['c1.md', 'c2.md', 'c3.md'].forEach((f, i) => age(dir, f, OLD + i * 1000));

	it('keeps note times through a conflicted pull and its resolve', async () => {
		const { b } = await conflicted(ageConflicted);
		expect(mtime(b.dir, 'clean-a.md')).toBe(await tipTime(b.dir, 'refs/remotes/origin/main'));
		await b.sync.resolve([{ path: 'c1.md', pick: 'mine' }]);
		expect(mtime(b.dir, 'c1.md')).toBe(OLD);
		await b.sync.resolve([
			{ path: 'c2.md', pick: 'theirs' },
			{ path: 'c3.md', content: 'manual merge\n' },
			{ path: 'gone.md', pick: 'mine' }
		]);
		expect(read(b.dir, 'c2.md')).toBe('theirs c2.md\n');
		expect(mtime(b.dir, 'c2.md')).toBe(OLD + 1000);
		expect(mtime(b.dir, 'c3.md')).toBe(OLD + 2000);
	});

	it('keeps note times through an abort', async () => {
		const { b } = await conflicted(ageConflicted);
		await b.sync.abort();
		expect(read(b.dir, 'c1.md')).toBe('mine c1.md\n');
		expect(mtime(b.dir, 'c1.md')).toBe(OLD);
		expect(mtime(b.dir, 'c3.md')).toBe(OLD + 2000);
	});

	it('lists conflicts in the desktop {status, files:[{path, mine, theirs}]} shape', async () => {
		const { b, res } = await conflicted();
		expect(res.status).toBe('conflict');
		const files = res.status === 'conflict' ? res.files : [];
		expect([...files].sort((x, y) => x.path.localeCompare(y.path))).toEqual([
			{ path: 'c1.md', mine: 'mine c1.md\n', theirs: 'theirs c1.md\n' },
			{ path: 'c2.md', mine: 'mine c2.md\n', theirs: 'theirs c2.md\n' },
			{ path: 'c3.md', mine: 'mine c3.md\n', theirs: 'theirs c3.md\n' },
			{ path: 'gone.md', mine: null, theirs: 'edited by A\n' }
		]);
		// Pending merge survives: asking again (pull or conflicts()) gives the same list.
		expect((await b.sync.conflicts()).length).toBe(4);
		expect((await b.sync.pull()).status).toBe('conflict');
		// A conflicted merge never reaches the remote.
		await expect(b.sync.push()).resolves.toMatchObject({ status: 'conflict' });
	});

	it('resolves with mine, theirs and a manual edit, then pushes', async () => {
		const { a, b } = await conflicted();
		const partial = await b.sync.resolve([{ path: 'c1.md', pick: 'mine' }]);
		expect(partial.status).toBe('conflict');
		expect(
			await b.sync.resolve([
				{ path: 'c2.md', pick: 'theirs' },
				{ path: 'c3.md', content: 'manual merge\n' },
				{ path: 'gone.md', pick: 'mine' }
			])
		).toEqual({ status: 'ok' });

		expect(read(b.dir, 'c1.md')).toBe('mine c1.md\n');
		expect(read(b.dir, 'c2.md')).toBe('theirs c2.md\n');
		expect(read(b.dir, 'c3.md')).toBe('manual merge\n');
		expect(has(b.dir, 'gone.md')).toBe(false);
		expect(read(b.dir, 'clean-a.md')).toBe('# clean from A\n');
		const [merge] = await git.log({ fs, dir: b.dir, depth: 1 });
		expect(merge.commit.parent).toHaveLength(2);
		expect(await b.sync.conflicts()).toEqual([]);

		expect(await b.sync.push()).toEqual({ status: 'ok', sent: true });
		expect(await a.sync.pull()).toEqual({ status: 'ok' });
		expect(read(a.dir, 'c1.md')).toBe('mine c1.md\n');
		expect(read(a.dir, 'c3.md')).toBe('manual merge\n');
		expect(has(a.dir, 'gone.md')).toBe(false);
	});

	it('rejects resolving a path that is not conflicted', async () => {
		const { b } = await conflicted();
		await expect(b.sync.resolve([{ path: 'clean-a.md', pick: 'mine' }])).rejects.toThrow(
			'not a conflicted file'
		);
	});

	it('aborts back to the pre-merge state', async () => {
		const { b } = await conflicted();
		await b.sync.abort();
		expect(read(b.dir, 'c1.md')).toBe('mine c1.md\n');
		expect(has(b.dir, 'gone.md')).toBe(false);
		expect(has(b.dir, 'clean-a.md')).toBe(false);
		expect(await b.sync.conflicts()).toEqual([]);
		const status = await git.statusMatrix({ fs, dir: b.dir });
		expect(status.filter(([, h, w, s]) => !(h === 1 && w === 1 && s === 1))).toEqual([]);
		await expect(b.sync.abort()).rejects.toThrow('No merge is in progress');
		// The conflict is still there to settle on the next pull.
		expect((await b.sync.pull()).status).toBe('conflict');
	});

	it('never force-pushes', async () => {
		const { a, b } = await twoClones();
		write(a.dir, 'x.md', 'a\n');
		await a.sync.push();
		write(b.dir, 'x.md', 'b\n');
		const before = remoteLog();
		const sent = requests.length;
		expect((await b.sync.push()).status).toBe('conflict');
		expect(remoteLog()).toEqual(before);
		// Diverged + conflicted: push stops before contacting receive-pack at all.
		const pushes = requests.slice(sent).filter((r) => r.url.includes('git-receive-pack'));
		expect(pushes).toEqual([]);
	});

	it('maps a missing or wrong token to an auth error', async () => {
		token = null;
		const a = client('a');
		await expect(a.sync.connect(remoteUrl)).rejects.toMatchObject({ code: 'auth' });
		expect(has(a.dir, '.git')).toBe(false);
		token = 'wrong';
		await expect(a.sync.connect(remoteUrl)).rejects.toMatchObject({ code: 'auth' });
	});

	it('connects a folder that already has notes to an existing remote', async () => {
		const { a } = await twoClones();
		const c = client('c');
		write(c.dir, 'local.md', '# Written before sync was set up\n');
		await c.sync.connect(remoteUrl);
		expect(await c.sync.push()).toEqual({ status: 'ok', sent: true });
		expect(read(c.dir, 'shared.md')).toContain('# Shared');
		expect(await a.sync.pull()).toEqual({ status: 'ok' });
		expect(read(a.dir, 'local.md')).toBe('# Written before sync was set up\n');
	});

	it('reports changed notes since the last commit', async () => {
		expect(await client('none').sync.changes()).toBeNull();
		const { a } = await twoClones();
		expect(await a.sync.changes()).toEqual([]);
		// (A different size: within the same second as the checkout, git's stat
		// cache can't see a same-size rewrite — the "racy git" case.)
		write(a.dir, 'shared.md', '# Shared\n\nONE!\ntwo\nthree\n');
		write(a.dir, 'fresh.md', '# Fresh\n');
		write(a.dir, '.fr5a/sessions/s.md', 'hidden');
		fs.rmSync(path.join(a.dir, 'a-only.md'));
		expect(await a.sync.changes()).toEqual([
			{ path: 'a-only.md', status: 'deleted', before: '# A\n', after: null },
			{ path: 'fresh.md', status: 'added', before: null, after: '# Fresh\n' },
			{
				path: 'shared.md',
				status: 'modified',
				before: '# Shared\n\none\ntwo\nthree\n',
				after: '# Shared\n\nONE!\ntwo\nthree\n'
			}
		]);
		// Read-only: nothing got staged or committed.
		expect(await a.sync.changes()).toHaveLength(3);
		expect(remoteLog()).toHaveLength(1);
	});

	it('stashes notes as a snapshot and brings them back', async () => {
		const { a } = await twoClones();
		write(a.dir, 'shared.md', '# Shared\n\nstashed edit\n');
		write(a.dir, 'fresh.md', '# Fresh\n');
		write(a.dir, 'kept.md', '# Not stashed\n');
		fs.rmSync(path.join(a.dir, 'a-only.md'));
		await a.sync.stashPush(['shared.md', 'fresh.md', 'a-only.md'], 'wip');
		expect(read(a.dir, 'shared.md')).toBe('# Shared\n\none\ntwo\nthree\n');
		expect(has(a.dir, 'fresh.md')).toBe(false);
		expect(read(a.dir, 'a-only.md')).toBe('# A\n');
		expect(read(a.dir, 'kept.md')).toBe('# Not stashed\n');
		expect((await a.sync.changes())?.map((c) => c.path)).toEqual(['kept.md']);

		const [s, ...rest] = await a.sync.stashes();
		expect(rest).toEqual([]);
		expect(s.message).toBe('wip');
		expect(s.files.map((f) => [f.path, f.status])).toEqual([
			['a-only.md', 'deleted'],
			['fresh.md', 'added'],
			['shared.md', 'modified']
		]);
		// Kept under .git/, so a sync never commits it.
		expect(await a.sync.push()).toEqual({ status: 'ok', sent: true });
		expect(await a.sync.stashes()).toHaveLength(1);

		await a.sync.stashApply(s.id, true);
		expect(read(a.dir, 'shared.md')).toBe('# Shared\n\nstashed edit\n');
		expect(read(a.dir, 'fresh.md')).toBe('# Fresh\n');
		expect(has(a.dir, 'a-only.md')).toBe(false);
		expect(await a.sync.stashes()).toEqual([]);
	});

	it('refuses to apply a stash over edits made since, and drops by id', async () => {
		const { a } = await twoClones();
		write(a.dir, 'shared.md', '# Shared\n\nstashed edit\n');
		await a.sync.stashPush(['shared.md'], 'one');
		write(a.dir, 'shared.md', '# Shared\n\ntyped after the stash\n');
		const [s] = await a.sync.stashes();
		await expect(a.sync.stashApply(s.id, true)).rejects.toThrow(/edits to shared\.md/);
		expect(read(a.dir, 'shared.md')).toBe('# Shared\n\ntyped after the stash\n');
		await a.sync.stashDrop(s.id);
		expect(await a.sync.stashes()).toEqual([]);
		await expect(a.sync.stashDrop(s.id)).rejects.toThrow(/no longer exists/);
		await expect(a.sync.stashPush(['nothing.md'], 'x')).rejects.toThrow(/No changes/);
	});

	it('reverts notes to the last commit and hands back new ones', async () => {
		const { a } = await twoClones();
		write(a.dir, 'shared.md', '# Shared\n\nedited!\n');
		fs.rmSync(path.join(a.dir, 'a-only.md'));
		write(a.dir, 'fresh.md', '# Fresh\n');
		expect(await a.sync.revert(['shared.md', 'a-only.md', 'fresh.md'])).toEqual(['fresh.md']);
		expect(read(a.dir, 'shared.md')).toBe('# Shared\n\none\ntwo\nthree\n');
		expect(read(a.dir, 'a-only.md')).toBe('# A\n');
		expect((await a.sync.changes())?.map((c) => c.path)).toEqual(['fresh.md']);
		await expect(a.sync.revert(['../x.md'])).rejects.toThrow(/outside/);
	});

	it('untracks a folder that became its own repo', async () => {
		const { a } = await twoClones();
		write(a.dir, 'private/diary.md', '# Diary\n');
		await a.sync.push();
		write(a.dir, '.gitignore', '/private/\n');
		await a.sync.untrack('private');
		expect(await a.sync.push()).toEqual({ status: 'ok', sent: true });
		const tree = execFileSync(
			'git',
			['--git-dir', path.join(tmp, 'remote.git'), 'ls-tree', '-r', '--name-only', 'main'],
			{ encoding: 'utf8' }
		);
		expect(tree.split('\n').filter(Boolean).sort()).toEqual([
			'.gitignore',
			'a-only.md',
			'shared.md'
		]);
		expect(read(a.dir, 'private/diary.md')).toBe('# Diary\n');
	});
});

it('reports map changes on mobile while keeping map destructive operations out of note APIs', async () => {
	const a = client('maps');
	await git.init({ fs, dir: a.dir, defaultBranch: 'main' });
	const before = '{"nodes":[],"edges":[]}';
	write(a.dir, '.fr5a/maps/Trade.canvas', before);
	await git.add({ fs, dir: a.dir, filepath: '.fr5a/maps/Trade.canvas' });
	await git.commit({
		fs,
		dir: a.dir,
		message: 'map',
		author: { name: 'Test', email: 'test@example.com' }
	});
	write(a.dir, '.fr5a/maps/Trade.canvas', '{"nodes":[{"id":"node"}]}');
	write(a.dir, '.fr5a/maps/New.canvas', before);
	write(a.dir, '.fr5a/sessions/private.canvas', 'private');
	const changes = await a.sync.changes();
	expect(changes?.map((r) => r.path)).toEqual(['.fr5a/maps/New.canvas', '.fr5a/maps/Trade.canvas']);
	expect(changes?.find((r) => r.path.endsWith('Trade.canvas'))?.before).toBe(before);
	await expect(a.sync.stashPush(['.fr5a/maps/Trade.canvas'], 'map')).rejects.toThrow(/Only notes/);
	await expect(a.sync.revert(['.fr5a/maps/Trade.canvas'])).rejects.toThrow(/Only notes/);
	expect(read(a.dir, '.fr5a/maps/Trade.canvas')).toBe('{"nodes":[{"id":"node"}]}');
});

describe('with a sync policy', () => {
	type Folders = SyncPolicy['folders'];
	const policy = (fallback: 'ai' | 'private', folders: Folders = {}): SyncPolicy => ({
		schema: 1,
		default: fallback,
		folders
	});
	const HEALTH = policy('ai', { Health: 'private' });
	const bareDir = () => path.join(tmp, 'remote.git');
	const gitOut = (...args: string[]) =>
		execFileSync('git', ['--git-dir', bareDir(), ...args], { encoding: 'utf8' });
	const remoteFiles = () =>
		gitOut('ls-tree', '-r', '-z', '--name-only', 'main').split('\0').filter(Boolean).sort();

	/** Two devices; each can be given a policy at any time. */
	async function two() {
		const make = (name: string) => {
			const dir = path.join(tmp, name);
			fs.mkdirSync(dir, { recursive: true });
			const at = { dir, rules: null as SyncPolicy | null, sync: null as unknown as IsoGitSync };
			at.sync = createIsoGitSync({
				fs,
				http: cgiHttp(tmp, requests),
				dir,
				getToken: async () => token,
				policy: async () => at.rules
			});
			return at;
		};
		const a = make('a');
		await a.sync.connect(remoteUrl);
		write(a.dir, 'note.md', '# Note\n');
		await a.sync.push();
		const b = make('b');
		await b.sync.connect(remoteUrl);
		return { a, b };
	}

	it('never sends what is not for git', async () => {
		const { a } = await two();
		a.rules = policy('ai', { Health: 'private', 'Health/Shared': 'ai', صحة: 'device' });
		const secret = ['Health/a b.md', 'Health/*.md', 'صحة/سر.md', '.fr5a_trash/Health/o.md'];
		for (const f of secret) write(a.dir, f, 'SECRET');
		write(a.dir, 'Health/Shared/ok.md', 'ok');
		expect(await a.sync.push()).toEqual({ status: 'ok', sent: true });
		expect(remoteFiles()).toEqual(['Health/Shared/ok.md', 'note.md']);
		for (const f of secret) expect(read(a.dir, f)).toBe('SECRET');
		expect(await a.sync.push()).toEqual({ status: 'ok', sent: false });
		a.rules = policy('private', { 'note.md': 'ai' });
		await a.sync.push();
		expect(remoteFiles()).toEqual(['note.md']);
		expect(read(a.dir, 'Health/Shared/ok.md')).toBe('ok');
	});

	it('a folder that turns private leaves the remote and stays on every device', async () => {
		const { a, b } = await two();
		write(a.dir, 'Health/a.md', 'one');
		write(a.dir, 'Health/same.md', 'same');
		await a.sync.push();
		await b.sync.pull();
		a.rules = b.rules = HEALTH;
		write(a.dir, 'Health/a.md', 'two, private now');
		await a.sync.push();
		expect(remoteFiles()).toEqual(['note.md']);
		expect(await b.sync.push()).toMatchObject({ status: 'ok' });
		expect(read(a.dir, 'Health/a.md')).toBe('two, private now');
		expect(read(b.dir, 'Health/a.md')).toBe('one');
		expect(read(b.dir, 'Health/same.md')).toBe('same');
		expect(remoteFiles()).toEqual(['note.md']);
		expect(gitOut('log', '-p', 'main')).not.toContain('two, private now');
	});

	it('an edit the other device sent before it knew is no conflict and changes nothing here', async () => {
		const { a, b } = await two();
		write(a.dir, 'Health/a.md', 'one\n');
		await a.sync.push();
		await b.sync.pull();
		write(a.dir, 'Health/a.md', 'late edit\n');
		write(a.dir, 'Health/new.md', 'new\n');
		write(a.dir, 'note.md', 'written on A\n');
		await a.sync.push();
		write(b.dir, 'Health/a.md', 'mine\n');
		write(b.dir, 'Health/new.md', 'mine too\n');
		b.rules = HEALTH;
		expect(await b.sync.push({ quiet: true })).toEqual({ status: 'ok', sent: true });
		expect(read(b.dir, 'Health/a.md')).toBe('mine\n');
		expect(read(b.dir, 'Health/new.md')).toBe('mine too\n');
		expect(read(b.dir, 'note.md')).toBe('written on A\n');
		expect(remoteFiles()).toEqual(['note.md']);
		expect(await b.sync.changes()).toEqual([]);
	});

	it('keeps private files through a conflict, settled or cancelled', async () => {
		const { a, b } = await two();
		b.rules = a.rules = HEALTH;
		write(b.dir, 'Health/b.md', 'private');
		write(a.dir, 'note.md', 'A\n');
		await a.sync.push();
		write(b.dir, 'note.md', 'B\n');
		expect(await b.sync.push()).toMatchObject({ status: 'conflict' });
		await b.sync.abort();
		expect(read(b.dir, 'Health/b.md')).toBe('private');
		expect(await b.sync.push()).toMatchObject({ status: 'conflict' });
		await b.sync.resolve([{ path: 'note.md', pick: 'mine' }]);
		expect(await b.sync.push()).toMatchObject({ status: 'ok' });
		expect(read(b.dir, 'Health/b.md')).toBe('private');
		expect(remoteFiles()).toEqual(['note.md']);
	});

	it('what was committed but not sent before the folder turned private never leaves', async () => {
		const { a } = await two();
		write(a.dir, 'Health/a.md', 'SECRET');
		await a.sync.pull(); // commits it
		write(a.dir, 'note.md', 'x');
		a.rules = HEALTH;
		await a.sync.push();
		expect(gitOut('log', '-m', '--format=', '--name-only', 'main')).not.toContain('Health');
	});

	it('refuses to send history that holds a private file', async () => {
		const { a } = await two();
		// A first push to an empty remote sends every commit as it is.
		fs.rmSync(bareDir(), { recursive: true });
		execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', bareDir()]);
		fs.rmSync(path.join(a.dir, '.git'), { recursive: true });
		await a.sync.connect(remoteUrl);
		write(a.dir, 'Health/a.md', 'SECRET');
		await a.sync.pull();
		a.rules = HEALTH;
		await expect(a.sync.push()).rejects.toThrow('"Health/a.md" is private and was not sent.');
		expect(gitOut('for-each-ref')).toBe('');
	});

	it('works together with the desktop engine, both ways', async () => {
		const { a, b } = await two();
		write(a.dir, 'Health/a.md', 'one');
		write(a.dir, 'Work/w.md', 'w');
		await a.sync.push();
		await b.sync.pull();
		// B's folder through system git, over the plain path of the same remote.
		execFileSync('git', ['remote', 'set-url', 'origin', bareDir()], { cwd: b.dir });
		const desktop = createGitSync(b.dir, { policy: async () => b.rules });
		a.rules = b.rules = HEALTH;
		await desktop.push();
		await a.sync.push();
		expect(read(a.dir, 'Health/a.md')).toBe('one');
		a.rules = b.rules = policy('ai', { Health: 'private', Work: 'private' });
		await a.sync.push();
		await desktop.push();
		expect(read(b.dir, 'Work/w.md')).toBe('w');
		expect(read(b.dir, 'Health/a.md')).toBe('one');
		expect(remoteFiles()).toEqual(['note.md']);
	});

	it('without a policy, only the private folder of the app stays here', async () => {
		const { a } = await two();
		write(a.dir, '.fr5a/private/chats/x.json', 'SECRET');
		write(a.dir, '.fr5a/maps/x.canvas', '{}');
		write(a.dir, 'Health/a.md', 'x');
		expect(await a.sync.push()).toEqual({ status: 'ok', sent: true });
		expect(remoteFiles()).toEqual(['.fr5a/maps/x.canvas', 'Health/a.md', 'note.md']);
		expect(gitOut('log', '--name-only', '--format=', 'main')).not.toContain('private');
		expect(read(a.dir, '.fr5a/private/chats/x.json')).toBe('SECRET');
		expect(await a.sync.push()).toEqual({ status: 'ok', sent: false });
	});

	it('a damaged policy stops the sync', async () => {
		const { a } = await two();
		const broken = createIsoGitSync({
			fs,
			http: cgiHttp(tmp, requests),
			dir: a.dir,
			getToken: async () => token,
			policy: () => Promise.reject(new Error('damaged'))
		});
		write(a.dir, 'x.md', 'x');
		await expect(broken.push()).rejects.toThrow('damaged');
		expect(remoteFiles()).toEqual(['note.md']);
	});
});

describe('a history that starts again', () => {
	const all: SyncPolicy = { schema: 1, default: 'private', folders: {}, all: true };
	const AGENT = '.fr5a/agent/agent.yaml';
	const BEFORE = 'refs/fr5a/before-private';
	const notes = Array.from({ length: 20 }, (_, i) => `Folder ${i % 3}/ملاحظة ${i}.md`);
	const run = (cwd: string, ...args: string[]) =>
		execFileSync('git', ['-c', 'user.name=s', '-c', 'user.email=s@test', ...args], {
			cwd,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe']
		});
	const engine = (
		at: string,
		rules: SyncPolicy | null = all,
		disk: Parameters<typeof createIsoGitSync>[0]['fs'] = fs
	) =>
		createIsoGitSync({
			fs: disk,
			http: cgiHttp(tmp, requests),
			dir: at,
			getToken: async () => token,
			policy: async () => rules
		});
	const urlOf = (name: string) => `https://github.test/${name}.git`;
	const bareOf = (name: string) => path.join(tmp, `${name}.git`);
	const head = (at: string) => run(at, 'rev-parse', 'HEAD').trim();
	const refs = (at: string) => run(at, 'for-each-ref', BEFORE, `${BEFORE}*`);
	const ever = (at: string, ...of: string[]) =>
		run(at, 'log', '-m', '--format=', '--name-only', '-z', ...of);
	let a: string;
	let bare: string;

	/** Every file of the notes folder: its bytes, and its time. */
	function snapshot(at = ''): Record<string, [string, number]> {
		const out: Record<string, [string, number]> = {};
		for (const e of fs.readdirSync(path.join(a, at), { withFileTypes: true })) {
			const p = path.posix.join(at, e.name);
			if (p === '.git' || p === AGENT || p === '.gitignore') continue;
			if (e.isDirectory()) Object.assign(out, snapshot(p));
			else out[p] = [fs.readFileSync(path.join(a, p), 'hex'), mtime(a, p)];
		}
		return out;
	}

	/** A bare repo with only the agent's settings, as the server makes it. */
	function freshRemote(name: string, message = 'fresh'): void {
		const src = path.join(tmp, 'fresh-src');
		fs.rmSync(src, { recursive: true, force: true });
		run(tmp, 'init', '--quiet', '--initial-branch=main', src);
		write(src, AGENT, 'server\n');
		write(src, '.gitignore', '.fr5a_trash/\n');
		run(src, 'add', '-A');
		run(src, 'commit', '--quiet', '-m', message);
		fs.rmSync(bareOf(name), { recursive: true, force: true });
		run(tmp, 'clone', '--quiet', '--bare', src, bareOf(name));
	}

	beforeEach(async () => {
		bare = bareOf('remote');
		a = path.join(tmp, 'a');
		fs.mkdirSync(a);
		const plain = engine(a, null);
		await plain.connect(remoteUrl);
		for (let c = 0; c < 4; c++) {
			for (const f of notes.slice(c * 5, c * 5 + 5)) write(a, f, `text ${f}\n`);
			if (c === 0) write(a, AGENT, 'old\n');
			await plain.push();
		}
		for (const f of notes) age(a, f);
	});

	it('leaves the notes on disk, the remote without any, the old history here', async () => {
		freshRemote('remote');
		const old = head(a);
		write(a, notes[3], 'not in git yet\n');
		write(a, AGENT, 'edited here\n');
		const before = snapshot();
		expect(Object.keys(before).sort()).toEqual([...notes].sort());
		expect(await engine(a).pull()).toEqual({ status: 'ok' });
		expect(await engine(a).push()).toEqual({ status: 'ok', sent: false });
		expect(snapshot()).toEqual(before);
		expect(read(a, AGENT)).toBe('server\n');
		expect(run(a, 'ls-files').trim().split('\n')).toEqual([AGENT, '.gitignore']);
		for (const f of notes) expect(ever(a, BEFORE)).toContain(f);
		// What the server's copy replaced on disk is kept with it.
		expect(run(a, 'show', `${BEFORE}:${AGENT}`)).toBe('edited here\n');
		expect(run(a, 'rev-parse', `${BEFORE}~1`).trim()).toBe(old);

		// Once: a second pull changes nothing, and the settings sync as before.
		const now = [head(a), refs(a), mtime(a, AGENT)];
		expect(await engine(a).pull()).toEqual({ status: 'ok' });
		expect([head(a), refs(a), mtime(a, AGENT)]).toEqual(now);
		write(a, AGENT, 'changed here\n');
		expect(await engine(a).push()).toEqual({ status: 'ok', sent: true });
		expect(run(bare, 'show', `main:${AGENT}`)).toBe('changed here\n');
		expect([...new Set(ever(bare, '--all').split('\0').filter(Boolean))].sort()).toEqual([
			AGENT,
			'.gitignore'
		]);
		expect(await engine(a).changes()).toEqual([]);
		run(a, 'fsck', '--connectivity-only');
	});

	it('settings the server erased go from the disk too, into the old history', async () => {
		const [mate, late] = ['.fr5a/agent/agents/anna/prompt.md', '.fr5a/agent/workflows/w.yaml'];
		write(a, mate, 'You are Anna.\n');
		await engine(a, null).push();
		write(a, late, 'not in git yet\n');
		write(a, '.fr5a/agent/memory/MEMORY.md', 'learned\n');
		freshRemote('remote');
		expect(await engine(a).push()).toMatchObject({ status: 'ok' });
		expect(fs.readdirSync(path.join(a, '.fr5a/agent')).sort()).toEqual(['agent.yaml', 'memory']);
		expect(run(a, 'show', `${BEFORE}:${mate}`)).toBe('You are Anna.\n');
		expect(run(a, 'show', `${BEFORE}:${late}`)).toBe('not in git yet\n');
		expect([...new Set(ever(bare, '--all').split('\0').filter(Boolean))].sort()).toEqual([
			AGENT,
			'.gitignore'
		]);
	});

	it('is refused while the remote still has notes, or no branch; nothing changes', async () => {
		write(a, notes[0], 'not in git yet\n');
		const state = () => [head(a), run(a, 'status', '-z'), refs(a), snapshot(), read(a, AGENT)];
		const before = state();
		const refused = () =>
			expect(engine(a).push()).rejects.toThrow('The server is still making this account private.');
		await refused();
		// Gone from its tree, but not from its history.
		const b = path.join(tmp, 'b');
		run(tmp, 'clone', '--quiet', bare, b);
		run(b, 'rm', '-r', '--quiet', 'Folder 0', 'Folder 1', 'Folder 2');
		run(b, 'commit', '--quiet', '-m', 'gone');
		run(b, 'push', '--quiet');
		await refused();
		run(tmp, 'init', '--quiet', '--bare', '--initial-branch=main', bareOf('empty'));
		await engine(a).connect(urlOf('empty'), true);
		await refused();
		expect(state()).toEqual(before);
	});

	it.each([
		'.git/refs/remotes/origin/main',
		`.git/${BEFORE}`,
		AGENT,
		'.git/index',
		'.git/refs/heads/main',
		'.git/config'
	])('a stop after writing `%s` is finished by the next pull', async (file) => {
		freshRemote('remote');
		const old = head(a);
		write(a, notes[3], 'not in git yet\n');
		write(a, AGENT, 'edited here\n');
		const before = snapshot();
		// A disk that does this write and then nothing more, as if the app had ended there.
		let dead = false;
		const calls = Object.entries(fs.promises).filter(([, f]) => typeof f === 'function');
		const promises = Object.fromEntries(
			calls.map(([name, f]) => [
				name,
				async (...args: unknown[]) => {
					if (dead) throw new Error('stopped');
					const out = await (f as (...a: unknown[]) => Promise<unknown>)(...args);
					if (name === 'writeFile' && args[0] === `${a}/${file}`) dead = true;
					if (dead) throw new Error('stopped');
					return out;
				}
			])
		);
		await expect(engine(a, all, { promises } as unknown as typeof fs).pull()).rejects.toThrow();
		expect(dead).toBe(true);
		expect(snapshot()).toEqual(before);
		expect(await engine(a).pull()).toEqual({ status: 'ok' });
		expect(await engine(a).push()).toMatchObject({ status: 'ok' });
		expect(snapshot()).toEqual(before);
		expect(read(a, AGENT)).toBe('server\n');
		expect(ever(bare, '--all')).not.toContain('.md');
		expect(head(a)).toBe(run(bare, 'rev-parse', 'main').trim());
		expect(run(a, 'config', 'fr5a.fresh').trim()).toBe(remoteUrl);
		expect(run(a, 'show', `${BEFORE}:${AGENT}`)).toBe('edited here\n');
		run(a, 'merge-base', '--is-ancestor', old, BEFORE);
		run(a, 'fsck', '--connectivity-only');
	});

	it('a repo that moves here from another remote', async () => {
		freshRemote('other');
		const before = snapshot();
		await engine(a).connect(urlOf('other'), true);
		expect(await engine(a).pull()).toEqual({ status: 'ok' });
		write(a, '.fr5a/agent/mine.yaml', 'mine\n');
		// The fold before the push must not bring the first remote's history along.
		expect(await engine(a).push()).toEqual({ status: 'ok', sent: true });
		expect(snapshot()).toMatchObject(before);
		expect(ever(bareOf('other'), '--all')).not.toContain('.md');
		expect(ever(a, BEFORE)).toContain(notes[0]);
	});

	it('a history of only settings starts again too when the remote was made anew', async () => {
		freshRemote('remote');
		await engine(a).pull();
		const before = snapshot();
		write(a, '.fr5a/agent/mine.yaml', 'mine\n');
		await engine(a).push();
		const old = head(a);
		run(a, 'update-ref', '-d', BEFORE);
		write(a, AGENT, 'edited here\n');

		// Made anew at the same address, first with a note still in it.
		freshRemote('remote', 'made anew');
		const clean = run(bare, 'rev-parse', 'main').trim();
		const src = path.join(tmp, 'fresh-src');
		run(src, 'checkout', '--quiet', '--orphan', 'other');
		write(src, 'left.md', 'x');
		run(src, 'add', '-A');
		run(src, 'commit', '--quiet', '-m', 'notes');
		run(src, 'push', '--quiet', '--force', bare, 'other:main');
		await expect(engine(a).push()).rejects.toThrow('The server is still making');
		expect(read(a, AGENT)).toBe('edited here\n');
		expect(refs(a)).toBe('');
		run(bare, 'update-ref', 'refs/heads/main', clean);

		expect(await engine(a).push()).toMatchObject({ status: 'ok' });
		expect(snapshot()).toEqual(before);
		expect(read(a, AGENT)).toBe('server\n');
		expect(run(a, 'show', `${BEFORE}:${AGENT}`)).toBe('edited here\n');
		run(a, 'merge-base', '--is-ancestor', old, BEFORE);
		run(a, 'merge-base', '--is-ancestor', clean, 'HEAD');
		expect(head(a)).toBe(run(bare, 'rev-parse', 'main').trim());
		expect(ever(bare, 'main')).not.toContain('.md');
	});

	it('keeps an earlier kept history beside the new one', async () => {
		run(a, 'update-ref', BEFORE, 'HEAD~2');
		const [first, old] = [run(a, 'rev-parse', BEFORE), head(a)];
		freshRemote('remote');
		await engine(a).pull();
		expect(run(a, 'rev-parse', BEFORE)).toBe(first);
		run(a, 'merge-base', '--is-ancestor', old, `${BEFORE}-2`);
	});

	it('starts again from a shallow history', async () => {
		// Its notes are gone from the last commits: only an older one still holds them.
		const c = path.join(tmp, 'c');
		run(tmp, 'clone', '--quiet', '--depth=2', `file://${bare}`, c);
		run(c, 'remote', 'set-url', 'origin', remoteUrl);
		run(c, 'rm', '-r', '--quiet', '--cached', 'Folder 0', 'Folder 1', 'Folder 2');
		run(c, 'commit', '--quiet', '-m', 'gone');
		const old = head(c);
		freshRemote('remote');
		expect(await engine(c).pull()).toEqual({ status: 'ok' });
		write(c, '.fr5a/agent/mine.yaml', 'mine\n');
		expect(await engine(c).push()).toEqual({ status: 'ok', sent: true });
		for (const f of notes) expect(read(c, f)).toBe(`text ${f}\n`);
		expect(run(c, 'rev-parse', BEFORE).trim()).toBe(old);
		expect(ever(bare, '--all')).not.toContain('.md');
	});

	it('keeps a file or folder that is in the way of the settings', async () => {
		freshRemote('remote');
		fs.rmSync(path.join(a, '.fr5a/agent'), { recursive: true });
		write(a, '.fr5a/agent', 'a file\n');
		write(a, '.gitignore/x.md', 'in a folder\n');
		expect(await engine(a).pull()).toEqual({ status: 'ok' });
		expect(read(a, AGENT)).toBe('server\n');
		expect(read(a, '.gitignore')).toBe('.fr5a_trash/\n');
		expect(run(a, 'show', `${BEFORE}:.fr5a/agent`)).toBe('a file\n');
		expect(run(a, 'show', `${BEFORE}:.gitignore/x.md`)).toBe('in a folder\n');
	});
});
