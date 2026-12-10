import { Capacitor, registerPlugin } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import type { PromiseFsClient } from 'isomorphic-git';
import { fromBase64, toBase64 } from './capHttp';

/**
 * Node-style promise fs for isomorphic-git, backed by Capacitor Filesystem in
 * app-private storage (Directory.Data). Paths are absolute from isomorphic-git's
 * point of view (`/notes/.git/HEAD`) and map to `notes/.git/HEAD` under Data.
 * Binary data crosses the bridge as base64 (Filesystem's default without an
 * encoding).
 *
 * On the web build (Capacitor's web platform) Filesystem is IndexedDB and stores
 * `data` as given: no base64 decoding on write, no decoding on read, whatever
 * `encoding` says. So there binary goes in as a `Blob` (Filesystem stores it
 * as is) and a string entry is always text, whoever wrote it: a note the app
 * saved reads back as bytes here, and a file git checked out reads back as
 * text in the app (`readRaw` takes a Blob).
 */

const DIR = Directory.Data;

/** App-local native plugin (`FileTimesPlugin.java` / `FileTimesPlugin.swift`): Filesystem can't set an mtime. */
const FileTimes = registerPlugin<{
	setMtime(opts: { path: string; mtime: number }): Promise<void>;
}>('FileTimes');

/** Capacitor's web platform (the browser build): IndexedDB storage, no app plugins. */
export const isWeb = () => Capacitor.getPlatform() === 'web';

/**
 * Set a file's mtime (ms); `path` is relative to Directory.Data (`notes/a.md`).
 * No-op on web: FileTimes has no web twin, and a browser file's mtime is
 * whatever Filesystem recorded.
 */
export async function setFileMtime(path: string, mtime: number): Promise<void> {
	if (!isWeb()) return FileTimes.setMtime({ path, mtime: Math.round(mtime) });
	try {
		await FileTimes.setMtime({ path, mtime: Math.round(mtime) });
	} catch {
		// "not implemented on web"
	}
}

/**
 * Move a folder with everything in it (paths relative to Directory.Data; `to` must be
 * free, its parent there), all or nothing. Native: a plain rename. Web: Filesystem's
 * rename copies and deletes one file after another, so a closed tab would leave the
 * folder in two halves; here its entries are re-keyed in a single IndexedDB transaction,
 * which also keeps their times.
 */
export async function moveDir(from: string, to: string): Promise<void> {
	if (!isWeb())
		return Filesystem.rename({ from, to, directory: DIR, toDirectory: DIR }).then(() => {});
	// Rejects when there's nothing to move, and makes sure the plugin has set its database up.
	await Filesystem.stat({ path: from, directory: DIR });
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		const req = indexedDB.open('Disc');
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
	try {
		const [src, dest] = [`/${DIR}/${from}`, `/${DIR}/${to}`];
		const moved = (p: string) => dest + p.slice(src.length);
		await new Promise<void>((resolve, reject) => {
			const tx = db.transaction('FileStorage', 'readwrite');
			tx.oncomplete = () => resolve();
			tx.onabort = () => reject(tx.error ?? new Error(`Couldn’t move ${from}`));
			const store = tx.objectStore('FileStorage');
			const top = store.get(src);
			top.onsuccess = () => {
				// `add` fails, and so aborts everything, when `to` exists.
				store.add({ ...top.result, path: dest, folder: dest.slice(0, dest.lastIndexOf('/')) });
				store.delete(src);
			};
			const inside = store.openCursor(IDBKeyRange.bound(`${src}/`, `${src}/\uffff`));
			inside.onsuccess = () => {
				const cursor = inside.result;
				if (!cursor) return;
				const entry = cursor.value as { path: string; folder: string };
				store.add({ ...entry, path: moved(entry.path), folder: moved(entry.folder) });
				cursor.delete();
				cursor.continue();
			};
		});
	} finally {
		db.close();
	}
}

/** Web: a stored entry's bytes (a Blob is binary; a string is text). */
async function webBytes(data: string | Blob): Promise<Uint8Array> {
	return typeof data === 'string'
		? new TextEncoder().encode(data)
		: new Uint8Array(await data.arrayBuffer());
}

function fsError(code: 'ENOENT' | 'EEXIST' | 'ENOTDIR' | 'ENOTEMPTY', path: string): Error {
	return Object.assign(new Error(`${code}: ${path}`), { code });
}

