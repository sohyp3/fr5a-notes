import path from 'node:path';
import { promises as fs } from 'node:fs';
import type { ExtPackageFile, InstalledExt } from '../shared/extApi';
import { EXT_ID_RE, isValidExtFileName, parseExtPackage } from '../shared/extPackage';

/** Per-device storage for installed `.fr5ax` extensions on desktop. */
export interface ExtensionStore {
	/** List all valid installed extensions, skipping broken or partial directories. */
	list(): Promise<InstalledExt[]>;
	/** Read back an installed extension as a validated `.fr5ax` package, or `null` if missing/corrupt. */
	readPackage(id: string): Promise<ExtPackageFile | null>;
	/** Validate and install a package via tmp-then-swap, replacing any existing install with the same id. */
	install(pkg: ExtPackageFile): Promise<InstalledExt>;
	/** Remove an installed extension directory by id. */
	remove(id: string): Promise<void>;
	/** Return the absolute path of an installed JS file only for valid names, else `null`. */
	filePath(id: string, file: string): Promise<string | null>;
}

/**
 * Create a filesystem-backed extension store rooted at `dir` (typically
 * `path.join(app.getPath('userData'), 'extensions')`). Never builds a path
 * from an unchecked id or filename.
 */
export function createExtensionStore(dir: string): ExtensionStore {
	const root = path.resolve(dir);

	const checkedExtDir = (id: string): string => {
		if (typeof id !== 'string' || !EXT_ID_RE.test(id))
			throw new Error(`Invalid extension id: ${String(id)}`);
		const abs = path.resolve(root, id);
		if (!abs.startsWith(root + path.sep)) throw new Error(`Invalid extension id: ${id}`);
		return abs;
	};

	async function readInstalledAt(extDir: string): Promise<number> {
		try {
			const raw = JSON.parse(await fs.readFile(path.join(extDir, 'installed.json'), 'utf8')) as {
				installedAt?: unknown;
			};
			return typeof raw?.installedAt === 'number' && Number.isFinite(raw.installedAt)
				? raw.installedAt
				: 0;
		} catch {
			return 0;
		}
	}

	return {
		async list(): Promise<InstalledExt[]> {
			let entries;
			try {
				entries = await fs.readdir(root, { withFileTypes: true });
			} catch (err) {
				if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return [];
				throw err;
			}

			const installed: InstalledExt[] = [];
			for (const entry of entries) {
				if (!entry.isDirectory() || !EXT_ID_RE.test(entry.name)) continue;
				const extDir = path.resolve(root, entry.name);
				if (!extDir.startsWith(root + path.sep)) continue;
				try {
					const manifestRaw = JSON.parse(
						await fs.readFile(path.join(extDir, 'manifest.json'), 'utf8')
					) as unknown;
					const kids = await fs.readdir(extDir, { withFileTypes: true });
					const jsFiles = kids
						.filter((k) => k.isFile() && isValidExtFileName(k.name))
						.map((k) => k.name)
						.sort();
					const stubFiles: Record<string, string> = {};
					for (const name of jsFiles) stubFiles[name] = '';
					const check = parseExtPackage(
						JSON.stringify({ format: 'fr5a-extension', manifest: manifestRaw, files: stubFiles })
					);
					if (!check.ok || check.pkg.manifest.id !== entry.name) continue;
					const installedAt = await readInstalledAt(extDir);
					installed.push({ manifest: check.pkg.manifest, files: jsFiles, installedAt });
				} catch {
					// Broken or incomplete extension directory: skip without blocking others.
				}
			}

			return installed.sort((a, b) => a.manifest.id.localeCompare(b.manifest.id));
		},

		async readPackage(id: string): Promise<ExtPackageFile | null> {
			const extDir = checkedExtDir(id);
			try {
				const [realRoot, realExtDir] = await Promise.all([fs.realpath(root), fs.realpath(extDir)]);
				if (!realExtDir.startsWith(realRoot + path.sep)) return null;
				const manifestPath = path.join(extDir, 'manifest.json');
				const realManifest = await fs.realpath(manifestPath);
				if (!realManifest.startsWith(realExtDir + path.sep)) return null;
				const manifestRaw = JSON.parse(await fs.readFile(realManifest, 'utf8')) as unknown;

				const kids = await fs.readdir(extDir, { withFileTypes: true });
				const jsFiles = kids
					.filter((k) => k.isFile() && isValidExtFileName(k.name))
					.map((k) => k.name)
					.sort();
				const files: Record<string, string> = {};
				for (const name of jsFiles) {
					const abs = path.resolve(extDir, name);
					if (!abs.startsWith(extDir + path.sep)) return null;
					const realFile = await fs.realpath(abs);
					if (!realFile.startsWith(realExtDir + path.sep)) return null;
					files[name] = await fs.readFile(realFile, 'utf8');
				}

				const parsed = parseExtPackage(
					JSON.stringify({ format: 'fr5a-extension', manifest: manifestRaw, files })
				);
				return parsed.ok && parsed.pkg.manifest.id === id ? parsed.pkg : null;
			} catch {
				return null;
			}
		},

		async install(pkg: ExtPackageFile): Promise<InstalledExt> {
			const parsed = parseExtPackage(JSON.stringify(pkg) ?? '');
			if (!parsed.ok) throw new Error(parsed.error);

			const { manifest, files } = parsed.pkg;
			const finalDir = checkedExtDir(manifest.id);
			const tmpDir = path.resolve(root, `${manifest.id}.tmp`);
			if (!tmpDir.startsWith(root + path.sep))
				throw new Error(`Invalid extension id: ${manifest.id}`);

			const fileNames = Object.keys(files).sort();
			for (const name of fileNames) {
				if (!isValidExtFileName(name)) throw new Error(`Invalid extension file: ${name}`);
			}

			const installedAt = Date.now();
			await fs.mkdir(root, { recursive: true });
			await fs.rm(tmpDir, { recursive: true, force: true });
			await fs.mkdir(tmpDir, { recursive: true });

			try {
				for (const name of fileNames) {
					const target = path.resolve(tmpDir, name);
					if (!target.startsWith(tmpDir + path.sep))
						throw new Error(`Invalid extension file: ${name}`);
					await fs.writeFile(target, files[name], 'utf8');
				}
				await fs.writeFile(
					path.join(tmpDir, 'manifest.json'),
					JSON.stringify(manifest, null, 2),
					'utf8'
				);
				await fs.writeFile(
					path.join(tmpDir, 'installed.json'),
					JSON.stringify({ installedAt }, null, 2),
					'utf8'
				);
				await fs.rm(finalDir, { recursive: true, force: true });
				await fs.rename(tmpDir, finalDir);
			} catch (err) {
				await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
				throw err;
			}

			return { manifest, files: fileNames, installedAt };
		},

		async remove(id: string): Promise<void> {
			const finalDir = checkedExtDir(id);
			const tmpDir = path.resolve(root, `${id}.tmp`);
			await fs.rm(finalDir, { recursive: true, force: true });
			if (tmpDir.startsWith(root + path.sep)) await fs.rm(tmpDir, { recursive: true, force: true });
		},

		async filePath(id: string, file: string): Promise<string | null> {
			if (typeof id !== 'string' || !EXT_ID_RE.test(id)) return null;
			if (typeof file !== 'string' || !isValidExtFileName(file)) return null;
			const extDir = path.resolve(root, id);
			const abs = path.resolve(extDir, file);
			if (!extDir.startsWith(root + path.sep) || !abs.startsWith(extDir + path.sep)) return null;
			try {
				const [realExtDir, realFile, manifestStat, fileStat] = await Promise.all([
					fs.realpath(extDir),
					fs.realpath(abs),
					fs.stat(path.join(extDir, 'manifest.json')),
					fs.stat(abs)
				]);
				if (!manifestStat.isFile() || !fileStat.isFile()) return null;
				if (!realFile.startsWith(realExtDir + path.sep)) return null;
				return abs;
			} catch {
				return null;
			}
		}
	};
}
