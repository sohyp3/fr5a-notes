import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as pgp from 'openpgp';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUpdater, installKind, runCommand, startAfter, type UpdaterHost } from './updater';

const URL = 'https://updates.example/app';
const PACMAN = { code: 0, out: 'fr5a-notes\n', err: '' };
const NOT_MINE = { code: 1, out: '', err: '' };

let key: string;
let sign: (text: string) => Promise<string>;
beforeAll(async () => {
	const made = await pgp.generateKey({ userIDs: [{ name: 'test' }], format: 'object' });
	key = made.publicKey.armor();
	sign = async (text) =>
		pgp.sign({
			message: await pgp.createCleartextMessage({ text }),
			signingKeys: made.privateKey
		});
});

let dir: string;
beforeEach(async () => {
	dir = await fs.mkdtemp(path.join(tmpdir(), 'fr5a-updater-'));
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

const bytes = Buffer.from('a whole new fr5a'.repeat(5000));
const sha256 = createHash('sha256').update(bytes).digest('hex');
const file = (name: string) => ({ name, size: bytes.length, sha256 });

/** An updates folder with `release` in it, and a computer fr5a 0.6.0 was installed on with pacman. */
async function setup(release: object = {}, over: Partial<UpdaterHost> = {}) {
	const text = JSON.stringify({
		schema: 1,
		app: 'com.fr5a.notes',
		version: '0.7.0',
		files: {
			appimage: file('fr5a-0.7.0.AppImage'),
			pacman: file('fr5a-0.7.0.pacman'),
			deb: file('fr5a_0.7.0.deb')
		},
		...release
	});
	const web: Record<string, string> = {
		'manifest.json.asc': await sign(text)
	};
	const host = {
		url: URL,
		key,
		app: 'com.fr5a.notes',
		package: 'fr5a-notes',
		version: '0.6.0',
		execPath: '/opt/fr5a/fr5a',
		env: {},
		dir: path.join(dir, 'updates'),
		text: vi.fn(async ({ url }: { url: string }) => {
			const body = web[url.slice(URL.length + 1)];
			return { status: body === undefined ? 404 : 200, headers: {}, body: body ?? '' };
		}),
		download: vi.fn(async () => new Response(bytes)),
		run: vi.fn<UpdaterHost['run']>(async (cmd) =>
			cmd === '/usr/bin/pacman' ? PACMAN : { code: 0, out: '', err: '' }
		),
		restart: vi.fn(),
		progress: vi.fn(),
		...over
	};
	return { host, web, updater: createUpdater(host) };
}

describe('installKind', () => {
	const ask = (run: UpdaterHost['run'], env = {}, execPath = '/opt/fr5a/fr5a') =>
		installKind({ env, execPath, package: 'fr5a-notes', run });

	it('asks the package managers whose the binary is', async () => {
		expect(await ask(async () => PACMAN)).toBe('pacman');
		expect(
			await ask(async (cmd) =>
				cmd.endsWith('dpkg-query')
					? { code: 0, out: 'fr5a-notes: /opt/fr5a/fr5a\n', err: '' }
					: NOT_MINE
			)
		).toBe('deb');
	});

	it('leaves other packages, and a copy nobody installed, alone', async () => {
		expect(await ask(async () => ({ code: 0, out: 'fr5a-bin\n', err: '' }))).toBeNull();
		expect(await ask(async () => ({ code: -1, out: '', err: '' }))).toBeNull();
	});

	it('is an AppImage only from inside one', async () => {
		const env = { APPIMAGE: '/home/me/Term.AppImage', APPDIR: '/tmp/.mount_Term' };
		const none = async () => NOT_MINE;
		expect(await ask(none, env, '/tmp/.mount_Term/fr5a')).toBe('appimage');
		// Started from a terminal that is an AppImage.
		expect(await ask(none, env)).toBeNull();
	});
});

describe('startAfter', () => {
	it('waits for the app to close, then starts the new one with the same arguments', async () => {
		const dir = await fs.mkdtemp(path.join(tmpdir(), 'fr5a-restart-'));
		const out = path.join(dir, 'out');
		const old = spawn('/bin/sleep', ['30']);
		startAfter(old.pid!, '/bin/sh', ['-c', 'printf "%s|" "$@" > "$0"', out, 'a b', '--x']);
		await new Promise((r) => setTimeout(r, 500));
		await expect(fs.readFile(out)).rejects.toThrow();
		old.kill();
		await vi.waitFor(async () => expect(await fs.readFile(out, 'utf8')).toBe('a b|--x|'), 5000);
		await fs.rm(dir, { recursive: true });
	});
});

describe('runCommand', () => {
	it('answers with the exit code, and -1 for a command that is not there', async () => {
		expect(await runCommand('/bin/sh', ['-c', 'echo hi; exit 3'])).toMatchObject({
			code: 3,
			out: 'hi\n'
		});
		expect((await runCommand('/nothing/here', [])).code).toBe(-1);
	});
});

describe('check', () => {
	it('asks for nothing in a build without an updates folder', async () => {
		const { host, updater } = await setup({}, { url: '' });
		expect(await updater.can()).toBe(false);
		expect(await updater.check()).toEqual({ ok: true, found: null });
		expect(host.text).not.toHaveBeenCalled();
		expect(host.run).not.toHaveBeenCalled();
	});

	it('asks for nothing when somebody else installs this copy', async () => {
		const { host, updater } = await setup({}, { run: vi.fn(async () => NOT_MINE) });
		expect(await updater.can()).toBe(false);
		expect(await updater.check()).toEqual({ ok: true, found: null });
		expect(host.text).not.toHaveBeenCalled();
	});

	it('finds a newer version and what is new in it', async () => {
		const { updater } = await setup({ notes: ' Sync by itself. ' });
		expect(await updater.can()).toBe(true);
		expect(await updater.check()).toEqual({
			ok: true,
			found: { version: '0.7.0', notes: 'Sync by itself.' }
		});
	});

	it('is quiet when this is the newest, or the release has no file for this install', async () => {
		for (const release of [{ version: '0.6.0' }, { version: '0.5.9' }, { files: {} }]) {
			const { updater } = await setup(release);
			expect(await updater.check()).toEqual({ ok: true, found: null });
		}
	});

	it('refuses a list somebody changed or signed with another key', async () => {
		const { web, updater } = await setup();
		const good = web['manifest.json.asc'];
		web['manifest.json.asc'] = good.replace(sha256, '0'.repeat(64));
		expect(await updater.check()).toMatchObject({ ok: false, error: /aren’t signed by fr5a/ });

		const other = await pgp.generateKey({ userIDs: [{ name: 'other' }], format: 'object' });
		web['manifest.json.asc'] = await pgp.sign({
			message: await pgp.readCleartextMessage({ cleartextMessage: good }),
			signingKeys: other.privateKey
		});
		expect(await updater.check()).toMatchObject({ ok: false, error: /aren’t signed by fr5a/ });
	});

	it('says so when there is nothing there yet, or no network', async () => {
		const { web, updater } = await setup();
		// What a web app's host answers for an address it doesn't know.
		web['manifest.json.asc'] = '<!doctype html>';
		expect(await updater.check()).toMatchObject({ ok: false, error: /aren’t available now/ });
		const offline = await setup({}, { text: () => Promise.reject(new Error('net::ERR')) });
		expect(await offline.updater.check()).toMatchObject({ ok: false, error: /Can’t reach/ });
	});

	it('refuses another app’s release, though the same key signed it', async () => {
		const { updater } = await setup({ app: 'ai.other.app' });
		expect(await updater.check()).toMatchObject({ ok: false });
	});
});

describe('install with a package manager', () => {
	it('downloads, asks for the password once, and restarts', async () => {
		const { host, updater } = await setup();
		await updater.check();
		expect(await updater.install()).toEqual({ ok: true });
		const at = path.join(host.dir, 'fr5a-0.7.0.pacman');
		expect(await fs.readFile(at)).toEqual(bytes);
		expect(host.download).toHaveBeenCalledWith(`${URL}/fr5a-0.7.0.pacman`, expect.anything());
		expect(host.run).toHaveBeenLastCalledWith('/usr/bin/pkexec', [
			'--disable-internal-agent',
			'/usr/bin/pacman',
			'-U',
			'--noconfirm',
			at
		]);
		expect(host.restart).toHaveBeenCalledExactlyOnceWith('/opt/fr5a/fr5a');
		expect(host.progress).toHaveBeenLastCalledWith(1);
	});

	it('a closed password dialog changes nothing, and the next try does not download again', async () => {
		let code = 126;
		const { host, updater } = await setup(
			{},
			{
				run: vi.fn(async (cmd) =>
					cmd === '/usr/bin/pacman' ? PACMAN : { code, out: '', err: 'Request dismissed' }
				)
			}
		);
		await updater.check();
		expect(await updater.install()).toEqual({ ok: false, error: null });
		expect(host.restart).not.toHaveBeenCalled();
		code = 0;
		expect(await updater.install()).toEqual({ ok: true });
		expect(host.download).toHaveBeenCalledTimes(1);
		expect(host.restart).toHaveBeenCalledTimes(1);
	});

	it('gives the command where no password dialog exists, and the reason when it fails', async () => {
		let answer = { code: 127, out: '', err: 'No authentication agent found.' };
		const run = async (cmd: string) => (cmd === '/usr/bin/pacman' ? PACMAN : answer);
		const { host, updater } = await setup({}, { run });
		await updater.check();
		expect(await updater.install()).toEqual({
			ok: false,
			error: `Your computer couldn’t ask for your password. Run this in a terminal: sudo pacman -U '${host.dir}/fr5a-0.7.0.pacman'`
		});
		answer = { code: 127, out: '', err: 'Not authorized\n\nThis incident has been reported.' };
		expect(await updater.install()).toEqual({
			ok: false,
			error: 'The password wasn’t accepted. Try again.'
		});
		answer = { code: 1, out: '', err: 'loading packages...\nerror: unable to lock database\n' };
		expect(await updater.install()).toEqual({
			ok: false,
			error: 'The update wasn’t installed. error: unable to lock database'
		});
		expect(host.restart).not.toHaveBeenCalled();
	});

	it('never installs a file that is not exactly the one in the list', async () => {
		const changed = Buffer.from(bytes);
		changed[10] ^= 1;
		for (const body of [changed, bytes.subarray(1), Buffer.concat([bytes, bytes])]) {
			const { host, updater } = await setup({}, { download: async () => new Response(body) });
			await updater.check();
			expect(await updater.install()).toMatchObject({ ok: false, error: /damaged/ });
			expect(host.run).not.toHaveBeenCalledWith('/usr/bin/pkexec', expect.anything());
			expect(await fs.readdir(host.dir)).toEqual([]);
		}
	});

	it('gets a file again that was changed while it waited', async () => {
		const { host, updater } = await setup();
		await updater.check();
		await fs.mkdir(host.dir, { recursive: true });
		await fs.writeFile(path.join(host.dir, 'fr5a-0.7.0.pacman'), 'something else');
		expect(await updater.install()).toEqual({ ok: true });
		expect(host.download).toHaveBeenCalledTimes(1);
	});

	it('says when the download broke off', async () => {
		const broken = () =>
			new Response(
				new ReadableStream({
					pull(c) {
						c.enqueue(bytes.subarray(0, 100));
						c.error(new Error('net::ERR_CONNECTION_RESET'));
					}
				})
			);
		const { host, updater } = await setup({}, { download: async () => broken() });
		await updater.check();
		expect(await updater.install()).toMatchObject({ ok: false, error: /broke off/ });
		expect(await fs.readdir(host.dir)).toEqual([]);
	});

	it('pressed twice, it installs once', async () => {
		const { host, updater } = await setup();
		await updater.check();
		await Promise.all([updater.install(), updater.install()]);
		expect(host.download).toHaveBeenCalledTimes(1);
		expect(host.restart).toHaveBeenCalledTimes(1);
	});

	it('cleans up once the new version runs', async () => {
		const { host, updater } = await setup({ version: '0.6.0' });
		await fs.mkdir(host.dir, { recursive: true });
		await fs.writeFile(path.join(host.dir, 'fr5a-0.6.0.pacman'), 'old');
		await updater.check();
		expect(existsSync(host.dir)).toBe(false);
	});
});

describe('install of an AppImage', () => {
	it('swaps the file in place, under its old name', async () => {
		const here = path.join(dir, 'fr5a.AppImage');
		await fs.writeFile(here, 'old', { mode: 0o755 });
		const { host, updater } = await setup(
			{},
			{ env: { APPIMAGE: here, APPDIR: '/tmp/.mount_x' }, execPath: '/tmp/.mount_x/fr5a' }
		);
		await updater.check();
		expect(await updater.install()).toEqual({ ok: true });
		expect(await fs.readFile(here)).toEqual(bytes);
		expect((await fs.stat(here)).mode & 0o777).toBe(0o755);
		expect(await fs.readdir(dir)).toEqual(['fr5a.AppImage']);
		expect(host.restart).toHaveBeenCalledExactlyOnceWith(here);
		expect(host.run).not.toHaveBeenCalled();
	});

	it('leaves the old one when the download is damaged', async () => {
		const here = path.join(dir, 'fr5a.AppImage');
		await fs.writeFile(here, 'old');
		const { host, updater } = await setup(
			{},
			{
				env: { APPIMAGE: here, APPDIR: '/tmp/.mount_x' },
				execPath: '/tmp/.mount_x/fr5a',
				download: async () => new Response('nope')
			}
		);
		await updater.check();
		expect(await updater.install()).toMatchObject({ ok: false });
		expect(await fs.readFile(here, 'utf8')).toBe('old');
		expect(await fs.readdir(dir)).toEqual(['fr5a.AppImage']);
		expect(host.restart).not.toHaveBeenCalled();
	});
});
