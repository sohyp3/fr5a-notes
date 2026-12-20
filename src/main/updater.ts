import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import type { Fetch } from '../shared/signed';
import {
	newestRelease,
	updateFor,
	type ReleaseFile,
	type ReleaseKind,
	type UpdateCheck,
	type UpdateResult
} from '../shared/updates';

interface CommandResult {
	/** -1: it couldn't be started. */
	code: number;
	out: string;
	err: string;
}

/** What the updater needs of Electron and the system. */
export interface UpdaterHost {
	/** The updates folder and the key its list is signed with; '' = a build without updates. */
	url: string;
	key: string;
	/** This app: its id, its Linux package's name, its version and its running binary. */
	app: string;
	package: string;
	version: string;
	execPath: string;
	env: Record<string, string | undefined>;
	/** Where a package waits to be installed; nothing else is kept there. */
	dir: string;
	text: Fetch;
	download(url: string, signal: AbortSignal): Promise<Response>;
	run(file: string, args: string[]): Promise<CommandResult>;
	/** Quit (edits are written and sent first), then start this binary. */
	restart(execPath: string): void;
	/** How much of the download is here, 0 to 1. */
	progress(done: number): void;
}

export interface Updater {
	/** This build has updates, and this install can replace itself. */
	can(): Promise<boolean>;
	check(): Promise<UpdateCheck>;
	/** Get what the last check found and put it in place. */
	install(): Promise<UpdateResult>;
}

export function runCommand(file: string, args: string[]): Promise<CommandResult> {
	return new Promise((resolve) => {
		execFile(file, args, { maxBuffer: 16 * 1024 * 1024 }, (error, out, err) => {
			const code = error ? (typeof error.code === 'number' ? error.code : -1) : 0;
			resolve({ code, out, err });
		});
	});
}

/**
 * How this copy was installed, if it can be replaced from in here. Asks the package manager whose
 * the binary is: another package with our files in it (the AUR's) is its own maintainer's to update.
 */
export async function installKind(
	host: Pick<UpdaterHost, 'env' | 'execPath' | 'package' | 'run'>
): Promise<ReleaseKind | null> {
	const { APPIMAGE, APPDIR } = host.env;
	// An AppImage hands both down to what it starts, so a terminal's may be in our environment too.
	if (APPIMAGE && APPDIR && host.execPath.startsWith(`${APPDIR}/`)) return 'appimage';
	const pacman = await host.run('/usr/bin/pacman', ['-Qqo', host.execPath]);
	if (pacman.code === 0) return pacman.out.trim() === host.package ? 'pacman' : null;
	const dpkg = await host.run('/usr/bin/dpkg-query', ['-S', host.execPath]);
	return dpkg.code === 0 && dpkg.out.startsWith(`${host.package}:`) ? 'deb' : null;
}

/** Installs a package file, as root. */
const INSTALL = {
	pacman: ['/usr/bin/pacman', '-U', '--noconfirm'],
	deb: ['/usr/bin/apt-get', 'install', '-y']
};

/** A download that brings nothing for this long is given up. */
const STALLED = 60_000;

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));
const lastLine = (text: string) => text.trim().split('\n').pop() ?? '';

/**
 * Start `file` once the process `pid` is gone, with these arguments. Electron's own
 * `app.relaunch` goes through the running program's file, which an update has just replaced:
 * then nothing starts.
 */
export function startAfter(pid: number, file: string, args: string[]): void {
	const script = 'while kill -0 "$0" 2>/dev/null; do sleep 0.2; done; exec "$@"';
	spawn('/bin/sh', ['-c', script, String(pid), file, ...args], {
		detached: true,
		stdio: 'ignore'
	}).unref();
}

