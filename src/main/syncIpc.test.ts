import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { registerSyncHandlers } from './syncIpc';
import { Channels } from '../shared/types';
import type { ConflictFile, ResolveChoice, SyncResponse } from '../shared/types';
import { applyConflicts, cancelConflicts, initialDrafts } from '../renderer/src/lib/sync';

// Drives the real IPC handlers (as registered on ipcMain) against temp repos:
// a bare remote plus two clones. `invoke` stands in for ipcRenderer.invoke.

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
const status = (dir: string) => git(dir, 'status', '--porcelain');
const head = (dir: string) => git(dir, 'rev-parse', 'HEAD').trim();

function clone(name: string): string {
	const dir = path.join(tmp, name);
	git(tmp, 'clone', '--quiet', bare, dir);
	git(dir, 'config', 'user.name', name);
	git(dir, 'config', 'user.email', `${name}@test`);
	return dir;
}

/** Register the handlers for `root` on a fake ipcMain and record what main would do. */
function setup(root: string | null, token: string | null = null) {
	const secret = { token };
	const handlers = new Map<string, (e: unknown, ...args: unknown[]) => unknown>();
	const events: { channel: string; args: unknown[] }[] = [];
	const windows = { opened: [] as ConflictFile[][], closed: 0 };
	const controller = registerSyncHandlers(
		{ handle: (ch, fn) => handlers.set(ch, fn as (e: unknown, ...args: unknown[]) => unknown) },
		{
			getRoot: () => root,
			emit: (channel, ...args) => events.push({ channel, args }),
			openConflicts: (files) => windows.opened.push(files),
			closeConflicts: () => windows.closed++,
			trash: async (id) => fs.rmSync(path.join(root!, id), { force: true }),
			getToken: () => secret.token,
			setToken: (t) => {
				secret.token = t;
			}
		}
	);
	const invoke = <T = SyncResponse>(channel: string, ...args: unknown[]) =>
		Promise.resolve(handlers.get(channel)!({}, ...args)) as Promise<T>;
	// What the preload exposes to the conflict window.
	const api = {
		syncResolve: (choices: ResolveChoice[]) => invoke(Channels.syncResolve, choices),
		syncAbort: () => invoke(Channels.syncAbort)
	};
	return { invoke, events, windows, controller, api, handlers, secret };
}

beforeAll(() => {
	tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fr5a-ipc-'));
	const gitconfig = path.join(tmp, 'gitconfig');
	fs.writeFileSync(gitconfig, '[init]\n\tdefaultBranch = main\n');
	process.env.GIT_CONFIG_GLOBAL = gitconfig;
	process.env.GIT_CONFIG_NOSYSTEM = '1';
});

afterAll(() => {
	fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
	n++;
	bare = path.join(tmp, `remote${n}.git`);
	git(tmp, 'init', '--quiet', '--bare', bare);
	const seed = clone(`seed${n}`);
	write(seed, 'note.md', '# Note\n\nline one\nline two\nline three\n');
	write(seed, 'other.md', '# Other\n\nalpha\nbeta\n');
	git(seed, 'add', '-A');
	git(seed, 'commit', '--quiet', '-m', 'seed');
	git(seed, 'push', '--quiet', '-u', 'origin', 'main');
	a = clone(`a${n}`);
	b = clone(`b${n}`);
});

/** A and B edit the same lines of both notes; A pushes first. B then pulls through IPC. */
async function conflictOnB() {
	write(a, 'note.md', '# Note\n\nline one\nline two FROM A\nline three\n');
	write(a, 'other.md', '# Other\n\nalpha A\nbeta\n');
	expect((await setup(a).invoke(Channels.syncPush)).ok).toBe(true);
	write(b, 'note.md', '# Note\n\nline one\nline two FROM B\nline three\n');
	write(b, 'other.md', '# Other\n\nalpha B\nbeta\n');
	const ipc = setup(b);
	const res = await ipc.invoke(Channels.syncPull);
	expect(res).toMatchObject({ ok: true, result: { status: 'conflict' } });
	return ipc;
}

