import { beforeEach, describe, expect, it, vi } from 'vitest';

// --- Capacitor plugin mocks --------------------------------------------------

/** In-memory Directory.Data: files map path -> { data, mtime }, plus a dir set. */
const mem = vi.hoisted(() => ({
	files: new Map<string, { data: string; mtime: number }>(),
	dirs: new Set<string>(),
	prefs: new Map<string, string>(),
	secure: new Map<string, string>(),
	http: [] as unknown[],
	resume: [] as (() => void)[],
	clock: 1000,
	/** What Capacitor.getPlatform() answers; iOS tests flip it. */
	platform: 'android' as string,
	/** Injected I/O failures (storage migration rollback tests). */
	failWrite: null as ((path: string, data: string) => boolean) | null,
	failRead: null as ((path: string) => boolean) | null,
	failRename: null as ((from: string, to: string) => boolean) | null,
	failDir: '',
	/** FileTimes answers like an unregistered plugin (the web build). */
	timesMissing: false
}));

vi.mock('@capacitor/filesystem', () => {
	const parent = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
	const fail = (msg: string) =>
		// Capacitor's web Filesystem says what went wrong in words only.
		mem.platform === 'web'
			? Promise.reject(new Error(`${msg}.`))
			: Promise.reject(
					Object.assign(new Error(msg), {
						code: msg === 'File does not exist' ? 'OS-PLUG-FILE-0008' : 'EIO'
					})
				);
	const mkdirs = (p: string) => {
		for (let d = p; d; d = parent(d)) mem.dirs.add(d);
	};
	return {
		Directory: { Data: 'DATA' },
		Encoding: { UTF8: 'utf8' },
		Filesystem: {
			getUri: async ({ path }: { path: string }) => ({ uri: `file:///data/app/files/${path}` }),
			stat: async ({ path }: { path: string }) => {
				const f = mem.files.get(path);
				if (f) return { type: 'file', mtime: f.mtime, name: path, size: 0, uri: '' };
				if (mem.dirs.has(path))
					return { type: 'directory', mtime: 0, name: path, size: 0, uri: '' };
				return fail('File does not exist');
			},
			mkdir: async ({ path }: { path: string }) => {
				if (mem.dirs.has(path) || mem.files.has(path)) return fail('Directory exists');
				mkdirs(path);
			},
			readdir: async ({ path }: { path: string }) => {
				if (!mem.dirs.has(path) || mem.failDir === path) return fail('Directory does not exist');
				const kids = new Map<string, { type: string; mtime: number }>();
				for (const d of mem.dirs)
					if (parent(d) === path)
						kids.set(d.slice(path.length + 1), { type: 'directory', mtime: 0 });
				for (const [f, v] of mem.files)
					if (parent(f) === path)
						kids.set(f.slice(path.length + 1), { type: 'file', mtime: v.mtime });
				return {
					files: [...kids].map(([name, v]) => ({ name, ...v, size: 0, uri: '' }))
				};
			},
			readFile: async ({ path }: { path: string }) => {
				if (mem.failRead?.(path)) return fail('EIO');
				const f = mem.files.get(path);
				return f ? { data: f.data } : fail('File does not exist');
			},
			writeFile: async ({
				path,
				data,
				recursive
			}: {
				path: string;
				data: string;
				recursive?: boolean;
			}) => {
				if (mem.failWrite?.(path, data)) return fail('EIO');
				if (!mem.dirs.has(parent(path))) {
					if (!recursive) return fail('Parent directory missing');
					mkdirs(parent(path));
				}
				mem.files.set(path, { data, mtime: ++mem.clock });
				return { uri: path };
			},
			deleteFile: async ({ path }: { path: string }) => {
				if (!mem.files.delete(path)) return fail('File does not exist');
			},
			rmdir: async ({ path }: { path: string }) => {
				if (!mem.dirs.has(path)) return fail('Directory does not exist');
				const under = (p: string) => p === path || p.startsWith(`${path}/`);
				for (const d of [...mem.dirs]) if (under(d)) mem.dirs.delete(d);
				for (const f of [...mem.files.keys()]) if (under(f)) mem.files.delete(f);
			},
			rename: async ({ from, to }: { from: string; to: string }) => {
				if (mem.failRename?.(from, to)) return fail('EXDEV');
				if (!mem.dirs.has(parent(to))) return fail('Parent directory missing');
				const f = mem.files.get(from);
				if (f) {
					mem.files.delete(from);
					mem.files.set(to, f);
					return;
				}
				if (!mem.dirs.has(from)) return fail('File does not exist');
				// A directory moves with everything under it.
				const moved = (p: string) =>
					p === from || p.startsWith(`${from}/`) ? to + p.slice(from.length) : p;
				for (const d of [...mem.dirs]) {
					mem.dirs.delete(d);
					mem.dirs.add(moved(d));
				}
				for (const [p, v] of [...mem.files]) {
					mem.files.delete(p);
					mem.files.set(moved(p), v);
				}
			}
		}
	};
});

vi.mock('@capacitor/preferences', () => ({
	Preferences: {
		get: async ({ key }: { key: string }) => ({ value: mem.prefs.get(key) ?? null }),
		set: async ({ key, value }: { key: string; value: string }) => void mem.prefs.set(key, value),
		remove: async ({ key }: { key: string }) => void mem.prefs.delete(key),
		keys: async () => ({ keys: [...mem.prefs.keys()] })
	}
}));

vi.mock('@capacitor/app', () => ({
	App: {
		addListener: async (event: string, cb: () => void) => {
			if (event === 'resume') mem.resume.push(cb);
			return { remove: async () => {} };
		}
	}
}));

vi.mock('@aparajita/capacitor-secure-storage', () => ({
	SecureStorage: {
		getItem: async (key: string) => mem.secure.get(key) ?? null,
		setItem: async (key: string, value: string) => void mem.secure.set(key, value),
		remove: async (key: string) => mem.secure.delete(key),
		keys: async () => [...mem.secure.keys()]
	}
}));

vi.mock('@capacitor/core', () => ({
	Capacitor: {
		getPlatform: () => mem.platform,
		convertFileSrc: (url: string) => url
	},
	CapacitorHttp: {
		request: async (opts: unknown) => {
			mem.http.push(opts);
			return { status: 401, headers: {}, data: '', url: '' };
		}
	},
	// The app's own FileTimes plugin (git sync keeps note mtimes across a pull).
	registerPlugin: () => ({
		setMtime: async ({ path, mtime }: { path: string; mtime: number }) => {
			if (mem.timesMissing) throw new Error('"FileTimes" plugin is not implemented on web');
			const f = mem.files.get(path);
			if (f) f.mtime = mtime;
		}
	})
}));

