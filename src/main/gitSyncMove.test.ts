import { beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { createGitSync } from './gitSync';
import { commit, git, NOTE, read, subjects, twoMachines, write } from './gitFixture';

// From one remote to another (GitHub to a hosted repo): both histories stay whole.

const r = twoMachines();
/** The new remote, with its own first commit on `main`, as a hosted repo starts. */
let server: string;

beforeEach(() => {
	server = r.remote('server', '.gitignore', '.fr5a_trash/\n', 'Create vault');
	// The old one: a branch of its own name, with commits made by hand and by the app.
	git(r.a, 'switch', '--quiet', '-c', 'sigma');
	write(r.a, 'x.md', 'one\n');
	commit(r.a, 'by hand');
	git(r.a, 'push', '--quiet', '-u', 'origin', 'sigma');
});

describe('moving to another remote', () => {
	it('is refused unless asked for', async () => {
		await expect(createGitSync(r.a).connect(server)).rejects.toThrow(/already syncs with/);
		expect(await createGitSync(r.a).remoteUrl()).toBe(r.bare);
	});

	it('takes the history and the notes along, and leaves the old remote as it was', async () => {
		const sync = createGitSync(r.a);
		for (const text of ['two\n', 'three\n']) {
			write(r.a, 'x.md', text);
			await sync.push();
		}
		write(r.a, 'x.md', 'four\n'); // not sent anywhere yet
		const before = git(r.bare, 'for-each-ref');
		const old = subjects(r.bare, 'sigma');

		await sync.connect(server, true);
		expect(await sync.remoteUrl()).toBe(server);
		expect(await sync.unsent()).toBe(true);
		expect(await sync.push()).toEqual({ status: 'ok', sent: true });
		expect(await sync.unsent()).toBe(false);

		expect(git(server, 'show', 'main:x.md')).toBe('four\n');
		expect(git(server, 'show', 'main:.gitignore')).toBe('.fr5a_trash/\n');
		// Both histories, whole, under one new commit.
		expect(subjects(server)).toEqual(expect.arrayContaining(['Create vault', ...old]));
		expect(subjects(server)).toHaveLength(old.length + 2);
		expect(git(r.bare, 'for-each-ref')).toBe(before);
		expect(git(r.a, 'remote', 'get-url', 'origin').trim()).toBe(r.bare);
		expect(git(r.a, 'branch', '--show-current').trim()).toBe('sigma');

		// From here on it syncs there like any other.
		write(r.a, 'x.md', 'five\n');
		expect(await sync.push({ quiet: true })).toEqual({ status: 'ok', sent: true });
		expect(subjects(server)).toHaveLength(old.length + 3);
		expect(git(r.bare, 'for-each-ref')).toBe(before);
	});

	it('never asks about a .gitignore: the lines of both stay', async () => {
		write(r.a, '.gitignore', 'private/\n');
		commit(r.a, 'ignore by hand');
		write(r.a, '.git/info/attributes', '*.png binary');
		const sync = createGitSync(r.a);
		await sync.connect(server, true);
		// In the background too: there is nothing to choose.
		expect(await sync.push({ quiet: true })).toEqual({ status: 'ok', sent: true });
		for (const line of ['private/\n', '.fr5a_trash/\n'])
			expect(git(server, 'show', 'main:.gitignore')).toContain(line);
		expect(read(r.a, '.git/info/attributes')).toBe('*.png binary\n.gitignore merge=union\n');

		// Later ones merge the same way, and the rule is written once.
		const b = r.clone(server, 'b-moved');
		write(b, '.gitignore', `${read(b, '.gitignore')}from-b/\n`);
		await createGitSync(b).push();
		write(r.a, '.gitignore', `${read(r.a, '.gitignore')}from-a/\n`);
		expect(await sync.push({ quiet: true })).toEqual({ status: 'ok', sent: true });
		expect(read(r.a, '.gitignore')).toMatch(/from-a\/\n/);
		expect(read(r.a, '.gitignore')).toMatch(/from-b\/\n/);
		expect(read(r.a, '.git/info/attributes').match(/union/g)).toHaveLength(1);
	});

	it('keeps the old history whole when the old remote was ahead of this device', async () => {
		git(r.b, 'fetch', '--quiet');
		git(r.b, 'switch', '--quiet', 'sigma');
		write(r.b, 'from-b.md', 'b\n');
		commit(r.b, 'b by hand');
		git(r.b, 'push', '--quiet');
		git(r.a, 'fetch', '--quiet'); // known here, not merged
		write(r.a, 'x.md', 'mine\n');
		const sync = createGitSync(r.a);
		await sync.connect(server, true);
		await sync.push();
		expect(subjects(server)).toEqual(expect.arrayContaining(['by hand', 'seed', 'Create vault']));
		expect(git(server, 'show', 'main:x.md')).toBe('mine\n');

		// The other device follows with what only it had.
		await createGitSync(r.b).connect(server, true);
		expect((await createGitSync(r.b).push()).status).toBe('ok');
		expect(subjects(server)).toContain('b by hand');
		expect(read(r.b, 'x.md')).toBe('mine\n');
		expect(git(server, 'show', 'main:from-b.md')).toBe('b\n');
	});

	it('goes back to a remote it had', async () => {
		const sync = createGitSync(r.a);
		await sync.connect(server, true);
		await sync.push();
		await sync.connect(r.bare, true);
		expect(await sync.remoteUrl()).toBe(r.bare);
		expect(git(r.a, 'remote').trim().split('\n').sort()).toEqual(['fr5a', 'origin']);
		write(r.a, 'x.md', 'back\n');
		expect(await sync.push()).toEqual({ status: 'ok', sent: true });
		expect(git(r.bare, 'show', 'sigma:x.md')).toBe('back\n');
	});

	it('changes nothing when the new remote can not be reached', async () => {
		const sync = createGitSync(r.a);
		await expect(sync.connect(path.join(r.tmp, 'nowhere.git'), true)).rejects.toThrow();
		expect(await sync.remoteUrl()).toBe(r.bare);
		expect(git(r.a, 'remote').trim()).toBe('origin');
	});

	it('waits until an open conflict is settled', async () => {
		git(r.b, 'fetch', '--quiet');
		git(r.b, 'switch', '--quiet', 'sigma');
		write(r.a, 'note.md', NOTE.replace('two', 'A'));
		await createGitSync(r.a).push();
		write(r.b, 'note.md', NOTE.replace('two', 'B'));
		const sync = createGitSync(r.b);
		expect((await sync.pull()).status).toBe('conflict');
		await expect(sync.connect(server, true)).rejects.toThrow('Settle the open conflict first');
		expect(await sync.remoteUrl()).toBe(r.bare);
	});
});
