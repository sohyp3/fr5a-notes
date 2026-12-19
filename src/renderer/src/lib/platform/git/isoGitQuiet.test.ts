import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import git, { type PromiseFsClient } from 'isomorphic-git';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createIsoGitSync, type IsoGitDeps } from './isoGit';
import { cgiHttp, TOKEN } from './testRemote';

// Syncs nobody watches, on a phone: a conflict, an edit, or an app stopped in the middle must
// cost nothing. `isoGit.test.ts` has the rest.

const OLD = Date.UTC(2020, 0, 1);
const URL = 'https://github.test/remote.git';
const SHARED = '# Shared\n\none\ntwo\nthree\n';
let tmp: string;

const cli = (...args: string[]) =>
	execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const onRemote = (file: string, repo = 'remote') =>
	cli('--git-dir', path.join(tmp, `${repo}.git`), 'show', `main:${file}`);
const subjects = (repo = 'remote') =>
	cli('--git-dir', path.join(tmp, `${repo}.git`), 'log', '--format=%s', 'main')
		.trim()
		.split('\n');

function device(name: string, deps: Partial<IsoGitDeps> = {}) {
	const dir = path.join(tmp, name);
	fs.mkdirSync(dir, { recursive: true });
	const at = (file: string) => path.join(dir, file);
	return {
		dir,
		sync: createIsoGitSync({ fs, http: cgiHttp(tmp), dir, getToken: async () => TOKEN, ...deps }),
		write(file: string, text: string | Uint8Array) {
			fs.mkdirSync(path.dirname(at(file)), { recursive: true });
			fs.writeFileSync(at(file), text);
		},
		read: (file: string) => fs.readFileSync(at(file), 'utf8'),
		has: (file: string) => fs.existsSync(at(file)),
		remove: (file: string) => fs.rmSync(at(file)),
		age: (file: string) => fs.utimesSync(at(file), OLD / 1000, OLD / 1000),
		mtime: (file: string) => fs.statSync(at(file)).mtimeMs,
		/** Nothing uncommitted, nothing left over from a merge. */
		clean: async () =>
			(await git.statusMatrix({ fs, dir })).every(([, ...s]) => s.join() === '1,1,1')
	};
}

/** Two phones that have the same notes; `b` can be given other parts to run on. */
async function twoPhones(deps: Partial<IsoGitDeps> = {}) {
	const a = device('a');
	await a.sync.connect(URL);
	a.write('shared.md', SHARED);
	a.write('quiet.md', '# Quiet\n');
	a.write('gone.md', '# Gone\n');
	await a.sync.push();
	const b = device('b', deps);
	await b.sync.connect(URL);
	return { a, b };
}

const MINE = SHARED.replace('two', 'two B');