import { buildMeta, createCapacitorPlatform, safeSubdir, TOKEN_KEY } from './api.capacitor';
import { createCapFs, setFileMtime } from './git/capFs';
import { EXT_API, type ExtPackageFile } from '../../../../shared/extApi';

/** Seed a note under the workspace (`notes/`) as if it came from a git clone. */
function seed(id: string, data: string) {
	const path = `notes/${id}`;
	for (
		let d = path.slice(0, path.lastIndexOf('/'));
		d;
		d = d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : ''
	)
		mem.dirs.add(d);
	mem.files.set(path, { data, mtime: ++mem.clock });
}

/** An in-memory `Storage`, for the web build's secrets. */
function fakeStorage() {
	const map = new Map<string, string>();
	return {
		getItem: (k: string) => map.get(k) ?? null,
		setItem: (k: string, v: string) => void map.set(k, v),
		removeItem: (k: string) => void map.delete(k),
		key: (i: number) => [...map.keys()][i] ?? null,
		get length() {
			return map.size;
		}
	};
}

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
	mem.failWrite = null;
	mem.failRead = null;
	mem.failRename = null;
	mem.failDir = '';
	mem.files.clear();
	mem.dirs.clear();
	mem.prefs.clear();
	mem.secure.clear();
	mem.http.length = 0;
	mem.resume.length = 0;
	mem.clock = 1000;
	mem.platform = 'android';
	mem.timesMissing = false;
});

describe('pure helpers', () => {
	it('safeSubdir keeps folders inside the workspace', () => {
		expect(safeSubdir('')).toBe('');
		expect(safeSubdir('work/ideas/')).toBe('work/ideas');
		expect(safeSubdir('../../etc')).toBe('etc');
		expect(safeSubdir('/abs\\win')).toBe('abs/win');
	});

	it('buildMeta derives title, snippet, tags and hidden metadata', () => {
		const raw = '<!-- pinned: true -->\n<!-- locked: true -->\n# Hello\n\nBody #work/a text';
		const m = buildMeta('dir/n.md', '/x/dir/n.md', raw, 5);
		expect(m).toMatchObject({
			id: 'dir/n.md',
			title: 'Hello',
			snippet: 'Body work/a text',
			tags: ['work/a'],
			pinned: true,
			locked: true,
			mtime: 5
		});
		expect(buildMeta('empty.md', '', '\n', 0).title).toBe('empty');
	});

	it('buildMeta shows only the file name of an encrypted note', () => {
		const raw =
			'<!-- locked: true -->\n-----BEGIN PGP MESSAGE-----\n\nwV4D #x\n-----END PGP MESSAGE-----\n';
		expect(buildMeta('dir/secret.md', '', raw, 0)).toMatchObject({
			title: 'secret',
			snippet: '',
			tags: [],
			locked: true,
			encrypted: true
		});
	});

	it('buildMeta reads a .csv as table text: file-name title, first-row snippet, no tags', () => {
		const raw = '<!-- ai: local -->;"a;b";#tag\r\n1;2;3\r\n';
		expect(buildMeta('dir/Sheet.CSV', '', raw, 0)).toMatchObject({
			title: 'Sheet',
			snippet: '<!-- ai: local --> · a;b · #tag',
			tags: [],
			pinned: false,
			aiLocal: false,
			encrypted: false
		});
	});

	it('buildMeta keeps YAML frontmatter out of ordinary metadata', () => {
		const raw =
			'---\nconfig:\n  label: Config title\n  tags: [private/yaml]\n---\n# Visible note\n\nBody #public\n';
		expect(buildMeta('map.md', '', raw, 0)).toMatchObject({
			title: 'Visible note',
			tags: ['public']
		});
	});
});