describe('sync IPC handlers', () => {
	it('signals a clean pull after hidden maps, assets and chats reach the receiving workspace', async () => {
		for (const dir of ['.fr5a/maps', '.fr5a/assets', '.fr5a/chats'])
			fs.mkdirSync(path.join(a, dir), { recursive: true });
		write(a, '.fr5a/maps/Ideas.canvas', '{"nodes":[],"edges":[]}');
		write(a, '.fr5a/assets/photo.png', 'image');
		write(a, '.fr5a/chats/Talk.md', '# Talk');
		await setup(a).invoke(Channels.syncPush);
		const ipc = setup(b);
		expect(await ipc.invoke(Channels.syncPull)).toEqual({ ok: true, result: { status: 'ok' } });
		expect(ipc.events.map((e) => e.channel)).toEqual([Channels.syncDone]);
		expect(read(b, '.fr5a/maps/Ideas.canvas')).toContain('nodes');
		expect(read(b, '.fr5a/assets/photo.png')).toBe('image');
		expect(read(b, '.fr5a/chats/Talk.md')).toBe('# Talk');
	});
	it('push commits and pushes, then emits sync:done', async () => {
		write(a, 'new.md', '# New\n');
		const ipc = setup(a);
		expect(await ipc.invoke(Channels.syncPush)).toEqual({ ok: true, result: { status: 'ok' } });
		expect(git(bare, 'show', 'main:new.md')).toBe('# New\n');
		expect(ipc.events.map((e) => e.channel)).toEqual([Channels.syncDone]);
	});

	it('a push with nothing to send still brings changes in and emits sync:done', async () => {
		write(a, 'note.md', '# Note\n\nfrom A\n');
		await setup(a).invoke(Channels.syncPush);
		const ipc = setup(b);
		expect(await ipc.invoke(Channels.syncPush)).toMatchObject({
			ok: false,
			error: { code: 'nothing-to-push' }
		});
		expect(read(b, 'note.md')).toBe('# Note\n\nfrom A\n');
		expect(ipc.events.map((e) => e.channel)).toEqual([Channels.syncDone]);
	});

	it('clean pull updates files on disk and emits sync:done (renderer reloads notes)', async () => {
		write(a, 'note.md', '# Note\n\nchanged by A\n');
		await setup(a).invoke(Channels.syncPush);
		const ipc = setup(b);
		expect(await ipc.invoke(Channels.syncPull)).toEqual({ ok: true, result: { status: 'ok' } });
		expect(read(b, 'note.md')).toBe('# Note\n\nchanged by A\n');
		expect(ipc.events.map((e) => e.channel)).toEqual([Channels.syncDone]);
		expect(ipc.windows.opened).toHaveLength(0);
	});

	it('a conflict emits sync:conflict with the file list and opens the conflict window', async () => {
		const ipc = await conflictOnB();
		const conflict = ipc.events.find((e) => e.channel === Channels.syncConflict);
		const files = conflict!.args[0] as ConflictFile[];
		expect(files.map((f) => f.path).sort()).toEqual(['note.md', 'other.md']);
		expect(ipc.windows.opened).toHaveLength(1);
		expect(ipc.events.some((e) => e.channel === Channels.syncDone)).toBe(false);
		// The conflict window fetches the same list.
		expect(await ipc.invoke<ConflictFile[]>(Channels.syncConflicts)).toEqual(files);
	});

	it('reports nothing-to-push as an error', async () => {
		const res = await setup(a).invoke(Channels.syncPush);
		expect(res).toMatchObject({ ok: false, error: { code: 'nothing-to-push' } });
	});

	it('reports a missing remote', async () => {
		const solo = path.join(tmp, `solo${n}`);
		git(tmp, 'init', '--quiet', solo);
		write(solo, 'x.md', 'x\n');
		const res = await setup(solo).invoke(Channels.syncPush);
		expect(res).toMatchObject({ ok: false, error: { code: 'no-remote' } });
		expect(fs.existsSync(path.join(solo, 'x.md'))).toBe(true);
	});

	it('reports git missing from PATH', async () => {
		const saved = process.env.PATH;
		process.env.PATH = path.join(tmp, 'empty-bin');
		try {
			const res = await setup(a).invoke(Channels.syncPull);
			expect(res).toMatchObject({ ok: false, error: { code: 'no-git' } });
		} finally {
			process.env.PATH = saved;
		}
	});

	it('reports an authentication failure without prompting', async () => {
		// An HTTP remote that demands credentials; git must fail fast, not prompt.
		const server = http.createServer((_req, res) => {
			res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="git"' });
			res.end();
		});
		await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
		try {
			const port = (server.address() as AddressInfo).port;
			git(a, 'remote', 'set-url', 'origin', `http://127.0.0.1:${port}/notes.git`);
			const res = await setup(a).invoke(Channels.syncPull);
			expect(res).toMatchObject({ ok: false, error: { code: 'auth' } });
		} finally {
			server.close();
		}
	});

	it('reports no-workspace when no folder is open, and rejects concurrent syncs', async () => {
		expect(await setup(null).invoke(Channels.syncPull)).toMatchObject({
			ok: false,
			error: { code: 'no-workspace' }
		});
		const ipc = setup(a);
		const [first, second] = await Promise.all([
			ipc.invoke(Channels.syncPull),
			ipc.invoke(Channels.syncPull)
		]);
		expect(first.ok).toBe(true);
		expect(second).toMatchObject({ ok: false, error: { code: 'busy' } });
	});
});

