import { afterAll, beforeAll, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Git for the sync tests, kept apart from this machine's own git settings. */
export const git = (cwd: string, ...args: string[]): string =>
	execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
export const write = (dir: string, file: string, text: string): void => {
	fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
	fs.writeFileSync(path.join(dir, file), text);
};
export const read = (dir: string, file: string): string =>
	fs.readFileSync(path.join(dir, file), 'utf8');
export const has = (dir: string, file: string): boolean => fs.existsSync(path.join(dir, file));
export const commit = (dir: string, message: string): void => {
	git(dir, 'add', '-A');
	git(dir, 'commit', '--quiet', '-m', message);
};
/** Commit subjects of `ref`, newest first. */
export const subjects = (dir: string, ref = 'main'): string[] =>
	git(dir, 'log', '--format=%s', ref).trim().split('\n');

export const NOTE = '# Note\n\nline one\nline two\nline three\n';

/** Two machines, `a` and `b`: clones of the same remote (`bare`) with one note, new for every test. */
export function twoMachines() {
	const at = { tmp: '', bare: '', a: '', b: '', clone, remote };
	let n = 0;

	function clone(url: string, name: string): string {
		const dir = path.join(at.tmp, `${name}${n}`);
		git(at.tmp, 'clone', '--quiet', url, dir);
		git(dir, 'config', 'user.name', name);
		git(dir, 'config', 'user.email', `${name}@test`);
		return dir;
	}

	/** Another remote, with one commit (`message`) that adds `file`. */
	function remote(name: string, file: string, text: string, message: string): string {
		const bare = path.join(at.tmp, `${name}${n}.git`);
		git(at.tmp, 'init', '--quiet', '--bare', bare);
		const seed = clone(bare, `${name}-seed`);
		write(seed, file, text);
		commit(seed, message);
		git(seed, 'push', '--quiet', '-u', 'origin', 'main');
		return bare;
	}

	beforeAll(() => {
		at.tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fr5a-git-'));
		write(at.tmp, 'gitconfig', '[init]\n\tdefaultBranch = main\n');
		process.env.GIT_CONFIG_GLOBAL = path.join(at.tmp, 'gitconfig');
		process.env.GIT_CONFIG_NOSYSTEM = '1';
	});
	afterAll(() => fs.rmSync(at.tmp, { recursive: true, force: true }));
	beforeEach(() => {
		n++;
		at.bare = remote('remote', 'note.md', NOTE, 'seed');
		at.a = clone(at.bare, 'a');
		at.b = clone(at.bare, 'b');
	});
	return at;
}