describe('capacitor platform (android + ios)', () => {
	it('keeps maps out of the note index and distinguishes missing meta files from I/O errors', async () => {
		const api = createCapacitorPlatform();
		expect(await api.readMeta('maps/Atlas.canvas')).toBeNull();
		await api.writeMeta('maps/Atlas.canvas', '{"nodes":[],"edges":[]}');
		expect(await api.listMeta('maps')).toEqual(['Atlas.canvas']);
		expect(await api.readMeta('maps/Atlas.canvas')).toContain('nodes');
		expect((await api.listNotes()).some((n) => n.id.includes('Atlas'))).toBe(false);
		mem.failRead = (path) => path.endsWith('Atlas.canvas');
		await expect(api.readMeta('maps/Atlas.canvas')).rejects.toThrow('EIO');
		mem.failRead = null;
		await api.deleteMeta('maps/Atlas.canvas');
		expect(await api.readMeta('maps/Atlas.canvas')).toBeNull();
	});
	it('creates the app-private workspace and has no window controls', async () => {
		const api = createCapacitorPlatform();
		expect(await api.getWorkspace()).toBe('/data/app/files/notes');
		expect(await api.pickWorkspace()).toBe('/data/app/files/notes');
		expect(mem.dirs.has('notes')).toBe(true);
		expect(api.platform).toBe('android');
		expect(api.minimize).toBeUndefined();
		expect(api.maximize).toBeUndefined();
		expect(api.close).toBeUndefined();
	});

	it('reports the host as Capacitor sees it (ios on iOS)', () => {
		mem.platform = 'ios';
		expect(createCapacitorPlatform().platform).toBe('ios');
	});

	it('indexes existing notes on launch, skipping dot-dirs and non-notes', async () => {
		seed('a.md', '# Alpha\n#tag1');
		seed('sub/b.md', '<!-- pinned: true -->\n# Beta\n#tag1/child');
		seed('.git/HEAD.md', '# not a note');
		seed('image.png', 'bin');
		const api = createCapacitorPlatform();
		const notes = await api.listNotes();
		expect(notes.map((n) => n.id)).toEqual(['sub/b.md', 'a.md']); // pinned first
		expect(notes[0].absPath).toBe('/data/app/files/notes/sub/b.md');
		const tags = await api.listTags();
		expect(tags).toEqual([
			{
				name: 'tag1',
				path: 'tag1',
				count: 2,
				children: [{ name: 'child', path: 'tag1/child', count: 1, children: [] }]
			}
		]);
	});

	it('indexes saved chats in .fr5a/chats, keeping them out of tags and folders', async () => {
		seed('a.md', '# Alpha #t');
		seed('.fr5a/chats/talk.md', '# Talk\n\n*AI chat* #t');
		seed('.fr5a/sessions/device/s.md', '# Session');
		seed('.fr5a/top.md', '# Top');
		const api = createCapacitorPlatform();
		expect((await api.listNotes()).map((n) => n.id).sort()).toEqual([
			'.fr5a/chats/talk.md',
			'a.md'
		]);
		expect((await api.listTags())[0].count).toBe(1);
		expect(await api.listFolders()).toEqual([]);
	});

	it('saves images into .fr5a/assets and migrates old files, keeping mtimes', async () => {
		seed('Work/plan.md', '# Plan\n\n![](../assets/cat.png)');
		seed('assets/cat.png', 'png');
		seed('AI chats/old.md', '# Old\n\n*AI chat*');
		const api = createCapacitorPlatform();
		expect(await api.saveAsset!('.fr5a/assets/dog.png', new Uint8Array([1]))).toBe(
			'.fr5a/assets/dog.png'
		);
		await expect(api.saveAsset!('.fr5a/skills/x.png', new Uint8Array([1]))).rejects.toThrow();
		expect(await api.listImages!('assets')).toEqual(['assets/cat.png']);
		const before = (p: string) => mem.files.get(`notes/${p}`)!.mtime;
		const times = [before('Work/plan.md'), before('assets/cat.png'), before('AI chats/old.md')];
		const res = await api.migrateStorage!({
			moves: [
				{ from: 'assets/cat.png', to: '.fr5a/assets/cat.png' },
				{ from: 'AI chats/old.md', to: '.fr5a/chats/old.md' }
			],
			rewrites: [{ id: 'Work/plan.md', text: '# Plan\n\n![](../.fr5a/assets/cat.png)' }],
			skipped: []
		});
		expect(res).toEqual({ moved: 2, rewritten: 1, skipped: [] });
		expect(await api.readNote('Work/plan.md')).toContain('../.fr5a/assets/cat.png');
		expect([
			before('Work/plan.md'),
			before('.fr5a/assets/cat.png'),
			before('.fr5a/chats/old.md')
		]).toEqual(times);
		expect((await api.listNotes()).map((n) => n.id).sort()).toEqual([
			'.fr5a/chats/old.md',
			'Work/plan.md'
		]);
		expect(mem.dirs.has('notes/assets')).toBe(false);
		await expect(
			api.migrateStorage!({
				moves: [{ from: 'Work/plan.md', to: '.fr5a/maps/plan.md' }],
				rewrites: [],
				skipped: []
			})
		).rejects.toThrow();
	});

	it('puts everything back when a migration rewrite or move fails', async () => {
		seed('Work/plan.md', '# Plan\n\n![](../assets/cat.png)');
		seed('b.md', '# B');
		seed('assets/cat.png', 'png');
		seed('AI chats/old.md', '# Old\n\n*AI chat*');
		const api = createCapacitorPlatform();
		await api.listNotes();
		const ids = ['Work/plan.md', 'b.md', 'assets/cat.png', 'AI chats/old.md'];
		const snap = () => ids.map((id) => ({ ...mem.files.get(`notes/${id}`) }));
		const before = snap();
		const plan = {
			moves: [
				{ from: 'assets/cat.png', to: '.fr5a/assets/cat.png' },
				{ from: 'AI chats/old.md', to: '.fr5a/chats/old.md' }
			],
			rewrites: [
				{ id: 'Work/plan.md', text: '# Plan\n\n![](../.fr5a/assets/cat.png)' },
				{ id: 'b.md', text: '# B2' }
			],
			skipped: []
		};
		const untouched = async () => {
			expect(snap()).toEqual(before);
			expect(mem.files.has('notes/.fr5a/assets/cat.png')).toBe(false);
			expect(mem.files.has('notes/.fr5a/chats/old.md')).toBe(false);
			expect((await api.listNotes()).map((n) => n.id).sort()).toEqual([
				'AI chats/old.md',
				'Work/plan.md',
				'b.md'
			]);
		};

		mem.failWrite = (path, data) => path === 'notes/b.md' && data === '# B2';
		await expect(api.migrateStorage!(plan)).rejects.toThrow(/update b\.md.*nothing was changed/);
		await untouched();

		mem.failWrite = null;
		mem.failRename = (from) => from === 'notes/AI chats/old.md';
		await expect(api.migrateStorage!(plan)).rejects.toThrow(/move AI chats\/old\.md.*EXDEV/);
		await untouched();
	});

	it('reads, writes and re-indexes a note', async () => {
		seed('a.md', '# Alpha');
		const api = createCapacitorPlatform();
		const changed = vi.fn();
		api.onNotesChanged(changed);
		await api.writeNote('a.md', '# Renamed\nnew #x');
		expect(await api.readNote('a.md')).toBe('# Renamed\nnew #x');
		expect((await api.listNotes())[0]).toMatchObject({ title: 'Renamed', tags: ['x'] });
		await new Promise((r) => setTimeout(r, 150));
		expect(changed).toHaveBeenCalledTimes(1);
	});

	it('a save never overwrites text it was not made from', async () => {
		seed('a.md', '# A\n');
		const api = createCapacitorPlatform();
		expect(await api.writeNote('a.md', '# A\nmine\n', '# A\n')).toBeUndefined();
		mem.files.get('notes/a.md')!.data = '# A\ntheirs\n'; // a sync meanwhile
		expect(await api.writeNote('a.md', '# A\nmine 2\n', '# A\nmine\n')).toBe('# A\ntheirs\n');
		expect(await api.readNote('a.md')).toBe('# A\ntheirs\n');
		// Already there: nothing to do. Gone: written.
		expect(await api.writeNote('a.md', '# A\ntheirs\n', 'other')).toBeUndefined();
		mem.files.delete('notes/a.md');
		expect(await api.writeNote('a.md', '# A\nback\n', '# A\n')).toBeUndefined();
		expect(await api.readNote('a.md')).toBe('# A\nback\n');
	});

	it('two notes made at once with one title get two files', async () => {
		const api = createCapacitorPlatform();
		const made = await Promise.all([
			api.createNote('Same', '', '# One'),
			api.createNote('Same', '', '# Two')
		]);
		expect(made.map((n) => n.id)).toEqual(['Same.md', 'Same_2.md']);
		expect(await api.readNote('Same.md')).toBe('# One');
	});

	it('creates notes with unique names inside a safe folder', async () => {
		const api = createCapacitorPlatform();
		const a = await api.createNote('My/Note', 'work');
		expect(a.id).toBe('work/My-Note.md');
		expect(await api.readNote(a.id)).toBe('# My-Note\n\n');
		const b = await api.createNote('My/Note', 'work', '# body');
		expect(b.id).toBe('work/My-Note_2.md');
		expect(b.title).toBe('body');
		const c = await api.createNote(undefined, '../..');
		expect(c.id).toBe('Untitled.md');
		expect((await api.listNotes()).length).toBe(3);
	});

	it('lists and creates folders, including empty ones', async () => {
		seed('x/y/n.md', 'n');
		const api = createCapacitorPlatform();
		expect(await api.createFolder('new', 'x')).toBe('x/new');
		expect(await api.createFolder('new', 'x')).toBe('x/new 2');
		await expect(api.createFolder('  ')).rejects.toThrow('empty');
		expect(await api.listFolders()).toEqual(['x', 'x/new', 'x/new 2', 'x/y']);
	});

	it('soft-deletes into the trash, restores and permanently deletes', async () => {
		seed('d/n.md', '# N');
		const api = createCapacitorPlatform();
		await api.deleteNote('d/n.md');
		expect(await api.listNotes()).toEqual([]);
		const trash = await api.listTrash();
		expect(trash.map((t) => t.id)).toEqual(['.fr5a_trash/d/n.md']);

		// Restoring onto an occupied path dedupes the name.
		await api.writeNote('d/n.md', '# Newer');
		const restored = await api.restoreNote('.fr5a_trash/d/n.md');
		expect(restored).toBe('d/n 2.md');
		expect((await api.listNotes()).map((n) => n.id).sort()).toEqual(['d/n 2.md', 'd/n.md']);

		await api.deleteNote('d/n.md');
		await api.permanentDelete('.fr5a_trash/d/n.md');
		expect(await api.listTrash()).toEqual([]);
	});

	it('moves and renames notes and folders', async () => {
		seed('work/a.md', '# A\n<!-- ai: local -->');
		seed('work/deep/b.md', '# B');
		seed('c.md', '# C');
		const api = createCapacitorPlatform();
		expect((await api.listNotes()).find((n) => n.id === 'work/a.md')?.aiLocal).toBe(true);
		expect(await api.moveNote('c.md', 'Renamed')).toBe('Renamed.md');
		expect(await api.moveNote('Renamed.md', 'work/a.md')).toBe('work/a 2.md');
		await expect(api.moveNote('work/a.md', '.fr5a/a.md')).rejects.toThrow('hidden');

		expect(await api.moveFolder('work', 'archive/work')).toBe('archive/work');
		expect((await api.listNotes()).map((n) => n.id).sort()).toEqual([
			'archive/work/a 2.md',
			'archive/work/a.md',
			'archive/work/deep/b.md'
		]);
		expect(await api.readNote('archive/work/deep/b.md')).toBe('# B');
		await expect(api.moveFolder('archive', 'archive/x')).rejects.toThrow('into itself');
		await api.createFolder('taken');
		await expect(api.moveFolder('archive', 'taken')).rejects.toThrow('already exists');
	});

	it('deletes a folder into the trash, refusing locked notes and the root', async () => {
		seed('work/a.md', '# A');
		seed('work/deep/b.md', '# B');
		seed('work/deep/img.png', 'png');
		seed('c.md', '# C');
		const api = createCapacitorPlatform();
		await api.deleteFolder('work');
		expect((await api.listNotes()).map((n) => n.id)).toEqual(['c.md']);
		expect(await api.listFolders()).toEqual([]);
		expect((await api.listTrash()).map((t) => t.id).sort()).toEqual([
			'.fr5a_trash/work/a.md',
			'.fr5a_trash/work/deep/b.md'
		]);
		expect(mem.files.has('notes/.fr5a_trash/work/deep/img.png')).toBe(true);

		seed('keep/l.md', '<!-- locked: true -->\n# L');
		const again = createCapacitorPlatform();
		await expect(again.deleteFolder('keep')).rejects.toThrow('locked');
		expect((await again.listNotes()).some((n) => n.id === 'keep/l.md')).toBe(true);
		await expect(again.deleteFolder('')).rejects.toThrow('root');
	});

	it('refuses to delete a locked note', async () => {
		seed('l.md', '<!-- locked: true -->\n# L');
		const api = createCapacitorPlatform();
		await expect(api.deleteNote('l.md')).rejects.toThrow('locked');
		expect((await api.listNotes()).length).toBe(1);
	});

	it('rebuilds the index on resume and notifies listeners', async () => {
		const api = createCapacitorPlatform();
		expect(await api.listNotes()).toEqual([]);
		const changed = vi.fn();
		api.onNotesChanged(changed);
		seed('pulled.md', '# From elsewhere'); // e.g. written while backgrounded
		expect(mem.resume).toHaveLength(1);
		mem.resume[0]();
		await flush();
		await flush();
		expect((await api.listNotes()).map((n) => n.id)).toEqual(['pulled.md']);
		expect(changed).toHaveBeenCalled();
	});

	it('lists every note while it rebuilds, and keeps what is saved meanwhile', async () => {
		seed('a.md', '# A');
		seed('b.md', '# B');
		const api = createCapacitorPlatform();
		expect(await api.listNotes()).toHaveLength(2);
		seed('c.md', '# C');
		mem.files.delete('notes/b.md');
		mem.resume[0]();
		expect((await api.listNotes()).map((n) => n.title).sort()).toEqual(['A', 'B']);
		const made = api.createNote('New', '', '# New');
		await api.writeNote('a.md', '# A, edited');
		await made;
		await vi.waitFor(async () =>
			expect((await api.listNotes()).map((n) => n.title).sort()).toEqual(['A, edited', 'C', 'New'])
		);
	});

	it('persists UI state as JSON in Preferences', async () => {
		const api = createCapacitorPlatform();
		expect(await api.getState('settings')).toBeNull();
		await api.setState('settings', { vim: true });
		expect(mem.prefs.get('fr5a:settings')).toBe('{"vim":true}');
		expect(await api.getState('settings')).toEqual({ vim: true });
		await api.setState('settings', null);
		expect(await api.getState('settings')).toBeNull();
	});

	it('unsubscribes listeners', async () => {
		const api = createCapacitorPlatform();
		const changed = vi.fn();
		const off = api.onNotesChanged(changed);
		off();
		await api.createNote('x');
		await new Promise((r) => setTimeout(r, 150));
		expect(changed).not.toHaveBeenCalled();
	});

	it('reports sync as not set up until a remote is connected', async () => {
		const api = createCapacitorPlatform();
		expect(await api.syncStatus!()).toEqual({ remote: null, hasToken: false, unsent: false });
		expect(await api.syncNow()).toEqual({
			ok: false,
			error: { code: 'not-a-repo', message: 'The notes folder is not a git repository.' }
		});
		expect(await api.syncConflicts()).toEqual([]);
	});

	it('a second sync does not wait for the first', async () => {
		const api = createCapacitorPlatform();
		const both = await Promise.all([api.syncNow(), api.syncNow(true)]);
		expect(both.map((r) => !r.ok && r.error.code)).toEqual(['not-a-repo', 'busy']);
	});

	it('rejects non-HTTPS remotes before storing anything', async () => {
		const api = createCapacitorPlatform();
		const res = await api.syncSetup!('git@github.com:me/notes.git', 'tok');
		expect(res).toMatchObject({ ok: false, error: { code: 'no-remote' } });
		expect(mem.secure.size).toBe(0);
	});

	it('keeps the token in secure storage only, and sends it over native HTTP', async () => {
		const api = createCapacitorPlatform();
		const res = await api.syncSetup!('https://github.com/me/notes.git', ' ghp_secret ');
		// The mocked remote answers 401: surfaced as an auth error, nothing cloned.
		expect(res).toMatchObject({ ok: false, error: { code: 'auth' } });
		expect(mem.secure.get(TOKEN_KEY)).toBe('ghp_secret');
		for (const [, v] of mem.prefs) expect(v).not.toContain('ghp_secret');
		for (const [, f] of mem.files) expect(f.data).not.toContain('ghp_secret');
		const req = mem.http[0] as { url: string; headers: Record<string, string> };
		expect(req.url).toBe('https://github.com/me/notes.git/info/refs?service=git-upload-pack');
		expect(req.headers.Authorization).toBe(`Basic ${btoa('ghp_secret:x-oauth-basic')}`);
		expect(await api.syncStatus!()).toEqual({ remote: null, hasToken: true, unsent: false });
		await api.syncForgetToken!();
		expect(mem.secure.has(TOKEN_KEY)).toBe(false);
	});
});

