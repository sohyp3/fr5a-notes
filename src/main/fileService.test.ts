import {
	access,
	chmod,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	stat,
	symlink,
	utimes,
	writeFile
} from 'node:fs/promises';
import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileService } from './fileService';
import type { NoteIndex } from './db';
import type { NoteMeta } from '../shared/types';

/** In-memory stand-in for the SQLite index (better-sqlite3 is built for Electron's ABI). */
function memIndex() {
	const notes = new Map<string, NoteMeta>();
	const index = {
		upsert: (m: NoteMeta) => notes.set(m.id, m),
		remove: (id: string) => notes.delete(id),
		removeUnder: (dir: string) => {
			for (const id of [...notes.keys()]) if (id.startsWith(`${dir}/`)) notes.delete(id);
		},
		clear: () => notes.clear()
	};
	return { notes, index: index as unknown as NoteIndex };
}

const exists = (p: string) =>
	access(p).then(
		() => true,
		() => false
	);

describe('FileService move / rename', () => {
	let root: string;
	let svc: FileService;
	let notes: Map<string, NoteMeta>;

	beforeEach(async () => {
		root = await mkdtemp(path.join(tmpdir(), 'fr5a-fs-'));
		await mkdir(path.join(root, 'work/deep'), { recursive: true });
		await writeFile(path.join(root, 'work/a.md'), '# A\n\n<!-- ai: local -->\n');
		await writeFile(path.join(root, 'work/deep/b.md'), '# B\n');
		await writeFile(path.join(root, 'c.md'), '# C\n');
		const mem = memIndex();
		notes = mem.notes;
		svc = new FileService(root, mem.index, () => {});
		await svc.start();
	});

	afterEach(async () => {
		await svc.stop();
		await rm(root, { recursive: true, force: true });
	});

	it('indexes the ai: local marker', () => {
		expect(notes.get('work/a.md')?.aiLocal).toBe(true);
		expect(notes.get('c.md')?.aiLocal).toBe(false);
	});

	it('indexes an encrypted note by its file name only', async () => {
		await svc.write(
			'secret.md',
			'<!-- pinned: true -->\n-----BEGIN PGP MESSAGE-----\n\nwV4D #tag\n-----END PGP MESSAGE-----\n'
		);
		expect(notes.get('secret.md')).toMatchObject({
			title: 'secret',
			snippet: '',
			tags: [],
			pinned: true,
			encrypted: true
		});
		expect(notes.get('c.md')?.encrypted).toBe(false);
	});

	it('lists a .csv file as a note: file-name title, first-row snippet, no tags or metadata', async () => {
		await svc.write('Budget.csv', '<!-- pinned: true -->,"Item, name",#tag\n=SUM(A1:A2),2,3\n');
		expect(notes.get('Budget.csv')).toMatchObject({
			title: 'Budget',
			snippet: '<!-- pinned: true --> · Item, name · #tag',
			tags: [],
			pinned: false,
			locked: false,
			aiLocal: false,
			encrypted: false
		});
	});

	it('keeps YAML frontmatter out of the title, snippet and tags', async () => {
		await svc.write(
			'atlas.md',
			'---\nowner: me\ntags: [secret/config]\n---\n# Atlas\n\nVisible body #work\n'
		);
		expect(notes.get('atlas.md')).toMatchObject({ title: 'Atlas', tags: ['work'] });
		expect(notes.get('atlas.md')?.snippet).toContain('Visible body');
	});

	it('reads a note that opens with a --- rule as body, not frontmatter', async () => {
		await svc.write('rule.md', '---\nIntro text #kept\nstatus: draft\n---\nmore\n');
		// Frontmatter would have hidden the tag and the intro.
		expect(notes.get('rule.md')?.tags).toEqual(['kept']);
		expect(notes.get('rule.md')?.snippet).toContain('Intro text');
	});

	it('leaves the file (and its mtime) alone when the content is unchanged', async () => {
		const file = path.join(root, 'c.md');
		const past = new Date('2020-01-01T00:00:00Z');
		await utimes(file, past, past);
		await svc.write('c.md', '# C\n');
		expect((await stat(file)).mtimeMs).toBe(past.getTime());
		await svc.write('c.md', '# C\n\nmore');
		expect((await stat(file)).mtimeMs).toBeGreaterThan(past.getTime());
	});

	it('creates note filenames with underscores instead of spaces', async () => {
		const first = await svc.create('Project meeting notes');
		const second = await svc.create('Project meeting notes');

		expect(first.id).toBe('Project_meeting_notes.md');
		expect(second.id).toBe('Project_meeting_notes_2.md');
		expect(await readFile(path.join(root, first.id), 'utf8')).toBe('# Project meeting notes\n\n');
	});

	it('renames and moves notes, keeping the extension and deduping names', async () => {
		expect(await svc.move('c.md', 'Renamed')).toBe('Renamed.md');
		expect(await readFile(path.join(root, 'Renamed.md'), 'utf8')).toBe('# C\n');
		expect(notes.has('c.md')).toBe(false);
		expect(notes.has('Renamed.md')).toBe(true);

		expect(await svc.move('Renamed.md', 'new/folder/a.md')).toBe('new/folder/a.md');
		// work/a.md is taken in work/: the moved note gets a suffix.
		expect(await svc.move('new/folder/a.md', 'work/a.md')).toBe('work/a 2.md');
		await expect(svc.move('work/a.md', '.fr5a/x.md')).rejects.toThrow('hidden');
	});

	it('moves folders with their notes and refuses bad targets', async () => {
		expect(await svc.moveFolder('work', 'archive/work')).toBe('archive/work');
		expect(await exists(path.join(root, 'archive/work/deep/b.md'))).toBe(true);
		expect([...notes.keys()].sort()).toEqual([
			'archive/work/a.md',
			'archive/work/deep/b.md',
			'c.md'
		]);
		await expect(svc.moveFolder('archive', 'archive/x')).rejects.toThrow('into itself');
		await mkdir(path.join(root, 'taken'));
		await expect(svc.moveFolder('archive', 'taken')).rejects.toThrow('already exists');
		await mkdir(path.join(root, 'archive/work/.git'));
		await expect(svc.moveFolder('archive', 'old')).rejects.toThrow('own git repo');
	});

	it('deletes a folder into the trash, refusing locked notes, repos and the root', async () => {
		await writeFile(path.join(root, 'work/deep/img.png'), 'png');
		await svc.deleteFolder('work');
		expect(await exists(path.join(root, 'work'))).toBe(false);
		expect(await exists(path.join(root, '.fr5a_trash/work/deep/b.md'))).toBe(true);
		expect(await exists(path.join(root, '.fr5a_trash/work/deep/img.png'))).toBe(true);
		expect([...notes.keys()]).toEqual(['c.md']);
		expect((await svc.listTrash()).map((n) => n.id).sort()).toEqual([
			'.fr5a_trash/work/a.md',
			'.fr5a_trash/work/deep/b.md'
		]);

		await mkdir(path.join(root, 'keep'));
		await writeFile(path.join(root, 'keep/l.md'), '<!-- locked: true -->\n# L');
		await expect(svc.deleteFolder('keep')).rejects.toThrow('locked');
		expect(await exists(path.join(root, 'keep/l.md'))).toBe(true);
		await mkdir(path.join(root, 'repo/.git'), { recursive: true });
		await expect(svc.deleteFolder('repo')).rejects.toThrow('own git repo');
		await expect(svc.deleteFolder('')).rejects.toThrow('root');
	});
});