const TOKEN = 'vault_test_token';
const AUTH = `Basic ${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')}`;

/**
 * Smart-HTTP remote over `tmp` (git http-backend as CGI) that refuses any
 * request without the token's header. Records the headers it saw.
 */
async function authServer(
	seen: string[]
): Promise<{ url: (repo: string) => string; close(): void }> {
	const server = http.createServer((req, res) => {
		seen.push(req.headers.authorization ?? '');
		if (req.headers.authorization !== AUTH) {
			res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="git"' });
			res.end();
			return;
		}
		const url = new URL(req.url ?? '/', 'http://x');
		const child = spawn('git', ['http-backend'], {
			env: {
				...process.env,
				GIT_PROJECT_ROOT: tmp,
				GIT_HTTP_EXPORT_ALL: '1',
				REMOTE_USER: 'test',
				REQUEST_METHOD: req.method ?? 'GET',
				PATH_INFO: decodeURIComponent(url.pathname),
				QUERY_STRING: url.search.slice(1),
				CONTENT_TYPE: req.headers['content-type'] ?? '',
				HTTP_CONTENT_ENCODING: req.headers['content-encoding'] ?? '',
				GIT_PROTOCOL: String(req.headers['git-protocol'] ?? '')
			}
		});
		req.pipe(child.stdin);
		const out: Buffer[] = [];
		child.stdout.on('data', (c: Buffer) => out.push(c));
		child.on('close', () => {
			const all = Buffer.concat(out);
			const split = all.indexOf('\r\n\r\n');
			let code = 200;
			const headers: Record<string, string> = {};
			for (const line of all.subarray(0, split).toString().split('\r\n')) {
				const i = line.indexOf(':');
				const k = line.slice(0, i).trim();
				const v = line.slice(i + 1).trim();
				if (k.toLowerCase() === 'status') code = parseInt(v, 10);
				else if (k) headers[k] = v;
			}
			res.writeHead(code, headers);
			res.end(all.subarray(split + 4));
		});
	});
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	const port = (server.address() as AddressInfo).port;
	return {
		url: (repo) => `http://127.0.0.1:${port}/${path.basename(repo)}`,
		close: () => server.close()
	};
}

