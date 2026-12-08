import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EXT_API, type ExtAgentMeta, type ExtPackageFile } from '../shared/extApi';
import { createExtensionStore } from './extensions';

function makePkg(overrides?: {
	id?: string;
	name?: string;
	version?: string;
	files?: Record<string, string>;
	agent?: ExtAgentMeta;
}): ExtPackageFile {
	return {
		format: 'fr5a-extension',
		manifest: {
			id: overrides?.id ?? 'money',
			name: overrides?.name ?? 'Money',
			version: overrides?.version ?? '1.0.0',
			api: EXT_API,
			main: 'main.js',
			description: 'Personal ledger',
			...(overrides?.agent ? { agent: overrides.agent } : {})
		},
		files: overrides?.files ?? {
			'main.js': 'globalThis.__fr5a.define({ views: [] });',
			'grid.js': 'globalThis.__fr5a.define({});'
		}
	};
}

let root = '';

beforeEach(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), 'fr5a-ext-'));
});

afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

describe('createExtensionStore (desktop)', () => {
	it('installs, lists, replaces, and removes packages via tmp-then-swap', async () => {
		const extDir = path.join(root, 'extensions');
		const store = createExtensionStore(extDir);

		expect(await store.list()).toEqual([]);

		const first = await store.install(makePkg());
		expect(first.manifest).toMatchObject({ id: 'money', name: 'Money', version: '1.0.0', api: 1 });
		expect(first.files).toEqual(['grid.js', 'main.js']);
		expect(first.installedAt).toBeGreaterThan(0);

		// No leftover tmp directory; manifest.json and installed.json exist on disk.
		const entries = await fs.readdir(extDir);
		expect(entries).toEqual(['money']);
		const onDisk = await fs.readdir(path.join(extDir, 'money'));
		expect(onDisk.sort()).toEqual(['grid.js', 'installed.json', 'main.js', 'manifest.json']);

		expect(await store.list()).toEqual([first]);

		// Reinstalling replaces old files cleanly (stale grid.js is gone).
		const updated = await store.install(
			makePkg({ version: '1.1.0', files: { 'main.js': '/* v2 */' } })
		);
		expect(updated.manifest.version).toBe('1.1.0');
		expect(updated.files).toEqual(['main.js']);
		expect(await store.filePath('money', 'grid.js')).toBeNull();
		expect(await fs.readFile((await store.filePath('money', 'main.js'))!, 'utf8')).toBe('/* v2 */');

		await store.remove('money');
		expect(await store.list()).toEqual([]);
		expect(await store.filePath('money', 'main.js')).toBeNull();
	});

	it('skips broken, mismatched, or temporary directories when listing', async () => {
		const extDir = path.join(root, 'extensions');
		const store = createExtensionStore(extDir);
		await store.install(makePkg({ id: 'good', name: 'Good' }));

		// Broken manifest JSON.
		await fs.mkdir(path.join(extDir, 'bad-json'), { recursive: true });
		await fs.writeFile(path.join(extDir, 'bad-json', 'manifest.json'), '{broken', 'utf8');

		// Manifest whose id does not match its folder name.
		await fs.mkdir(path.join(extDir, 'wrong-dir'), { recursive: true });
		await fs.writeFile(
			path.join(extDir, 'wrong-dir', 'manifest.json'),
			JSON.stringify(makePkg({ id: 'other' }).manifest),
			'utf8'
		);
		await fs.writeFile(path.join(extDir, 'wrong-dir', 'main.js'), '', 'utf8');

		// Missing main.js on disk.
		await fs.mkdir(path.join(extDir, 'no-main'), { recursive: true });
		await fs.writeFile(
			path.join(extDir, 'no-main', 'manifest.json'),
			JSON.stringify(makePkg({ id: 'no-main' }).manifest),
			'utf8'
		);

		// Leftover .tmp directory.
		await fs.mkdir(path.join(extDir, 'pending.tmp'), { recursive: true });

		const listed = await store.list();
		expect(listed.map((e) => e.manifest.id)).toEqual(['good']);
	});

	it('re-validates packages on install and rejects unchecked ids or file names', async () => {
		const store = createExtensionStore(path.join(root, 'extensions'));

		await expect(
			store.install({
				...makePkg(),
				manifest: { ...makePkg().manifest, id: '../escape' }
			})
		).rejects.toThrow();
		await expect(
			store.install(makePkg({ files: { 'main.js': '', '../evil.js': '' } }))
		).rejects.toThrow();
		await expect(store.remove('../escape')).rejects.toThrow('Invalid extension id');
		await expect(store.remove('BadId')).rejects.toThrow('Invalid extension id');

		await store.install(makePkg());
		expect(await store.filePath('../escape', 'main.js')).toBeNull();
		expect(await store.filePath('money', 'manifest.json')).toBeNull();
		expect(await store.filePath('money', 'installed.json')).toBeNull();
		expect(await store.filePath('money', '../secret.js')).toBeNull();
		expect(await store.filePath('money', 'a..b.js')).toBeNull();
		expect(await store.filePath('money', 'sub/main.js')).toBeNull();
		expect(await store.filePath('money', 'missing.js')).toBeNull();

		// Symlink pointing outside the extension folder must be rejected.
		const outside = path.join(root, 'outside.js');
		await fs.writeFile(outside, 'secret', 'utf8');
		await fs.symlink(outside, path.join(root, 'extensions', 'money', 'escape.js'));
		expect(await store.filePath('money', 'escape.js')).toBeNull();

		// Valid installed file resolves to its absolute path.
		const mainPath = await store.filePath('money', 'main.js');
		expect(mainPath).toBe(path.join(root, 'extensions', 'money', 'main.js'));
	});

	it('reads back installed packages with manifest.agent, returns null when missing/corrupt, and rejects traversal ids', async () => {
		const extDir = path.join(root, 'extensions');
		const store = createExtensionStore(extDir);

		// Missing root / missing id returns null.
		expect(await store.readPackage('missing')).toBeNull();

		const pkg = makePkg({
			id: 'notes-ext',
			name: 'Notes Ext',
			version: '2.1.0',
			agent: {
				doc: '# Notes Ext\n\nKeep JSON valid.',
				folders: ['NotesExt', 'NotesExt/Archive'],
				marker: '<!-- fr5a-ext: 1 -->'
			},
			files: {
				'main.js': 'globalThis.__fr5a.define({ views: [] });',
				'worker.js': 'globalThis.__fr5a.define({ ok: true });'
			}
		});
		await store.install(pkg);
		expect(await store.readPackage('notes-ext')).toEqual(pkg);
		expect(await store.readPackage('other')).toBeNull();

		// Corrupt or mismatched directories return null.
		await fs.mkdir(path.join(extDir, 'corrupt'), { recursive: true });
		await fs.writeFile(path.join(extDir, 'corrupt', 'manifest.json'), '{bad', 'utf8');
		expect(await store.readPackage('corrupt')).toBeNull();

		await fs.mkdir(path.join(extDir, 'mismatch'), { recursive: true });
		await fs.writeFile(
			path.join(extDir, 'mismatch', 'manifest.json'),
			JSON.stringify(makePkg({ id: 'different' }).manifest),
			'utf8'
		);
		await fs.writeFile(path.join(extDir, 'mismatch', 'main.js'), '', 'utf8');
		expect(await store.readPackage('mismatch')).toBeNull();

		// Symlinked directory escaping root returns null.
		const outsideDir = path.join(root, 'outside-ext');
		await fs.mkdir(outsideDir, { recursive: true });
		await fs.writeFile(
			path.join(outsideDir, 'manifest.json'),
			JSON.stringify(makePkg({ id: 'linked' }).manifest),
			'utf8'
		);
		await fs.writeFile(path.join(outsideDir, 'main.js'), '', 'utf8');
		await fs.symlink(outsideDir, path.join(extDir, 'linked'));
		expect(await store.readPackage('linked')).toBeNull();

		// Traversal and invalid ids are rejected before reading disk.
		await expect(store.readPackage('../escape')).rejects.toThrow('Invalid extension id');
		await expect(store.readPackage('BadId')).rejects.toThrow('Invalid extension id');
	});
});