describe('files as bytes', () => {
	it('lists, reads, writes and removes files by mode', async () => {
		seed('.git/HEAD', 'x');
		seed('a.md', '# A');
		seed('Health/repo/.git/HEAD', 'x');
		seed('Health/repo/n.md', 'x');
		const api = createCapacitorPlatform();
		expect(await api.getSyncPolicy!()).toBeNull();
		await api.setSyncPolicy!({ schema: 1, default: 'ai', folders: { Health: 'private' } });
		const bytes = new Uint8Array([0, 255, 10, 13, 200]);
		await api.writeFileBytes!('Health/deep/x.png', bytes, 5000);
		await api.writeFileBytes!('Health/n.md', new TextEncoder().encode('# From afar'), 5000);
		expect((await api.listFilesOf!('private')).map((f) => f.path).sort()).toEqual([
			'Health/deep/x.png',
			'Health/n.md'
		]);
		expect(await api.readFileBytes!('Health/deep/x.png')).toEqual(bytes);
		expect(await api.readFileBytes!('nope.md')).toBeNull();
		await api.removeFile!('Health/deep/x.png');
		expect(mem.dirs.has('notes/Health/deep')).toBe(false);
		for (const p of ['../x', '.git/config', 'Health/repo/n.md'])
			await expect(api.writeFileBytes!(p, bytes, 1), p).rejects.toThrow(/Not a file/);
		const notes = await api.listNotes();
		expect(notes.find((n) => n.id === 'Health/n.md')?.mtime).toBe(5000);
		expect([...mem.files.keys()].filter((p) => p.includes('incoming'))).toEqual([]);
	});

	it('listing rejects when a folder can’t be read', async () => {
		seed('Health/a.md', 'x');
		const api = createCapacitorPlatform();
		await api.listNotes();
		mem.failDir = 'notes/Health';
		await expect(api.listFilesOf!('ai')).rejects.toThrow();
	});
});