describe('sync setup (URL + token)', () => {
	const fileUrl = () => `file://${bare}`;

	it('clones into an empty notes folder', async () => {
		const dir = path.join(tmp, `empty${n}`);
		fs.mkdirSync(dir);
		const ipc = setup(dir);
		const res = await ipc.invoke(Channels.syncSetup, fileUrl(), '');
		expect(res).toEqual({ ok: true, result: { status: 'ok' } });
		expect(read(dir, 'note.md')).toContain('line two');
		expect(await ipc.invoke(Channels.syncStatus)).toEqual({ remote: fileUrl(), hasToken: false });
	});

	it('keeps the notes of a folder that has some, and pushes them', async () => {
		const dir = path.join(tmp, `local${n}`);
		fs.mkdirSync(dir);
		write(dir, 'mine.md', '# Mine\n\nkept\n');
		const ipc = setup(dir);
		expect(await ipc.invoke(Channels.syncSetup, fileUrl(), '')).toMatchObject({ ok: true });
		expect(read(dir, 'mine.md')).toBe('# Mine\n\nkept\n');
		expect(read(dir, 'note.md')).toContain('line one');
		expect(await ipc.invoke(Channels.syncPush)).toMatchObject({ ok: true });
		git(a, 'pull', '--quiet');
		expect(read(a, 'mine.md')).toBe('# Mine\n\nkept\n');
	});

	it('refuses a repo that already syncs with another remote', async () => {
		const other = path.join(tmp, `other${n}.git`);
		git(tmp, 'init', '--quiet', '--bare', other);
		const before = head(a);
		const res = await setup(a).invoke(Channels.syncSetup, `file://${other}`, '');
		expect(res).toMatchObject({ ok: false, error: { code: 'git' } });
		expect((res as { error: { message: string } }).error.message).toContain(bare);
		expect(git(a, 'remote', 'get-url', 'origin').trim()).toBe(bare);
		expect(head(a)).toBe(before);
	});

	it('rejects a URL git cannot sync with', async () => {
		const res = await setup(a).invoke(Channels.syncSetup, 'not a url', 'tok');
		expect(res).toMatchObject({ ok: false, error: { code: 'no-remote' } });
	});

	it('sends the token as a header to every remote command, never into .git/config', async () => {
		const seen: string[] = [];
		const server = await authServer(seen);
		try {
			const dir = path.join(tmp, `token${n}`);
			fs.mkdirSync(dir);
			const ipc = setup(dir);
			const url = server.url(bare);
			expect(await ipc.invoke(Channels.syncSetup, url, TOKEN)).toEqual({
				ok: true,
				result: { status: 'ok' }
			});
			expect(ipc.secret.token).toBe(TOKEN);
			expect(read(dir, 'note.md')).toContain('line one');
			write(dir, 'new.md', '# New\n');
			expect(await ipc.invoke(Channels.syncPush)).toMatchObject({ ok: true });
			git(a, 'pull', '--quiet');
			expect(read(a, 'new.md')).toBe('# New\n');
			expect(seen.length).toBeGreaterThan(0);
			expect(seen.every((h) => h === AUTH)).toBe(true);
			const config = fs.readFileSync(path.join(dir, '.git', 'config'), 'utf8');
			expect(config).not.toContain(TOKEN);
			expect(config).not.toContain(AUTH.slice(6));
			expect(await ipc.invoke(Channels.syncStatus)).toEqual({ remote: url, hasToken: true });

			// Forgetting the token: the remote refuses, nothing prompts.
			await ipc.invoke(Channels.syncForgetToken);
			expect(ipc.secret.token).toBeNull();
			expect(await ipc.invoke(Channels.syncPull)).toMatchObject({
				ok: false,
				error: { code: 'auth' }
			});
		} finally {
			server.close();
		}
	});
});