describe('FileService app files under .fr5a/', () => {
	let root: string;
	let svc: FileService;
	let notes: Map<string, NoteMeta>;

	beforeEach(async () => {
		root = await mkdtemp(path.join(tmpdir(), 'fr5a-fs-'));
		await mkdir(path.join(root, '.fr5a/chats'), { recursive: true });
		await mkdir(path.join(root, '.fr5a/sessions/device'), { recursive: true });
		await mkdir(path.join(root, '.fr5a/maps'), { recursive: true });
		await mkdir(path.join(root, 'Work'), { recursive: true });
		await writeFile(path.join(root, '.fr5a/chats/talk.md'), '# Talk\n\n*AI chat*\n');
		await writeFile(path.join(root, '.fr5a/sessions/device/s.md'), '# Session\n');
		await writeFile(path.join(root, '.fr5a/top.md'), '# Not a note\n');
		await writeFile(path.join(root, '.fr5a/maps/Ideas.canvas'), '{"nodes":[],"edges":[]}');
		await writeFile(path.join(root, '.fr5a/maps/readme.md'), '# Not a note\n');
		await writeFile(path.join(root, 'Work/plan.md'), '# Plan\n\n![](../assets/cat.png)\n');
		const mem = memIndex();
		notes = mem.notes;
		svc = new FileService(root, mem.index, () => {});
		await svc.start();
	});

	afterEach(async () => {
		await svc.stop();
		await rm(root, { recursive: true, force: true });
	});

	it('indexes saved chats in .fr5a/chats and nothing else in .fr5a', async () => {
		expect([...notes.keys()].sort()).toEqual(['.fr5a/chats/talk.md', 'Work/plan.md']);
		expect(await svc.listFolders()).toEqual(['Work']);
		const chat = await svc.create('Second', '.fr5a/chats', '# Second\n');
		expect(chat.id).toBe('.fr5a/chats/Second.md');
		expect(notes.has('.fr5a/chats/Second.md')).toBe(true);
		// Saved chats move out like notes.
		expect(await svc.move('.fr5a/chats/talk.md', 'Work/talk.md')).toBe('Work/talk.md');
	});

	it('saves and serves images under .fr5a/assets, refusing other dot-folders', async () => {
		const saved = await svc.saveAsset('.fr5a/assets/cat.png', new Uint8Array([1, 2]));
		expect(saved).toBe('.fr5a/assets/cat.png');
		expect(await svc.saveAsset('.fr5a/assets/cat.png', new Uint8Array([3]))).toBe(
			'.fr5a/assets/cat 2.png'
		);
		expect(svc.assetPath('.fr5a/assets/cat.png')).toBe(path.join(root, '.fr5a/assets/cat.png'));
		expect(svc.assetPath('/.fr5a/assets/cat.png')).toBe(path.join(root, '.fr5a/assets/cat.png'));
		expect(svc.assetPath('.git/x.png')).toBeNull();
		await expect(svc.saveAsset('.fr5a/skills/x.png', new Uint8Array([1]))).rejects.toThrow();
		await expect(svc.saveAsset('.git/x.png', new Uint8Array([1]))).rejects.toThrow();
		expect(await svc.listImages('.fr5a/assets')).toEqual([
			'.fr5a/assets/cat 2.png',
			'.fr5a/assets/cat.png'
		]);
		expect(await svc.listImages('.fr5a/sessions')).toEqual([]);
	});

	it('migrates assets and chats, rewriting links and keeping mtimes', async () => {
		await mkdir(path.join(root, 'assets'));
		await mkdir(path.join(root, 'AI chats'));
		await writeFile(path.join(root, 'assets/cat.png'), 'png');
		await writeFile(path.join(root, 'AI chats/old.md'), '# Old\n\n*AI chat*\n');
		const old = new Date('2024-01-02T03:04:05Z');
		for (const f of ['Work/plan.md', 'assets/cat.png', 'AI chats/old.md'])
			await utimes(path.join(root, f), old, old);
		expect(await svc.listImages('assets')).toEqual(['assets/cat.png']);

		const res = await svc.migrateStorage({
			moves: [
				{ from: 'assets/cat.png', to: '.fr5a/assets/cat.png' },
				{ from: 'AI chats/old.md', to: '.fr5a/chats/old.md' }
			],
			rewrites: [{ id: 'Work/plan.md', text: '# Plan\n\n![](../.fr5a/assets/cat.png)\n' }],
			skipped: []
		});
		expect(res).toEqual({ moved: 2, rewritten: 1, skipped: [] });
		expect(await readFile(path.join(root, 'Work/plan.md'), 'utf8')).toContain('../.fr5a/assets');
		for (const f of ['Work/plan.md', '.fr5a/assets/cat.png', '.fr5a/chats/old.md'])
			expect((await stat(path.join(root, f))).mtimeMs).toBe(old.getTime());
		expect(notes.get('Work/plan.md')?.mtime).toBe(old.getTime());
		expect(notes.has('.fr5a/chats/old.md')).toBe(true);
		expect(notes.has('AI chats/old.md')).toBe(false);
		// The emptied folders go.
		expect(await exists(path.join(root, 'assets'))).toBe(false);
		expect(await exists(path.join(root, 'AI chats'))).toBe(false);

		// Outside its scope, or onto a taken file: nothing happens.
		await expect(
			svc.migrateStorage({
				moves: [{ from: 'Work/plan.md', to: '.fr5a/sessions/plan.md' }],
				rewrites: [],
				skipped: []
			})
		).rejects.toThrow();
		await writeFile(path.join(root, 'b.png'), 'png');
		await expect(
			svc.migrateStorage({
				moves: [{ from: 'b.png', to: '.fr5a/assets/cat.png' }],
				rewrites: [],
				skipped: []
			})
		).rejects.toThrow('Already there');
		expect(await exists(path.join(root, 'b.png'))).toBe(true);
	});

	it('puts everything back when a rewrite or a move fails', async () => {
		await mkdir(path.join(root, 'assets'));
		await mkdir(path.join(root, 'AI chats'));
		await writeFile(path.join(root, 'assets/cat.png'), 'png');
		await writeFile(path.join(root, 'AI chats/old.md'), '# Old\n\n*AI chat*\n');
		await writeFile(path.join(root, 'b.md'), '# B\n');
		const old = new Date('2024-01-02T03:04:05Z');
		for (const f of ['Work/plan.md', 'b.md', 'assets/cat.png', 'AI chats/old.md'])
			await utimes(path.join(root, f), old, old);
		const plan = {
			moves: [
				{ from: 'assets/cat.png', to: '.fr5a/assets/cat.png' },
				{ from: 'AI chats/old.md', to: '.fr5a/chats/old.md' }
			],
			rewrites: [
				{ id: 'Work/plan.md', text: '# Plan\n\n![](../.fr5a/assets/cat.png)\n' },
				{ id: 'b.md', text: '# B2\n' }
			],
			skipped: []
		};
		const untouched = async () => {
			expect(await readFile(path.join(root, 'Work/plan.md'), 'utf8')).toBe(
				'# Plan\n\n![](../assets/cat.png)\n'
			);
			expect(await readFile(path.join(root, 'b.md'), 'utf8')).toBe('# B\n');
			for (const f of ['Work/plan.md', 'b.md', 'assets/cat.png', 'AI chats/old.md'])
				expect((await stat(path.join(root, f))).mtimeMs).toBe(old.getTime());
			expect(await exists(path.join(root, '.fr5a/assets/cat.png'))).toBe(false);
			expect(await exists(path.join(root, '.fr5a/chats/old.md'))).toBe(false);
		};

		// The second note can't be written: the first is restored, nothing moves.
		const write = fsp.writeFile;
		const w = vi
			.spyOn(fsp, 'writeFile')
			.mockImplementation(((file, ...rest) =>
				String(file).endsWith('b.md') && rest[0] === '# B2\n'
					? Promise.reject(new Error('EIO'))
					: write(file, ...rest)) as typeof fsp.writeFile);
		await expect(svc.migrateStorage(plan)).rejects.toThrow(/update b\.md.*nothing was changed/);
		w.mockRestore();
		await untouched();

		// The second rename fails: the first is undone and both notes go back.
		const rename = fsp.rename;
		const r = vi
			.spyOn(fsp, 'rename')
			.mockImplementation((from, to) =>
				String(to).endsWith('old.md') && String(from).includes('AI chats')
					? Promise.reject(new Error('EXDEV'))
					: rename(from, to)
			);
		await expect(svc.migrateStorage(plan)).rejects.toThrow(/move AI chats\/old\.md.*EXDEV/);
		r.mockRestore();
		await untouched();
	});
});