describe('capacitor platform (web build)', () => {
	beforeEach(() => {
		mem.platform = 'web';
		mem.timesMissing = true;
		vi.stubGlobal('sessionStorage', fakeStorage());
		vi.stubGlobal('localStorage', fakeStorage());
		vi.stubGlobal('window', new EventTarget());
		vi.stubGlobal(
			'document',
			Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState })
		);
		return () => vi.unstubAllGlobals();
	});

	it('lists, reads, writes and removes files by mode', async () => {
		seed('.git/HEAD', 'x');
		seed('a.md', '# A');
		seed('Health/repo/.git/HEAD', 'x');
		seed('Health/repo/n.md', 'x');
		const api = createCapacitorPlatform();
		expect(await api.getSyncPolicy!()).toBeNull();
		await api.setSyncPolicy!({ schema: 1, default: 'ai', folders: { Health: 'private' } });
		const bytes = new Uint8Array([0, 255, 10, 13, 200]);
		await api.writeFileBytes!('Health/deep/x.png', bytes, 5000);
		await api.writeFileBytes!('Health/n.md', new TextEncoder().encode('# From afar'), 5000);
		expect((await api.listFilesOf!('private')).map((f) => f.path).sort()).toEqual([
			'Health/deep/x.png',
			'Health/n.md'
		]);
		expect(await api.readFileBytes!('Health/deep/x.png')).toEqual(bytes);
		expect(await api.readFileBytes!('nope.md')).toBeNull();
		await api.removeFile!('Health/deep/x.png');
		expect(mem.dirs.has('notes/Health/deep')).toBe(false);
		for (const p of ['../x', '.git/config', 'Health/repo/n.md'])
			await expect(api.writeFileBytes!(p, bytes, 1), p).rejects.toThrow(/Not a file/);
	});

	it('reports itself as web', () => {
		expect(createCapacitorPlatform().platform).toBe('web');
	});

	it('keeps secrets and the sync token in sessionStorage, never in secure storage', async () => {
		const api = createCapacitorPlatform();
		await api.setSecret('openai', 'sk-1');
		expect(await api.getSecret('openai')).toBe('sk-1');
		expect(sessionStorage.getItem('fr5a:secret:openai')).toBe('sk-1');
		// Git goes over the browser's fetch on web, not native HTTP.
		const fetch = vi.fn(async () => new Response('', { status: 401 }));
		vi.stubGlobal('fetch', fetch);
		expect(await api.syncSetup!('https://example.com/me/notes.git', 'tok')).toMatchObject({
			ok: false,
			error: { code: 'auth' }
		});
		expect(fetch).toHaveBeenCalled();
		expect(mem.http).toHaveLength(0);
		expect(sessionStorage.getItem(`fr5a:${TOKEN_KEY}`)).toBe('tok');
		expect(mem.secure.size).toBe(0);
		await api.syncForgetToken!();
		await api.setSecret('openai', null);
		expect(sessionStorage.getItem(`fr5a:${TOKEN_KEY}`)).toBeNull();
		expect(await api.getSecret('openai')).toBeNull();
	});

	it('keeps device secrets in localStorage, apart from the session ones', async () => {
		const api = createCapacitorPlatform();
		await api.setSecret('login', 'device', { device: true });
		await api.setSecret('login', 'session');
		expect(localStorage.getItem('fr5a:device:login')).toBe('device');
		expect(sessionStorage.length).toBe(1);
		expect(await api.getSecret('login', { device: true })).toBe('device');
		expect(await api.getSecret('login')).toBe('session');
		await api.setSecret('login', null, { device: true });
		expect(localStorage.length).toBe(0);
		expect(await api.getSecret('login')).toBe('session');
	});

	/** What another tab's write looks like here. */
	const storageEvent = (key: string, newValue: string | null) =>
		window.dispatchEvent(
			Object.assign(new Event('storage'), { key: `CapacitorStorage.${key}`, newValue })
		);

	it('follows another tab into its space, after saving its edits into its own', async () => {
		const reload = vi.fn();
		vi.stubGlobal('location', { reload });
		const api = createCapacitorPlatform();
		const id = (await api.createNote('Mine')).id;
		api.onLeave!(async () => void (await api.writeNote(id, '# Late edit')));
		storageEvent('fr5a:space', 'a');
		await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
		expect(mem.files.get('notes/Mine.md')!.data).toBe('# Late edit');
		expect(await api.currentSpace!()).toBeNull();
	});

	it('a second tab of an adopted space saves its edits where the notes went', async () => {
		const reload = vi.fn();
		vi.stubGlobal('location', { reload });
		const api = createCapacitorPlatform();
		const id = (await api.createNote('Mine')).id;
		await api.setSecret('openai', 'sk-1');
		api.onLeave!(async () => void (await api.writeNote(id, '# Late edit')));
		mem.dirs.add('spaces/a/notes');
		mem.files.set('spaces/a/notes/Mine.md', { data: '# Mine', mtime: 1 });
		mem.files.delete('notes/Mine.md');
		storageEvent('fr5a:spaceAdopt', 'a');
		storageEvent('fr5a:space', 'a');
		storageEvent('fr5a:spaceAdopt', null);
		await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
		expect(mem.files.get('spaces/a/notes/Mine.md')!.data).toBe('# Late edit');
		expect(mem.files.has('notes/Mine.md')).toBe(false);
		expect(sessionStorage.getItem('fr5a:@a:secret:openai')).toBe('sk-1');
		expect(sessionStorage.getItem('fr5a:secret:openai')).toBeNull();
	});

	it('swallows FileTimes errors and drops utimes from the git fs', async () => {
		seed('a.md', '# A');
		await expect(setFileMtime('notes/a.md', 5)).resolves.toBeUndefined();
		expect((createCapFs().promises as { utimes?: unknown }).utimes).toBeUndefined();
		mem.platform = 'android';
		await expect(setFileMtime('notes/a.md', 5)).rejects.toThrow('not implemented');
	});

	it('fires onLeave on pagehide and when the tab is hidden', async () => {
		const api = createCapacitorPlatform();
		const cb = vi.fn(async () => {});
		const off = api.onLeave!(cb);
		window.dispatchEvent(new Event('pagehide'));
		expect(cb).toHaveBeenCalledTimes(1);
		document.dispatchEvent(new Event('visibilitychange'));
		expect(cb).toHaveBeenCalledTimes(1); // still visible
		(document as { visibilityState: string }).visibilityState = 'hidden';
		document.dispatchEvent(new Event('visibilitychange'));
		expect(cb).toHaveBeenCalledTimes(2);
		off();
		window.dispatchEvent(new Event('pagehide'));
		expect(cb).toHaveBeenCalledTimes(2);
		expect(api.onBackButton!(() => true)).toBeTypeOf('function');
	});

	it('reads binary git files as bytes and app-written notes as text', async () => {
		seed('a.md', '# Ä');
		const fs = createCapFs().promises as unknown as {
			readFile(p: string, o?: string): Promise<Uint8Array | string>;
			writeFile(p: string, d: Uint8Array | string): Promise<void>;
		};
		expect(new TextDecoder().decode((await fs.readFile('/notes/a.md')) as Uint8Array)).toBe('# Ä');
		await fs.writeFile('/notes/b.md', new TextEncoder().encode('# B'));
		expect(mem.files.get('notes/b.md')!.data).toBeInstanceOf(Blob);
		expect(await fs.readFile('/notes/b.md', 'utf8')).toBe('# B');
		expect(await createCapacitorPlatform().readNote('b.md')).toBe('# B');
	});

	it('stores extensions in IndexedDB and caches/revokes blob URLs on reinstall and remove', async () => {
		const created: string[] = [];
		const revoked: string[] = [];
		const origCreate = URL.createObjectURL;
		const origRevoke = URL.revokeObjectURL;
		let seq = 0;
		URL.createObjectURL = vi.fn(() => {
			const url = `blob:ext-${++seq}`;
			created.push(url);
			return url;
		});
		URL.revokeObjectURL = vi.fn((u: string) => {
			revoked.push(u);
		});
		try {
			const api = createCapacitorPlatform();
			const pkg: ExtPackageFile = {
				format: 'fr5a-extension',
				manifest: {
					id: 'money',
					name: 'Money',
					version: '1.0.0',
					api: EXT_API,
					main: 'main.js',
					agent: { doc: '# Money Guide', folders: ['Money'] }
				},
				files: { 'main.js': '/* v1 */' }
			};
			await api.installExtension!(pkg);
			expect(await api.readExtensionPackage!('money')).toEqual(pkg);
			expect(await api.readExtensionPackage!('missing')).toBeNull();
			const url1 = await api.extensionFileUrl!('money', 'main.js');
			const url1Again = await api.extensionFileUrl!('money', 'main.js');
			expect(url1).toBe('blob:ext-1');
			expect(url1Again).toBe(url1);
			expect(created).toEqual(['blob:ext-1']);

			// Reinstall revokes the previous blob URL and serves a fresh one.
			await api.installExtension!({
				...pkg,
				manifest: { ...pkg.manifest, version: '1.1.0' },
				files: { 'main.js': '/* v2 */' }
			});
			await flush();
			expect(revoked).toEqual(['blob:ext-1']);
			const url2 = await api.extensionFileUrl!('money', 'main.js');
			expect(url2).toBe('blob:ext-2');

			// Remove revokes cached blob URLs and deletes the files.
			await api.removeExtension!('money');
			await flush();
			expect(revoked).toEqual(['blob:ext-1', 'blob:ext-2']);
			expect(await api.listExtensions!()).toEqual([]);
			await expect(api.extensionFileUrl!('money', 'main.js')).rejects.toThrow();
		} finally {
			URL.createObjectURL = origCreate;
			URL.revokeObjectURL = origRevoke;
		}
	});
});

