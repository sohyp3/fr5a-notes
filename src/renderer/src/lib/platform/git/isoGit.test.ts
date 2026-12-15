import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import git, { type HttpClient, type GitHttpRequest } from 'isomorphic-git';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createIsoGitSync, type IsoGitSync } from './isoGit';

/**
 * isomorphic-git in Node against a real bare repo. Transport is `git
 * http-backend` run as a CGI per request (no server, no port), which also
 * enforces a bearer token so the auth path is exercised.
 */

const TOKEN = 'ghp_test_token';

async function collect(body?: AsyncIterableIterator<Uint8Array> | Uint8Array[]): Promise<Buffer> {
	const parts: Buffer[] = [];
	if (body) for await (const chunk of body) parts.push(Buffer.from(chunk));
	return Buffer.concat(parts);
}

function cgiHttp(projectRoot: string, log: GitHttpRequest[] = []): HttpClient {
	return {
		async request(req) {
			log.push(req);
			const url = new URL(req.url);
			const auth = req.headers?.['Authorization'] ?? req.headers?.['authorization'];
			const expected = `Basic ${Buffer.from(`${TOKEN}:x-oauth-basic`).toString('base64')}`;
			if (auth !== expected) {
				return {
					url: req.url,
					method: req.method,
					statusCode: 401,
					statusMessage: 'Unauthorized',
					headers: { 'www-authenticate': 'Basic realm="test"' },
					body: [] as Uint8Array[]
				} as never;
			}
			const input = await collect(req.body as AsyncIterableIterator<Uint8Array>);
			const child = spawn('git', ['http-backend'], {
				env: {
					...process.env,
					GIT_PROJECT_ROOT: projectRoot,
					GIT_HTTP_EXPORT_ALL: '1',
					REMOTE_USER: 'test',
					REQUEST_METHOD: req.method ?? 'GET',
					PATH_INFO: decodeURIComponent(url.pathname),
					QUERY_STRING: url.search.slice(1),
					CONTENT_TYPE: req.headers?.['content-type'] ?? '',
					CONTENT_LENGTH: String(input.length)
				}
			});
			child.stdin.end(input);
			const out = await collect(child.stdout as unknown as AsyncIterableIterator<Uint8Array>);
			await new Promise((r) => child.on('close', r));
			const split = out.indexOf('\r\n\r\n');
			const head = out.subarray(0, split).toString();
			const headers: Record<string, string> = {};
			let statusCode = 200;
			for (const line of head.split('\r\n')) {
				const i = line.indexOf(':');
				const k = line.slice(0, i).toLowerCase();
				const v = line.slice(i + 1).trim();
				if (k === 'status') statusCode = parseInt(v, 10);
				else headers[k] = v;
			}
			return {
				url: req.url,
				method: req.method,
				statusCode,
				statusMessage: statusCode === 200 ? 'OK' : 'Error',
				headers,
				body: [new Uint8Array(out.subarray(split + 4))]
			} as never;
		}
	};
}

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
	expect(await a.sync.push()).toEqual({ status: 'ok' });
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
		expect(await a.sync.push()).toEqual({ status: 'ok' });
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
		expect(await b.sync.push()).toEqual({ status: 'ok' });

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
		await expect(b.sync.push()).rejects.toMatchObject({ code: 'nothing-to-push' });
	});

	it('reports nothing-to-push when already up to date', async () => {
		const { b } = await twoClones();
		await expect(b.sync.push()).rejects.toMatchObject({ code: 'nothing-to-push' });
	});

	it('auto-merges non-overlapping edits from both sides', async () => {
		const { a, b } = await twoClones();
		write(a.dir, 'shared.md', '# Shared\n\nONE (a)\ntwo\nthree\n');
		await a.sync.push();
		write(b.dir, 'shared.md', '# Shared\n\none\ntwo\nTHREE (b)\n');
		write(b.dir, 'b-only.md', '# B\n');
		expect(await b.sync.push()).toEqual({ status: 'ok' });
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
		expect(await c.sync.push()).toEqual({ status: 'ok' });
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
		await expect(b.sync.push()).rejects.toMatchObject({ code: 'nothing-to-push' });
	});

	it('deletes what the remote deleted through a merge too', async () => {
		const { a, b } = await twoClones();
		write(a.dir, 'dir/x.md', '# X\n');
		await a.sync.push();
		await b.sync.pull();
		fs.rmSync(path.join(a.dir, 'dir'), { recursive: true });
		await a.sync.push();
		write(b.dir, 'b-only.md', '# B\n');
		expect(await b.sync.push()).toEqual({ status: 'ok' });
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
		expect(await b.sync.push()).toEqual({ status: 'ok' });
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
		await expect(b.sync.push()).resolves.toEqual({ status: 'ok' });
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

		expect(await b.sync.push()).toEqual({ status: 'ok' });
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
		expect(await c.sync.push()).toEqual({ status: 'ok' });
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
		expect(await a.sync.push()).toEqual({ status: 'ok' });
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
		expect(await a.sync.push()).toEqual({ status: 'ok' });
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