export function createUpdater(host: UpdaterHost): Updater {
	let kind: Promise<ReleaseKind | null> | null = null;
	const installedAs = () => (kind ??= host.url ? installKind(host) : Promise.resolve(null));
	/** What the last check found. */
	let next: ReleaseFile | null = null;
	let installing: Promise<UpdateResult> | null = null;

	async function check(): Promise<UpdateCheck> {
		const as = await installedAs();
		if (!as) return { ok: true, found: null };
		try {
			const release = await newestRelease(host.text, host, () => import('openpgp'));
			next = updateFor(release, as, host.version);
			if (next) return { ok: true, found: { version: release.version, notes: release.notes } };
			// Up to date: what the last update left behind can go.
			if (!installing) await fs.rm(host.dir, { recursive: true, force: true });
			return { ok: true, found: null };
		} catch (err) {
			return { ok: false, error: messageOf(err) };
		}
	}

	/** Download `file` to `to`. It only gets that name once it is exactly the file the list names. */
	async function get(file: ReleaseFile, to: string): Promise<void> {
		const part = `${to}.part`;
		const stop = new AbortController();
		const stalled = setTimeout(() => stop.abort(), STALLED);
		const hash = createHash('sha256');
		let size = 0;
		let shown = 0;
		try {
			const out = await fs.open(part, 'w', 0o600);
			try {
				const res = await host.download(`${host.url}/${file.name}`, stop.signal);
				if (!res.ok || !res.body)
					throw new Error('The update isn’t available now. Try again later.');
				for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
					stalled.refresh();
					size += chunk.length;
					if (size > file.size) break;
					hash.update(chunk);
					await out.writeFile(chunk);
					if (size / file.size - shown < 0.01 && size < file.size) continue;
					shown = size / file.size;
					host.progress(shown);
				}
			} finally {
				await out.close();
			}
			if (size !== file.size || hash.digest('hex') !== file.sha256)
				throw new Error('The download is damaged, so it wasn’t installed. Try again.');
			await fs.rename(part, to);
		} catch (err) {
			await fs.rm(part, { force: true });
			const { code } = err as NodeJS.ErrnoException;
			if (code === 'EACCES' || code === 'EROFS')
				throw new Error(`fr5a may not change files in ${path.dirname(to)}.`, { cause: err });
			if (code === 'ENOSPC')
				throw new Error('There isn’t enough free space for the update.', { cause: err });
			// Electron's network errors, and our own stop.
			if (stop.signal.aborted || /^net::|fetch failed/.test(messageOf(err)))
				throw new Error('The download broke off. Check your connection and try again.', {
					cause: err
				});
			throw err;
		} finally {
			clearTimeout(stalled);
		}
	}

	/** Already downloaded for an earlier try. */
	async function isHere(file: ReleaseFile, at: string): Promise<boolean> {
		const hash = createHash('sha256');
		try {
			for await (const chunk of createReadStream(at)) hash.update(chunk as Buffer);
		} catch {
			return false;
		}
		return hash.digest('hex') === file.sha256;
	}

	/** The AppImage is one file of the user's. It keeps its name, so launchers still find it. */
	async function replaceAppImage(file: ReleaseFile): Promise<UpdateResult> {
		const here = host.env.APPIMAGE!;
		// Beside it, so it swaps in one step.
		const fresh = path.join(path.dirname(here), `.${file.name}`);
		await get(file, fresh);
		await fs.chmod(fresh, 0o755);
		await fs.rename(fresh, here);
		host.restart(here);
		return { ok: true };
	}

	async function installPackage(file: ReleaseFile, as: 'pacman' | 'deb'): Promise<UpdateResult> {
		const at = path.join(host.dir, file.name);
		if (await isHere(file, at)) host.progress(1);
		else {
			await fs.rm(host.dir, { recursive: true, force: true });
			await fs.mkdir(host.dir, { recursive: true, mode: 0o700 });
			await get(file, at);
		}
		const { code, err } = await host.run('/usr/bin/pkexec', [
			// Without a password dialog on this desktop, fail: don't ask in a terminal nobody sees.
			'--disable-internal-agent',
			...INSTALL[as],
			at
		]);
		if (code === 0) {
			host.restart(host.execPath);
			return { ok: true };
		}
		// The password dialog was closed.
		if (code === 126) return { ok: false, error: null };
		const command = `sudo ${path.basename(INSTALL[as][0])} ${INSTALL[as].slice(1, 2)} '${at}'`;
		if (code === 127 && !/No authentication agent/.test(err))
			return { ok: false, error: 'The password wasn’t accepted. Try again.' };
		if (code === 127 || code === -1)
			return {
				ok: false,
				error: `Your computer couldn’t ask for your password. Run this in a terminal: ${command}`
			};
		return { ok: false, error: `The update wasn’t installed. ${lastLine(err)}`.trim() };
	}

	async function installNext(): Promise<UpdateResult> {
		const as = await installedAs();
		if (!as || as === 'apk' || !next) return { ok: false, error: 'There is no update to install.' };
		try {
			return await (as === 'appimage' ? replaceAppImage(next) : installPackage(next, as));
		} catch (err) {
			return { ok: false, error: messageOf(err) };
		}
	}

	return {
		can: async () => (await installedAs()) !== null,
		check,
		install: () => (installing ??= installNext().finally(() => (installing = null)))
	};
}