/** Capacitor rejects with free-text messages; isomorphic-git branches on `code`. */
function mapError(err: unknown, path: string): Error {
	const msg = err instanceof Error ? err.message : String(err);
	if (/exist/i.test(msg) && /does not|doesn't|not exist|no such/i.test(msg))
		return fsError('ENOENT', path);
	if (/already exists|exists/i.test(msg)) return fsError('EEXIST', path);
	if (/not empty/i.test(msg)) return fsError('ENOTEMPTY', path);
	return fsError('ENOENT', path);
}

/**
 * Data-relative path. `.` segments go: isomorphic-git stats the work tree root
 * as `/notes/.`, which the web Filesystem (IndexedDB keys) can't find.
 */
const rel = (p: string) =>
	p
		.split('/')
		.filter((s) => s && s !== '.')
		.join('/');

function statsOf(info: { type: string; size: number; mtime: number; ctime?: number }) {
	const isDir = info.type === 'directory';
	return {
		type: isDir ? 'dir' : 'file',
		mode: isDir ? 0o40000 : 0o100644,
		size: info.size,
		ino: 0,
		uid: 0,
		gid: 0,
		dev: 0,
		mtimeMs: info.mtime,
		ctimeMs: info.ctime ?? info.mtime,
		isFile: () => !isDir,
		isDirectory: () => isDir,
		isSymbolicLink: () => false
	};
}

export function createCapFs(): PromiseFsClient {
	const web = isWeb();
	const promises = {
		async readFile(path: string, opts?: { encoding?: string } | string) {
			const encoding = typeof opts === 'string' ? opts : opts?.encoding;
			try {
				if (web) {
					const { data } = await Filesystem.readFile({ path: rel(path), directory: DIR });
					if (encoding !== 'utf8') return await webBytes(data);
					return typeof data === 'string' ? data : await data.text();
				}
				if (encoding === 'utf8') {
					const { data } = await Filesystem.readFile({
						path: rel(path),
						directory: DIR,
						encoding: Encoding.UTF8
					});
					return data as string;
				}
				const { data } = await Filesystem.readFile({ path: rel(path), directory: DIR });
				return fromBase64(data as string);
			} catch (err) {
				throw mapError(err, path);
			}
		},
		async writeFile(
			path: string,
			data: Uint8Array | string,
			opts?: { encoding?: string } | string
		) {
			const encoding = typeof opts === 'string' ? opts : opts?.encoding;
			try {
				if (web && typeof data !== 'string')
					await Filesystem.writeFile({
						path: rel(path),
						directory: DIR,
						data: new Blob([data as BlobPart])
					});
				else if (typeof data === 'string' && (encoding === 'utf8' || encoding === undefined))
					await Filesystem.writeFile({
						path: rel(path),
						directory: DIR,
						data,
						encoding: Encoding.UTF8
					});
				else
					await Filesystem.writeFile({
						path: rel(path),
						directory: DIR,
						data: toBase64(typeof data === 'string' ? new TextEncoder().encode(data) : data)
					});
			} catch (err) {
				throw mapError(err, path);
			}
		},
		async unlink(path: string) {
			try {
				await Filesystem.deleteFile({ path: rel(path), directory: DIR });
			} catch (err) {
				throw mapError(err, path);
			}
		},
		async readdir(path: string) {
			try {
				const { files } = await Filesystem.readdir({ path: rel(path), directory: DIR });
				return files.map((f) => f.name);
			} catch (err) {
				throw mapError(err, path);
			}
		},
		async mkdir(path: string) {
			if (await exists(path)) throw fsError('EEXIST', path);
			try {
				await Filesystem.mkdir({ path: rel(path), directory: DIR, recursive: false });
			} catch (err) {
				throw mapError(err, path);
			}
		},
		async rmdir(path: string) {
			try {
				const { files } = await Filesystem.readdir({ path: rel(path), directory: DIR });
				if (files.length > 0) throw fsError('ENOTEMPTY', path);
				await Filesystem.rmdir({ path: rel(path), directory: DIR });
			} catch (err) {
				if ((err as { code?: string }).code === 'ENOTEMPTY') throw err;
				throw mapError(err, path);
			}
		},
		async stat(path: string) {
			try {
				return statsOf(await Filesystem.stat({ path: rel(path), directory: DIR }));
			} catch (err) {
				throw mapError(err, path);
			}
		},
		async lstat(path: string) {
			return promises.stat(path);
		},
		// No symlinks in app-private storage.
		async readlink(path: string): Promise<string> {
			throw fsError('ENOENT', path);
		},
		async symlink(_target: string, path: string): Promise<void> {
			throw fsError('ENOENT', path);
		},
		async chmod() {},
		/** Node's signature (seconds or a Date); only the mtime is set. */
		async utimes(path: string, _atime: number | Date, mtime: number | Date) {
			const ms = typeof mtime === 'number' ? mtime * 1000 : mtime.getTime();
			await FileTimes.setMtime({ path: rel(path), mtime: Math.round(ms) });
		}
	};
	// Web can't set a time: without `utimes` isoGit skips its mtime bookkeeping.
	if (web) delete (promises as { utimes?: unknown }).utimes;

	async function exists(path: string): Promise<boolean> {
		try {
			await Filesystem.stat({ path: rel(path), directory: DIR });
			return true;
		} catch {
			return false;
		}
	}

	return { promises } as unknown as PromiseFsClient;
}