describe('capacitor platform extensions (native)', () => {
	it('installs under Directory.Data extensions/ (never inside notes/), resolves convertFileSrc URLs, and rejects bad names', async () => {
		const api = createCapacitorPlatform();
		expect(await api.listExtensions!()).toEqual([]);

		const pkg: ExtPackageFile = {
			format: 'fr5a-extension',
			manifest: {
				id: 'money',
				name: 'Money',
				version: '1.0.0',
				api: EXT_API,
				main: 'main.js',
				agent: { doc: '# Money Guide', folders: ['Money'], marker: '<!-- money: 1 -->' }
			},
			files: { 'main.js': '/* main */', 'grid.js': '/* grid */' }
		};
		const installed = await api.installExtension!(pkg);
		expect(installed.manifest.id).toBe('money');
		expect(installed.files).toEqual(['grid.js', 'main.js']);
		expect(await api.readExtensionPackage!('money')).toEqual(pkg);
		expect(await api.readExtensionPackage!('missing')).toBeNull();
		await expect(api.readExtensionPackage!('../money')).rejects.toThrow(/Invalid extension id/);
		// Stored under extensions/<id>/ outside notes/.
		expect(mem.files.has('extensions/money/main.js')).toBe(true);
		expect(mem.files.has('extensions/money/manifest.json')).toBe(true);
		expect(mem.files.has('extensions/money/installed.json')).toBe(true);
		expect([...mem.files.keys()].some((k) => k.startsWith('notes/extensions'))).toBe(false);

		expect(await api.listExtensions!()).toEqual([installed]);
		expect(await api.extensionFileUrl!('money', 'main.js')).toBe(
			'file:///data/app/files/extensions/money/main.js'
		);

		// Invalid ids / filenames are rejected before touching storage.
		await expect(api.extensionFileUrl!('../money', 'main.js')).rejects.toThrow();
		await expect(api.extensionFileUrl!('money', 'manifest.json')).rejects.toThrow();
		await expect(api.extensionFileUrl!('money', '../evil.js')).rejects.toThrow();
		await expect(api.removeExtension!('../money')).rejects.toThrow();
		await expect(
			api.installExtension!({
				...pkg,
				manifest: { ...pkg.manifest, api: 99 as 1 }
			})
		).rejects.toThrow(/newer fr5a/i);

		await api.removeExtension!('money');
		expect(await api.listExtensions!()).toEqual([]);
		await expect(api.extensionFileUrl!('money', 'main.js')).rejects.toThrow();
	});
});