describe('conflict window handlers', () => {
	it('Apply resolves each file with its choice (mine / manual), closes the window, reloads notes', async () => {
		const ipc = await conflictOnB();
		const files = await ipc.invoke<ConflictFile[]>(Channels.syncConflicts);
		const drafts = initialDrafts(files);
		// Manual edit is prefilled with both versions.
		expect(drafts['other.md'].manual).toContain('alpha B');
		expect(drafts['other.md'].manual).toContain('alpha A');
		drafts['note.md'].pick = 'mine';
		drafts['other.md'].pick = 'manual';
		drafts['other.md'].manual = '# Other\n\nalpha A+B\nbeta\n';

		const res = await applyConflicts(ipc.api, files, drafts);
		expect(res).toEqual({ ok: true, result: { status: 'ok' } });
		expect(read(b, 'note.md')).toBe('# Note\n\nline one\nline two FROM B\nline three\n');
		expect(read(b, 'other.md')).toBe('# Other\n\nalpha A+B\nbeta\n');
		expect(status(b)).toBe('');
		expect(fs.existsSync(path.join(b, '.git', 'MERGE_HEAD'))).toBe(false);
		expect(ipc.windows.closed).toBe(1);
		expect(ipc.events.at(-1)?.channel).toBe(Channels.syncDone);
		// Closing the (already closed) window later must not abort anything.
		const merged = head(b);
		await ipc.controller.abortPending();
		expect(head(b)).toBe(merged);
	});

	it('Apply with "theirs" takes the remote side', async () => {
		const ipc = await conflictOnB();
		const files = await ipc.invoke<ConflictFile[]>(Channels.syncConflicts);
		const drafts = initialDrafts(files);
		for (const f of files) drafts[f.path].pick = 'theirs';

		expect(await applyConflicts(ipc.api, files, drafts)).toMatchObject({ ok: true });
		expect(read(b, 'note.md')).toBe('# Note\n\nline one\nline two FROM A\nline three\n');
		expect(read(b, 'other.md')).toBe('# Other\n\nalpha A\nbeta\n');
		expect(status(b)).toBe('');
	});

	it('Cancel aborts the merge, restoring local content, and closes the window', async () => {
		const ipc = await conflictOnB();
		expect(read(b, 'note.md')).toContain('<<<<<<<');

		expect(await cancelConflicts(ipc.api)).toEqual({ ok: true, result: { status: 'ok' } });
		expect(read(b, 'note.md')).toBe('# Note\n\nline one\nline two FROM B\nline three\n');
		expect(read(b, 'other.md')).toBe('# Other\n\nalpha B\nbeta\n');
		expect(status(b)).toBe('');
		expect(fs.existsSync(path.join(b, '.git', 'MERGE_HEAD'))).toBe(false);
		expect(ipc.windows.closed).toBe(1);
		expect(ipc.events.at(-1)?.channel).toBe(Channels.syncDone);
	});

	it('hold undoes a waiting merge and keeps syncs out until released', async () => {
		write(a, 'f.md', 'from a\n');
		await setup(a).invoke(Channels.syncPush);
		write(b, 'f.md', 'from b\n');
		const main = setup(b);
		await main.invoke(Channels.syncPull);
		expect(main.windows.opened).toHaveLength(1);

		const release = await main.controller.hold();
		expect(main.windows.closed).toBe(1);
		expect(read(b, 'f.md')).toBe('from b\n');
		expect(await main.invoke(Channels.syncConflicts)).toEqual([]);
		expect(await main.invoke(Channels.syncPull)).toMatchObject({ error: { code: 'busy' } });
		release();
		expect(await main.invoke(Channels.syncPull)).toMatchObject({ result: { status: 'conflict' } });
	});

	it('hold waits for a sync that is running', async () => {
		write(a, 'f.md', 'from a\n');
		const main = setup(a);
		const push = main.invoke(Channels.syncPush);
		(await main.controller.hold())();
		expect(await Promise.race([push, 'still running'])).toMatchObject({ ok: true });
	});

	it('closing the conflict window from its frame aborts the pending merge', async () => {
		const ipc = await conflictOnB();
		await ipc.controller.abortPending();
		expect(read(b, 'note.md')).toBe('# Note\n\nline one\nline two FROM B\nline three\n');
		expect(status(b)).toBe('');
	});
});