describe('FileService files as bytes', () => {
	const HEALTH = { schema: 1, default: 'ai', folders: { Health: 'private' } } as const;
	let root: string;
	let outside: string;
	let svc: FileService;
	let notes: Map<string, NoteMeta>;
	const paths = async (mode: 'ai' | 'private' | 'device') =>
		(await svc.listFilesOf(mode, HEALTH)).map((f) => f.path).sort();

	beforeEach(async () => {
		root = await mkdtemp(path.join(tmpdir(), 'fr5a-fs-'));
		outside = await mkdtemp(path.join(tmpdir(), 'fr5a-out-'));
		const mem = memIndex();
		notes = mem.notes;
		svc = new FileService(root, mem.index, () => {});
	});
	afterEach(async () => {
		await rm(root, { recursive: true, force: true });
		await rm(outside, { recursive: true, force: true });
	});

	it('lists by mode, without git, links, nested repos and half-written files', async () => {
		for (const f of [
			'a.md',
			'Health/a.md',
			'Health/x.png',
			'Health/.DS_Store',
			'Health/node_modules/x.md',
			'Health/repo/.git/HEAD',
			'Health/repo/n.md',
			'.git/HEAD',
			'.fr5a/maps/M.canvas',
			'.fr5a/sessions/device/s.md',
			'.fr5a/sessions/device/.incoming-1',
			'.fr5a_trash/Health/old.md'
		]) {
			await mkdir(path.dirname(path.join(root, f)), { recursive: true });
			await writeFile(path.join(root, f), 'x');
		}
		await symlink(outside, path.join(root, 'Health/link'));
		expect(await paths('private')).toEqual([
			'.fr5a/maps/M.canvas',
			'.fr5a_trash/Health/old.md',
			'Health/a.md',
			'Health/x.png'
		]);
		expect(await paths('device')).toEqual(['.fr5a/sessions/device/s.md']);
		expect(await paths('ai')).toEqual(['a.md']);
	});

	it('rejects when a folder can’t be read', async () => {
		await mkdir(path.join(root, 'Health/deep'), { recursive: true });
		await chmod(path.join(root, 'Health/deep'), 0);
		await expect(svc.listFilesOf('private', HEALTH)).rejects.toThrow(/EACCES/);
		await chmod(path.join(root, 'Health/deep'), 0o700);
	});

	it('writes whole files with their time, indexes notes, and reads them back', async () => {
		const image = new Uint8Array(5_000_000).map((_, i) => (i * 31) & 255);
		await svc.writeBytes('Health/new/x.png', image, 1_600_000_000_000);
		expect(Buffer.from((await svc.readBytes('Health/new/x.png'))!).equals(image)).toBe(true);
		expect((await stat(path.join(root, 'Health/new/x.png'))).mtimeMs).toBe(1_600_000_000_000);
		await svc.writeBytes('Health/n.md', new TextEncoder().encode('# From afar\r\n'), 5000);
		expect(notes.get('Health/n.md')).toMatchObject({ title: 'From afar', mtime: 5000 });
		expect(await readdir(path.join(root, '.fr5a/sessions/device'))).toEqual([]);
		expect(await svc.readBytes('nope.md')).toBeNull();
	});

	it('removes a file and the folders that leaves empty', async () => {
		await svc.writeBytes('Health/a/b/n.md', new Uint8Array(1), 1);
		await svc.writeBytes('Health/keep.md', new Uint8Array(1), 1);
		await svc.removeFile('Health/a/b/n.md');
		expect(await readdir(path.join(root, 'Health'))).toEqual(['keep.md']);
		expect(notes.has('Health/a/b/n.md')).toBe(false);
		await svc.removeFile('Health/a/b/n.md'); // gone already
	});

	it('finds a name spelled the Mac way', async () => {
		await writeFile(path.join(root, 'é.md'.normalize('NFD')), 'x');
		const [file] = await svc.listFilesOf('ai', null);
		expect(file.path).toBe('é.md'.normalize('NFC'));
		await svc.writeBytes(file.path, new TextEncoder().encode('y'), 1);
		expect(Buffer.from((await svc.readBytes(file.path))!).toString()).toBe('y');
		expect((await readdir(root)).filter((n) => n.endsWith('.md'))).toHaveLength(1);
	});

	it('refuses anything outside the notes', async () => {
		await writeFile(path.join(outside, 'secret.md'), 'secret');
		await symlink(outside, path.join(root, 'out'));
		await symlink(path.join(outside, 'secret.md'), path.join(root, 'link.md'));
		await mkdir(path.join(root, 'repo/.git'), { recursive: true });
		for (const p of [
			'../x',
			'a/../../x',
			'/etc/passwd',
			'C:/x',
			'.git/config',
			'a/.GIT/config',
			'a\\b.md',
			'a\0.md',
			'',
			'out/secret.md',
			'link.md',
			'repo/n.md'
		]) {
			await expect(svc.readBytes(p), p).rejects.toThrow(/Not a file/);
			await expect(svc.writeBytes(p, new Uint8Array(1), 1), p).rejects.toThrow(/Not a file/);
			await expect(svc.removeFile(p), p).rejects.toThrow(/Not a file/);
		}
		expect(await readFile(path.join(outside, 'secret.md'), 'utf8')).toBe('secret');
	});
});