beforeEach(() => {
	tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fr5a-isogit-quiet-'));
	for (const name of ['remote', 'server'])
		cli('init', '--quiet', '--bare', '--initial-branch=main', path.join(tmp, `${name}.git`));
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('a conflict', () => {
	/** A changed the line B changes, plus other notes; `b` hasn't synced since. */
	async function conflict() {
		const { a, b } = await twoPhones();
		a.write('shared.md', SHARED.replace('two', 'two A'));
		a.write('more/new.md', '# New\n');
		a.write('both.md', 'from A\n');
		a.remove('gone.md');
		await a.sync.push();
		b.write('shared.md', MINE);
		b.write('both.md', 'from B\n');
		for (const file of ['shared.md', 'quiet.md', 'both.md']) b.age(file);
		return { a, b };
	}
	const paths = ['both.md', 'shared.md'];

	it('is left alone by a background sync: nothing on disk changes', async () => {
		const { b } = await conflict();
		const res = await b.sync.push({ quiet: true });
		expect(res.status === 'blocked' && [...res.paths].sort()).toEqual(paths);
		expect([b.read('shared.md'), b.read('both.md')]).toEqual([MINE, 'from B\n']);
		expect([b.has('more/new.md'), b.has('gone.md')]).toEqual([false, true]);
		expect(b.mtime('shared.md')).toBe(OLD);
		expect(await b.sync.inMerge()).toBe(false);
		expect(await b.clean()).toBe(true);
		// The user's own sync opens it, and later background ones stay out of its way.
		expect((await b.sync.push()).status).toBe('conflict');
		expect((await b.sync.push({ quiet: true })).status).toBe('blocked');
	});

	it('puts no markers in the notes, and leaves every note its time', async () => {
		const { b } = await conflict();
		expect((await b.sync.pull()).status).toBe('conflict');
		expect([b.read('shared.md'), b.read('both.md')]).toEqual([MINE, 'from B\n']);
		expect([b.read('more/new.md'), b.has('gone.md')]).toEqual(['# New\n', false]);
		for (const file of ['shared.md', 'quiet.md', 'both.md']) expect(b.mtime(file)).toBe(OLD);
	});

	it('keeps what is written while it waits', async () => {
		const { b } = await conflict();
		await b.sync.pull();
		b.write('shared.md', `${MINE}written meanwhile\n`);
		b.write('quiet.md', '# Quiet\n\nedited\n');
		await b.sync.resolve([
			{ path: 'shared.md', pick: 'mine' },
			{ path: 'both.md', pick: 'theirs' }
		]);
		expect(b.read('shared.md')).toBe(`${MINE}written meanwhile\n`);
		expect(b.read('quiet.md')).toBe('# Quiet\n\nedited\n');
		expect(await b.sync.push()).toEqual({ status: 'ok', sent: true });
		expect(onRemote('shared.md')).toBe(`${MINE}written meanwhile\n`);
		expect(onRemote('quiet.md')).toBe('# Quiet\n\nedited\n');
		expect(onRemote('both.md')).toBe('from A\n');
	});

	it('cancelled keeps what was written since, and can be opened again', async () => {
		const { b } = await conflict();
		await b.sync.pull();
		b.write('shared.md', `${MINE}written meanwhile\n`);
		b.write('quiet.md', '# Quiet\n\nedited\n');
		b.write('more/new.md', '# New\n\nedited\n');
		b.write('mine.md', '# Mine\n');
		await b.sync.abort();
		expect(b.read('shared.md')).toBe(`${MINE}written meanwhile\n`);
		expect(b.read('both.md')).toBe('from B\n');
		expect(b.read('quiet.md')).toBe('# Quiet\n\nedited\n');
		expect(b.read('more/new.md')).toBe('# New\n\nedited\n');
		expect([b.read('mine.md'), b.read('gone.md')]).toEqual(['# Mine\n', '# Gone\n']);
		expect(await b.sync.inMerge()).toBe(false);

		const again = await b.sync.pull();
		expect(again.status === 'conflict' && again.files.map((f) => f.path).sort()).toEqual([
			'both.md',
			'more/new.md',
			'shared.md'
		]);
		await b.sync.resolve(
			['both.md', 'more/new.md', 'shared.md'].map((p) => ({ path: p, pick: 'mine' as const }))
		);
		expect((await b.sync.push()).status).toBe('ok');
		expect(onRemote('more/new.md')).toBe('# New\n\nedited\n');
	});

	it('takes the other side of a picture byte for byte', async () => {
		const { a, b } = await twoPhones();
		const picture = new Uint8Array([0xff, 0xd8, 0, 10, 0xfe, 0x80, 10]);
		a.write('photo.png', picture);
		await a.sync.push();
		b.write('photo.png', new Uint8Array([0xff, 1, 2, 10, 3]));
		expect((await b.sync.pull()).status).toBe('conflict');
		await b.sync.resolve([{ path: 'photo.png', pick: 'theirs' }]);
		expect(new Uint8Array(fs.readFileSync(path.join(b.dir, 'photo.png')))).toEqual(picture);
	});
});

describe('an app stopped in the middle of a sync', () => {
	/** A file system that stops for good at its `after`th write to a note, like a killed app. */
	function mortal(dir: string, after: number): { fs: PromiseFsClient; died(): boolean } {
		let left = after;
		let dead = false;
		const note = (p: string) => p.startsWith(dir) && !p.slice(dir.length).startsWith('/.git/');
		const guard =
			<A extends [string, ...unknown[]], R>(op: (...args: A) => Promise<R>, counts = false) =>
			async (...args: A): Promise<R> => {
				if (counts && note(args[0]) && left-- <= 0) dead = true;
				if (dead) throw new Error('killed');
				return op(...args);
			};
		const p = fs.promises;
		const promises = {
			readFile: guard(p.readFile as never),
			writeFile: guard(p.writeFile as never, true),
			unlink: guard(p.unlink as never, true),
			readdir: guard(p.readdir as never),
			mkdir: guard(p.mkdir as never),
			rmdir: guard(p.rmdir as never),
			stat: guard(p.stat as never),
			lstat: guard(p.lstat as never),
			readlink: guard(p.readlink as never),
			symlink: guard(p.symlink as never),
			chmod: guard(p.chmod as never),
			utimes: guard(p.utimes as never)
		};
		return { fs: { promises } as unknown as PromiseFsClient, died: () => dead };
	}

	for (const quiet of [true, false])
		it(`loses nothing of either side (${quiet ? 'background' : 'conflict'})`, async () => {
			let stopped = 0;
			for (let after = 0; ; after++) {
				fs.rmSync(tmp, { recursive: true, force: true });
				fs.mkdirSync(tmp);
				cli('init', '--quiet', '--bare', '--initial-branch=main', path.join(tmp, 'remote.git'));
				const { a, b } = await twoPhones();
				a.write('shared.md', SHARED.replace('one', 'one A'));
				a.write('quiet.md', '# Quiet\n\nfrom A\n');
				a.write('new.md', '# New\n');
				a.remove('gone.md');
				if (!quiet) a.write('both.md', 'from A\n');
				await a.sync.push();
				b.write('shared.md', SHARED.replace('three', 'three B'));
				b.write('mine.md', '# Mine\n');
				if (!quiet) b.write('both.md', 'from B\n');

				const phone = mortal(b.dir, after);
				await device('b', { fs: phone.fs })
					.sync.push({ quiet })
					.catch(() => {});

				// Opened again: something is written before the next sync.
				const next = device('b');
				next.write('later.md', '# Later\n');
				let res = await next.sync.push({ quiet });
				if (!quiet) {
					expect(res.status === 'conflict' && res.files.map((f) => f.path)).toEqual(['both.md']);
					expect(next.read('both.md')).toBe('from B\n');
					await next.sync.resolve([{ path: 'both.md', pick: 'theirs' }]);
					res = await next.sync.push();
				}
				expect(res).toEqual({ status: 'ok', sent: true });
				const both = SHARED.replace('one', 'one A').replace('three', 'three B');
				for (const read of [next.read, onRemote]) {
					expect(read('shared.md')).toBe(both);
					expect(read('quiet.md')).toBe('# Quiet\n\nfrom A\n');
					expect(read('new.md')).toBe('# New\n');
					expect(read('mine.md')).toBe('# Mine\n');
					expect(read('later.md')).toBe('# Later\n');
				}
				expect(next.has('gone.md')).toBe(false);
				expect(() => onRemote('gone.md')).toThrow();
				expect(await next.clean()).toBe(true);
				if (!phone.died()) break; // it got through: every place before was tried
				stopped++;
			}
			expect(stopped).toBeGreaterThan(3);
		}, 60_000);
});

it('writes notes only while saves wait', async () => {
	let alone = 0;
	const outside: string[] = [];
	const watched = {
		promises: {
			...fs.promises,
			writeFile: async (...args: Parameters<typeof fs.promises.writeFile>) => {
				const file = path.relative(path.join(tmp, 'b'), String(args[0]));
				if (!alone && !file.startsWith('.git')) outside.push(file);
				return fs.promises.writeFile(...args);
			}
		}
	};
	const { a, b } = await twoPhones({
		fs: watched as unknown as PromiseFsClient,
		alone: async (step) => {
			alone++;
			return step().finally(() => alone--);
		}
	});
	outside.length = 0; // the first clone has nothing to wait for
	a.write('shared.md', SHARED.replace('two', 'two A'));
	a.write('quiet.md', '# Quiet\n\nfrom A\n');
	await a.sync.push();
	b.write('shared.md', MINE);
	expect((await b.sync.pull()).status).toBe('conflict');
	await b.sync.abort();
	await b.sync.pull();
	await b.sync.resolve([{ path: 'shared.md', pick: 'theirs' }]);
	expect(b.read('quiet.md')).toBe('# Quiet\n\nfrom A\n');
	expect(outside).toEqual([]);
});

it('knows whether something here is not sent yet', async () => {
	const { b } = await twoPhones();
	expect(await b.sync.unsent()).toBe(false);
	expect(await device('none').sync.unsent()).toBe(false);
	b.write('x.md', 'x\n');
	await b.sync.pull(); // commits it
	expect(await b.sync.unsent()).toBe(true);
	await b.sync.push();
	expect(await b.sync.unsent()).toBe(false);
});

describe('moving to another remote', () => {
	const SERVER = 'https://github.test/server.git';

	/** The new remote starts with a commit of its own, as a hosted repo does. */
	async function moving() {
		const { a, b } = await twoPhones();
		const seed = device('seed');
		await seed.sync.connect(SERVER);
		seed.write('.gitignore', '.fr5a_trash/\n');
		await seed.sync.push();
		return { a, b };
	}

	it('is refused unless asked for, and changes nothing when it fails', async () => {
		const { a } = await moving();
		await expect(a.sync.connect(SERVER)).rejects.toThrow('already sync with');
		await expect(a.sync.connect('https://github.test/no.git', true)).rejects.toThrow();
		expect(await a.sync.remoteUrl()).toBe(URL);
		a.write('x.md', 'x\n');
		expect(await a.sync.push()).toEqual({ status: 'ok', sent: true });
		expect(onRemote('x.md')).toBe('x\n');
	});

	it('takes the history and the notes along, and leaves the old remote as it was', async () => {
		const { a, b } = await moving();
		for (const text of ['two\n', 'three\n']) {
			a.write('x.md', text);
			await a.sync.push();
		}
		const old = subjects();
		a.write('x.md', 'four\n'); // not sent anywhere yet
		await a.sync.connect(SERVER, true);
		expect(await a.sync.remoteUrl()).toBe(SERVER);
		expect(await a.sync.push()).toEqual({ status: 'ok', sent: true });
		expect(await a.sync.unsent()).toBe(false);
		expect(onRemote('x.md', 'server')).toBe('four\n');
		expect(onRemote('.gitignore', 'server')).toBe('.fr5a_trash/\n');
		// Both histories, whole, under one new commit.
		expect(subjects('server')).toHaveLength(old.length + 2);
		expect(subjects('server')).toEqual(expect.arrayContaining(old));
		expect(subjects()).toEqual(old);

		// The other phone follows, with an edit of its own.
		b.write('from-b.md', 'b\n');
		await b.sync.connect(SERVER, true);
		expect(await b.sync.push()).toEqual({ status: 'ok', sent: true });
		expect(b.read('x.md')).toBe('four\n');
		expect(onRemote('from-b.md', 'server')).toBe('b\n');
		expect(subjects('server')).toHaveLength(old.length + 3);
		expect(subjects()).toEqual(old);
	});

	it('never asks about a .gitignore: the lines of both stay', async () => {
		const { a, b } = await moving();
		// No new line at the end: the next one must not end up on the same line.
		a.write('.gitignore', '# mine\nprivate/');
		await a.sync.push();
		await a.sync.connect(SERVER, true);
		expect(await a.sync.push({ quiet: true })).toEqual({ status: 'ok', sent: true });
		expect(a.read('.gitignore')).toBe('# mine\nprivate/\n.fr5a_trash/\n');
		expect(onRemote('.gitignore', 'server')).toBe(a.read('.gitignore'));

		// Later ones merge the same way: both new lines stay, and a removed one is gone.
		await b.sync.connect(SERVER, true);
		await b.sync.push();
		b.write('.gitignore', 'private/\n.fr5a_trash/\nfrom-b/\n');
		await b.sync.push();
		a.write('.gitignore', `${a.read('.gitignore')}from-a/\n`);
		expect(await a.sync.push({ quiet: true })).toEqual({ status: 'ok', sent: true });
		expect(a.read('.gitignore')).toBe('private/\n.fr5a_trash/\nfrom-a/\nfrom-b/\n');
	});
});
