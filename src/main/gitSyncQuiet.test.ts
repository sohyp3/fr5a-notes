import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createGitSync } from './gitSync';
import { commit, git, has, NOTE, read, subjects, twoMachines, write } from './gitFixture';

// Syncs nobody watches: a conflict, an edit or a closed app in the middle must cost nothing.

const r = twoMachines();
const MINE = NOTE.replace('line two', 'line two FROM B');
const THEIRS = NOTE.replace('line two', 'line two FROM A');
const OLD = Date.UTC(2020, 0, 1);
const mtime = (dir: string, file: string) => fs.statSync(path.join(dir, file)).mtimeMs;
const age = (dir: string, file: string) =>
	fs.utimesSync(path.join(dir, file), OLD / 1000, OLD / 1000);
const merging = (dir: string) => has(dir, '.git/MERGE_HEAD');
const status = (dir: string) => git(dir, 'status', '--porcelain');

/** A and B change the same line; A sends it first (with `more` notes). */
async function makeConflict(more: Record<string, string> = {}): Promise<void> {
	write(r.a, 'note.md', THEIRS);
	for (const [file, text] of Object.entries(more)) write(r.a, file, text);
	await createGitSync(r.a).push();
	write(r.b, 'note.md', MINE);
}

/** Put a `git` before the real one on PATH while `run` runs; `sh` sees each command first. */
async function withGit<T>(sh: string, run: () => Promise<T>): Promise<T> {
	const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
	const bin = fs.mkdtempSync(path.join(r.tmp, 'bin-'));
	fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\n${sh}\nexec ${real} "$@"\n`, { mode: 0o755 });
	const saved = process.env.PATH;
	process.env.PATH = `${bin}:${saved}`;
	try {
		return await run();
	} finally {
		process.env.PATH = saved;
	}
}

describe('a background sync', () => {
	it('leaves a conflict alone: nothing on disk changes', async () => {
		await makeConflict({ 'more.md': 'more\n' });
		age(r.b, 'note.md');
		const sync = createGitSync(r.b);
		expect(await sync.push({ quiet: true })).toEqual({ status: 'blocked', paths: ['note.md'] });
		expect(read(r.b, 'note.md')).toBe(MINE);
		expect(mtime(r.b, 'note.md')).toBe(OLD);
		expect(has(r.b, 'more.md')).toBe(false);
		expect(merging(r.b)).toBe(false);
		// Committed here, so nothing is lost; the user's own sync opens the conflict.
		expect(status(r.b)).toBe('');
		expect((await sync.push()).status).toBe('conflict');
		expect(await sync.push({ quiet: true })).toEqual({ status: 'blocked', paths: ['note.md'] });
	});

	it('does so too with a git that can not tell beforehand', async () => {
		await makeConflict({ 'more.md': 'more\n' });
		age(r.b, 'note.md');
		const res = await withGit('[ "$1" = merge-tree ] && exit 129', () =>
			createGitSync(r.b).push({ quiet: true })
		);
		expect(res).toEqual({ status: 'blocked', paths: ['note.md'] });
		expect(read(r.b, 'note.md')).toBe(MINE);
		expect(mtime(r.b, 'note.md')).toBe(OLD);
		expect(has(r.b, 'more.md')).toBe(false);
		expect(merging(r.b)).toBe(false);
		expect(status(r.b)).toBe('');
	});

	it('keeps a note deleted here deleted when it was edited elsewhere', async () => {
		write(r.a, 'note.md', THEIRS);
		await createGitSync(r.a).push();
		fs.rmSync(path.join(r.b, 'note.md'));
		const sync = createGitSync(r.b);
		for (const old of [false, true]) {
			const res = await withGit(old ? '[ "$1" = merge-tree ] && exit 129' : '', () =>
				sync.push({ quiet: true })
			);
			expect(res).toEqual({ status: 'blocked', paths: ['note.md'] });
			expect(has(r.b, 'note.md')).toBe(false);
		}
		expect(await sync.pull()).toEqual({
			status: 'conflict',
			files: [{ path: 'note.md', mine: null, theirs: THEIRS }]
		});
		expect(has(r.b, 'note.md')).toBe(false);
		expect(await sync.resolve([{ path: 'note.md', pick: 'theirs' }])).toEqual({ status: 'ok' });
		expect(read(r.b, 'note.md')).toBe(THEIRS);
	});

	it('merges what is saved while it fetches', async () => {
		write(r.a, 'note.md', NOTE.replace('line one', 'line one FROM A'));
		await createGitSync(r.a).push();
		write(r.tmp, 'edited.md', NOTE.replace('line three', 'line three FROM B'));
		const save = `cp ${path.join(r.tmp, 'edited.md')} ${path.join(r.b, 'note.md')}`;
		const res = await withGit(`[ "$1" = fetch ] && ${save}`, () =>
			createGitSync(r.b).push({ quiet: true })
		);
		expect(res).toEqual({ status: 'ok', sent: true });
		expect(read(r.b, 'note.md')).toBe('# Note\n\nline one FROM A\nline two\nline three FROM B\n');
		expect(git(r.bare, 'show', 'main:note.md')).toBe(read(r.b, 'note.md'));
	});

	it('finishes a merge the app was closed in, but not one begun by hand', async () => {
		await makeConflict();
		const sync = createGitSync(r.b);
		await sync.pull();
		git(r.b, 'add', 'note.md'); // settled, then the app was gone before the commit
		expect(await sync.push({ quiet: true })).toEqual({ status: 'ok', sent: true });
		expect(git(r.bare, 'show', 'main:note.md')).toBe(MINE);

		await createGitSync(r.a).pull();
		write(r.a, 'note.md', 'A again\n');
		await createGitSync(r.a).push();
		write(r.b, 'note.md', 'B again\n');
		commit(r.b, 'b');
		git(r.b, 'fetch', '--quiet');
		expect(() => git(r.b, 'merge', 'origin/main')).toThrow();
		git(r.b, 'add', 'note.md');
		await expect(sync.push({ quiet: true })).rejects.toThrow('A merge is already in progress.');
		expect(merging(r.b)).toBe(true);
	});

	it('never joins a remote that turned into another project', async () => {
		const other = r.remote('stranger', 'strange.md', 'not yours\n', 'theirs');
		git(r.a, 'remote', 'set-url', 'origin', other);
		await expect(createGitSync(r.a).push({ quiet: true })).rejects.toThrow(/unrelated/);
		expect(subjects(other)).toEqual(['theirs']);
		expect(has(r.a, 'strange.md')).toBe(false);
	});

	it('knows whether something here is not sent yet', async () => {
		const sync = createGitSync(r.a);
		expect(await sync.unsent()).toBe(false);
		write(r.a, 'x.md', 'x\n');
		await sync.pull(); // commits it
		expect(await sync.unsent()).toBe(true);
		await sync.push();
		expect(await sync.unsent()).toBe(false);
	});
});

describe('while a conflict waits', () => {
	it('notes read as they did here, and what is written then stays', async () => {
		await makeConflict({ 'shared.md': 'from A\n' });
		const sync = createGitSync(r.b);
		expect((await sync.pull()).status).toBe('conflict');
		expect(read(r.b, 'note.md')).toBe(MINE); // no conflict markers
		write(r.b, 'note.md', `${MINE}written meanwhile\n`);
		write(r.b, 'shared.md', 'from A\nedited here\n');
		expect(await sync.resolve([{ path: 'note.md', pick: 'mine' }])).toEqual({ status: 'ok' });
		expect(read(r.b, 'note.md')).toBe(`${MINE}written meanwhile\n`);
		expect(read(r.b, 'shared.md')).toBe('from A\nedited here\n');
		expect(await sync.push()).toEqual({ status: 'ok', sent: true });
		expect(git(r.bare, 'show', 'main:note.md')).toBe(`${MINE}written meanwhile\n`);
		expect(git(r.bare, 'show', 'main:shared.md')).toBe('from A\nedited here\n');
	});

	it('cancelling keeps what was written since', async () => {
		write(r.a, 'shared.md', 'one\n\ntwo\n');
		await createGitSync(r.a).push();
		await createGitSync(r.b).pull();
		await makeConflict({ 'shared.md': 'one A\n\ntwo\n', 'other.md': 'from A\n' });
		const sync = createGitSync(r.b);
		expect((await sync.pull()).status).toBe('conflict');
		expect(read(r.b, 'shared.md')).toBe('one A\n\ntwo\n');
		write(r.b, 'note.md', `${MINE}written meanwhile\n`);
		write(r.b, 'shared.md', 'one A\n\ntwo B\n');
		write(r.b, 'new [1].md', 'new\n');
		await sync.abort();
		expect(merging(r.b)).toBe(false);
		expect(read(r.b, 'note.md')).toBe(`${MINE}written meanwhile\n`);
		expect(read(r.b, 'shared.md')).toBe('one A\n\ntwo B\n');
		expect(read(r.b, 'new [1].md')).toBe('new\n');
		expect(has(r.b, 'other.md')).toBe(false);
		// The next sync still finds the conflict, and settles the rest by itself.
		const again = await sync.pull();
		expect(again.status === 'conflict' && again.files.map((f) => f.path)).toEqual(['note.md']);
		expect(read(r.b, 'shared.md')).toBe('one A\n\ntwo B\n');
		expect(read(r.b, 'other.md')).toBe('from A\n');
	});
});