describe('capacitor platform spaces', () => {
	const reload = vi.fn();
	beforeEach(() => {
		reload.mockClear();
		vi.stubGlobal('location', { reload });
		return () => vi.unstubAllGlobals();
	});

	/** Switch, then start over as the reload would. */
	async function open(
		api: ReturnType<typeof createCapacitorPlatform>,
		id: string | null,
		opts?: { adopt?: boolean }
	) {
		await api.openSpace!(id, opts);
		expect(reload).toHaveBeenCalledTimes(1);
		reload.mockClear();
		return createCapacitorPlatform();
	}
	const titles = async (api: ReturnType<typeof createCapacitorPlatform>) =>
		(await api.listNotes()).map((n) => n.title).sort();
	const pathsIn = (dir: string) => [...mem.files.keys()].filter((p) => p.startsWith(`${dir}/`));

	/** The default space with a note, its git folder, state and secrets. */
	async function fillDefault() {
		const api = createCapacitorPlatform();
		await api.createNote('Mine');
		mem.dirs.add('notes/.git');
		mem.files.set('notes/.git/HEAD', { data: 'ref: refs/heads/main', mtime: 1 });
		await api.setState('settings', { vim: true });
		await api.setState('theme', 'dark');
		mem.prefs.set('fr5a:syncRepos', '["private"]');
		await api.setSecret('openai', 'sk-1');
		await api.setSecret('login', 'dev', { device: true });
		mem.secure.set(TOKEN_KEY, 'tok');
		mem.secure.set('token:private', 'tok2');
		return api;
	}

	it('keeps the names of the default space as they were', async () => {
		const api = await fillDefault();
		expect(await api.currentSpace!()).toBeNull();
		expect(await api.getWorkspace()).toBe('/data/app/files/notes');
		expect(mem.files.has('notes/Mine.md')).toBe(true);
		expect([...mem.prefs.keys()].sort()).toEqual(['fr5a:settings', 'fr5a:syncRepos', 'fr5a:theme']);
		expect([...mem.secure.keys()].sort()).toEqual([
			'device:login',
			TOKEN_KEY,
			'secret:openai',
			'token:private'
		]);
	});

	it('separates notes, state, secrets and the git folder; shares the theme', async () => {
		let api = await open(await fillDefault(), 'a');
		expect(await api.currentSpace!()).toBe('a');
		expect(await api.getWorkspace()).toBe('/data/app/files/spaces/a/notes');
		expect(await api.listNotes()).toEqual([]);
		expect(await api.getState('settings')).toBeNull();
		expect(await api.getState('theme')).toBe('dark');
		expect(await api.getSecret('openai')).toBeNull();
		expect(await api.getSecret('login', { device: true })).toBe('dev');
		expect(await api.syncStatus!()).toEqual({ remote: null, hasToken: false, unsent: false });
		expect(await api.syncRepos!()).toHaveLength(1);
		expect(await api.syncNow()).toMatchObject({ ok: false, error: { code: 'not-a-repo' } });

		await api.createNote('Theirs');
		await api.setState('settings', { vim: false });
		await api.setSecret('openai', 'sk-a');
		await api.syncSetup!('https://github.com/me/notes.git', 'tok-a');
		expect(pathsIn('spaces/a/notes')).toContain('spaces/a/notes/Theirs.md');
		expect(mem.prefs.get('fr5a:@a:settings')).toBe('{"vim":false}');
		expect(mem.secure.get('@a:secret:openai')).toBe('sk-a');
		expect(mem.secure.get(`@a:${TOKEN_KEY}`)).toBe('tok-a');

		api = await open(api, null);
		expect(await api.currentSpace!()).toBeNull();
		expect(mem.prefs.has('fr5a:space')).toBe(false);
		expect(await titles(api)).toEqual(['Mine']);
		expect(await api.getState('settings')).toEqual({ vim: true });
		expect(await api.getSecret('openai')).toBe('sk-1');
		expect(mem.secure.get(TOKEN_KEY)).toBe('tok');
		expect(mem.files.has('notes/.git/HEAD')).toBe(true);
	});

	it('adopt moves everything into a new space and empties the default one', async () => {
		let api = await open(await fillDefault(), 'a', { adopt: true });
		expect(await api.currentSpace!()).toBe('a');
		expect(await titles(api)).toEqual(['Mine']);
		expect(mem.files.has('spaces/a/notes/.git/HEAD')).toBe(true);
		expect(pathsIn('notes')).toEqual([]);
		expect(await api.getState('settings')).toEqual({ vim: true });
		expect(await api.getSecret('openai')).toBe('sk-1');
		expect([...mem.prefs.keys()].sort()).toEqual([
			'fr5a:@a:settings',
			'fr5a:@a:syncRepos',
			'fr5a:space',
			'fr5a:theme'
		]);
		expect([...mem.secure.keys()].sort()).toEqual([
			`@a:${TOKEN_KEY}`,
			'@a:secret:openai',
			'@a:token:private',
			'device:login'
		]);

		api = await open(api, null);
		expect(await api.listNotes()).toEqual([]);
		expect(await api.getState('settings')).toBeNull();
		expect(await api.syncStatus!()).toEqual({ remote: null, hasToken: false, unsent: false });
	});

	it('adopt leaves the default space alone when the space exists', async () => {
		let api = await open(await fillDefault(), 'a');
		api = await open(api, null);
		api = await open(api, 'a', { adopt: true });
		expect(await api.listNotes()).toEqual([]);
		expect(mem.files.has('notes/Mine.md')).toBe(true);
		expect(mem.prefs.get('fr5a:settings')).toBe('{"vim":true}');
		expect(mem.secure.get(TOKEN_KEY)).toBe('tok');
	});

	it('an adoption that fails before the move changes nothing, and can be tried again', async () => {
		let api = await fillDefault();
		mem.failRename = () => true;
		await expect(api.openSpace!('a', { adopt: true })).rejects.toThrow('EXDEV');
		expect(reload).not.toHaveBeenCalled();
		expect(await titles(api)).toEqual(['Mine']);

		// The app was closed there: the next start drops the copies.
		api = createCapacitorPlatform();
		expect(await api.currentSpace!()).toBeNull();
		expect(await titles(api)).toEqual(['Mine']);
		expect([...mem.prefs.keys(), ...mem.secure.keys()].filter((k) => /@|Adopt/.test(k))).toEqual(
			[]
		);

		mem.failRename = null;
		api = await open(api, 'a', { adopt: true });
		expect(await titles(api)).toEqual(['Mine']);
		expect(await api.getSecret('openai')).toBe('sk-1');
	});

	it('an adoption cut off after the move is finished at the next start', async () => {
		await fillDefault();
		// What the disk holds then: the notes moved, everything else copied, nothing cleaned up.
		mem.prefs.set('fr5a:spaceAdopt', 'a');
		mem.prefs.set('fr5a:@a:settings', '{"vim":true}');
		mem.dirs.add('spaces').add('spaces/a').add('spaces/a/notes');
		for (const p of pathsIn('notes')) {
			mem.files.set(`spaces/a/${p}`, mem.files.get(p)!);
			mem.files.delete(p);
		}
		const api = createCapacitorPlatform();
		expect(await api.currentSpace!()).toBe('a');
		expect(await titles(api)).toEqual(['Mine']);
		expect(await api.getSecret('openai')).toBe('sk-1');
		expect(mem.prefs.has('fr5a:spaceAdopt')).toBe(false);
		expect(mem.prefs.has('fr5a:settings')).toBe(false);
		expect(mem.secure.has(TOKEN_KEY)).toBe(false);
	});

	it('saves queued edits before it switches', async () => {
		const api = await fillDefault();
		api.onLeave!(async () => void (await api.writeNote('Mine.md', '# Edited')));
		await open(api, 'a', { adopt: true });
		expect(mem.files.get('spaces/a/notes/Mine.md')!.data).toBe('# Edited');
	});

	it('waits for a running sync', async () => {
		const api = await fillDefault();
		const order: string[] = [];
		const sync = api.syncSetup!('https://github.com/me/notes.git', 'tok').then(() =>
			order.push('sync')
		);
		reload.mockImplementationOnce(() => order.push('reload'));
		await Promise.all([sync, api.openSpace!('a')]);
		expect(order).toEqual(['sync', 'reload']);
	});

	it('does nothing for the space that is open', async () => {
		const api = await open(createCapacitorPlatform(), 'a');
		await api.openSpace!('a', { adopt: true });
		expect(reload).not.toHaveBeenCalled();
	});

	it('removes a space, but not the open one', async () => {
		let api = await open(await fillDefault(), 'a');
		await api.createNote('Theirs');
		await api.setState('settings', { vim: false });
		await api.setSecret('openai', 'sk-a');
		await expect(api.removeSpace!('a')).rejects.toThrow(/open space/);
		api = await open(api, null);
		await api.removeSpace!('a');
		const left = [...mem.files.keys(), ...mem.dirs, ...mem.prefs.keys(), ...mem.secure.keys()];
		expect(left.filter((k) => k.includes('@a:') || k.startsWith('spaces/'))).toEqual([]);
		expect(await titles(api)).toEqual(['Mine']);
		expect(await api.getSecret('openai')).toBe('sk-1');
		await api.removeSpace!('never');
	});

	it('refuses bad ids', async () => {
		const api = createCapacitorPlatform();
		for (const id of ['', 'A', '../a', 'a/b', 'a b', 'a'.repeat(65)]) {
			await expect(api.openSpace!(id)).rejects.toThrow('Invalid space id');
			await expect(api.removeSpace!(id)).rejects.toThrow('Invalid space id');
		}
		expect(reload).not.toHaveBeenCalled();
	});
});
