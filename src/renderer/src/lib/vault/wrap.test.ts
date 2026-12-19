import { describe, expect, it } from 'vitest';
import type { PlatformApi } from '../platform/types';
import type { GitChange, NoteMeta } from '../../../../shared/types';
import {
	isEncryptedNote,
	splitEncrypted,
	splitHeader,
	joinHeader
} from '../../../../shared/encrypted';
import type { StoragePlan } from '../../../../shared/storageMigration';
import { VaultLockedError, wrapNotes, type NoteCrypt } from './wrap';

// A stand-in cipher: base64 inside real armor lines, plus a counter so every
// encryption differs (like PGP's random session keys).
let nonce = 0;
const BEGIN = '-----BEGIN PGP MESSAGE-----\n';
const END = '\n-----END PGP MESSAGE-----\n';
const enc = (plain: string) => {
	const { head, body } = splitHeader(plain);
	return `${head}${BEGIN}${++nonce}:${Buffer.from(body).toString('base64')}${END}`;
};
const dec = (raw: string) => {
	const p = splitEncrypted(raw)!;
	const b64 = p.armor.slice(BEGIN.length, -END.length).split(':')[1];
	return joinHeader(p.head, Buffer.from(b64, 'base64').toString());
};

function setup(files: Record<string, string>) {
	let unlocked = true;
	let decrypts = 0;
	const writes: string[] = [];
	/** Runs before the host's next writes: a file changed at the last moment. */
	const beforeWrite: (() => void)[] = [];
	const plans: StoragePlan[] = [];
	const meta = (id: string): NoteMeta => ({
		id,
		absPath: id,
		title: id.replace(/\.md$/, ''),
		snippet: '',
		mtime: files[id].length,
		tags: [],
		pinned: false,
		locked: false,
		aiLocal: false,
		encrypted: isEncryptedNote(files[id])
	});
	const committed: Record<string, string> = { ...files };
	const host = {
		readNote: async (id: string) => {
			if (!(id in files)) throw new Error('ENOENT');
			return files[id];
		},
		createNote: async (title: string, folder: string, content: string) => {
			const id = `${folder}/${title}.md`;
			files[id] = content;
			return meta(id);
		},
		moveNote: async (id: string, to: string) => {
			files[to] = files[id];
			delete files[id];
			return to;
		},
		moveFolder: async (path: string, to: string) => {
			for (const id of Object.keys(files))
				if (id.startsWith(`${path}/`)) {
					files[to + id.slice(path.length)] = files[id];
					delete files[id];
				}
			return to;
		},
		writeNote: async (id: string, content: string, expect?: string) => {
			beforeWrite.shift()?.();
			if (expect !== undefined && id in files && files[id] !== expect) return files[id];
			writes.push(id);
			files[id] = content;
		},
		listNotes: async () => Object.keys(files).map(meta),
		listTags: async () => [],
		migrateStorage: async (plan: StoragePlan) => {
			plans.push(plan);
			return { moved: plan.moves.length, rewritten: plan.rewrites.length, skipped: plan.skipped };
		},
		syncConflicts: async () => [],
		syncResolve: async () => ({ ok: true, result: { status: 'ok' } }),
		gitChanges: async (): Promise<GitChange[]> =>
			Object.keys(files)
				.filter((id) => files[id] !== committed[id])
				.map((id) => ({ path: id, status: 'modified', before: committed[id], after: files[id] }))
	} as unknown as PlatformApi;
	const crypt: NoteCrypt = {
		unlocked: () => unlocked,
		encrypt: async (p) => enc(p),
		decrypt: async (r) => {
			if (!unlocked) throw new VaultLockedError();
			decrypts++;
			return dec(r);
		}
	};
	const w = wrapNotes(host, crypt);
	return {
		api: w.methods as Required<typeof w.methods>,
		clear: w.clear,
		files,
		writes,
		beforeWrite,
		plans,
		lock: () => (unlocked = false),
		decrypts: () => decrypts
	};
}

describe('wrapNotes', () => {
	it('re-encrypts storage rewrites, and runs nothing once locked', async () => {
		const t = setup({ 'a.md': '# A\n', 's.md': enc('# S\n![](assets/a.png)\n') });
		const plan: StoragePlan = {
			moves: [{ from: 'assets/a.png', to: '.fr5a/assets/a.png' }],
			rewrites: [
				{ id: 'a.md', text: '# A2\n' },
				{ id: 's.md', text: '# S\n![](.fr5a/assets/a.png)\n' }
			],
			skipped: []
		};
		await t.api.migrateStorage(plan);
		const sent = t.plans[0].rewrites;
		expect(sent[0]).toEqual({ id: 'a.md', text: '# A2\n' });
		expect(isEncryptedNote(sent[1].text)).toBe(true);
		expect(dec(sent[1].text)).toBe('# S\n![](.fr5a/assets/a.png)\n');
		t.lock();
		await expect(t.api.migrateStorage(plan)).rejects.toBeInstanceOf(VaultLockedError);
		expect(t.plans).toHaveLength(1);
	});

	it('leaves plain notes alone', async () => {
		const t = setup({ 'a.md': '# A\n' });
		expect(await t.api.readNote('a.md')).toBe('# A\n');
		await t.api.writeNote('a.md', '# A2\n');
		expect(t.files['a.md']).toBe('# A2\n');
	});

	it('decrypts on read and keeps encrypted notes encrypted on write', async () => {
		const t = setup({ 's.md': enc('<!-- pinned: true -->\n# Secret\nbody #x\n') });
		expect(await t.api.readNote('s.md')).toBe('<!-- pinned: true -->\n# Secret\nbody #x\n');
		await t.api.writeNote('s.md', '<!-- pinned: true -->\n# Secret\nmore\n');
		expect(t.files['s.md']).toMatch(/^<!-- pinned: true -->\n-----BEGIN PGP MESSAGE-----/);
		expect(t.files['s.md']).not.toContain('more');
		expect(dec(t.files['s.md'])).toBe('<!-- pinned: true -->\n# Secret\nmore\n');
	});

	it('skips a write that would not change the text', async () => {
		const t = setup({ 's.md': enc('# Same\n') });
		const before = t.files['s.md'];
		await t.api.writeNote('s.md', '# Same\n');
		expect(t.files['s.md']).toBe(before);
		expect(t.writes).toEqual([]);
	});

	it('hands back text that came in meanwhile instead of writing over it', async () => {
		const t = setup({ 's.md': enc('# S\n'), 'p.md': '# P\n' });
		const theirs = enc('# S\ntheirs\n');
		// Changed before the save, and changed while it encrypts.
		t.files['s.md'] = theirs;
		expect(await t.api.writeNote('s.md', '# S\nmine\n', '# S\n')).toBe('# S\ntheirs\n');
		expect(t.files['s.md']).toBe(theirs);
		t.beforeWrite.push(() => (t.files['s.md'] = enc('# S\nlater\n')));
		expect(await t.api.writeNote('s.md', '# S\nmine\n', '# S\ntheirs\n')).toBe('# S\nlater\n');
		expect(t.writes).toEqual([]);
		// Encrypted again elsewhere, with the same text: nothing to hand back.
		t.beforeWrite.push(() => (t.files['s.md'] = enc('# S\nlater\n')));
		expect(await t.api.writeNote('s.md', '# S\nmine\n', '# S\nlater\n')).toBeUndefined();
		expect(dec(t.files['s.md'])).toBe('# S\nmine\n');
		expect(await t.api.writeNote('p.md', '# P\nmine\n', '# old\n')).toBe('# P\n');
	});

	it('never writes an encrypted note back as plain text', async () => {
		const t = setup({
			'read.md': enc('# R\n'),
			'saved.md': enc('# S\n'),
			'moved.md': enc('# M\n'),
			'in/folder.md': enc('# F\n')
		});
		for (const id of ['read.md', 'moved.md', 'in/folder.md']) await t.api.readNote(id);
		await t.api.writeNote('saved.md', '# S2\n');
		t.files['plain.md'] = '# P\n';
		await t.api.writeNote('plain.md', enc('# P\n'));
		const ids = ['read.md', 'saved.md', 'plain.md'];
		ids.push(await t.api.moveNote('moved.md', 'renamed.md'));
		ids.push((await t.api.createNote('new', 'in', enc('# N\n'))).id);
		ids[ids.length - 1] = `${await t.api.moveFolder('in', 'out')}/new.md`;
		ids.push('out/folder.md');
		for (const id of ids) {
			delete t.files[id]; // deleted elsewhere, while an edit waited here
			await t.api.writeNote(id, '# Edited\n', '# R\n');
			expect(dec(t.files[id])).toBe('# Edited\n');
		}
		await t.api.writeNote('never-encrypted.md', '# Plain\n');
		expect(t.files['never-encrypted.md']).toBe('# Plain\n');
	});

	it('refuses to read while locked but still encrypts writes', async () => {
		const t = setup({ 's.md': enc('# S\n') });
		t.lock();
		await expect(t.api.readNote('s.md')).rejects.toBeInstanceOf(VaultLockedError);
		await t.api.writeNote('s.md', '# S edited\n');
		expect(isEncryptedNote(t.files['s.md'])).toBe(true);
		// A metadata-only edit made on the file text passes straight through.
		const raw = `<!-- locked: true -->\n${t.files['s.md']}`;
		await t.api.writeNote('s.md', raw);
		expect(t.files['s.md']).toBe(raw);
	});

	it('shows real titles, snippets and tags while unlocked, decrypting each version once', async () => {
		const t = setup({ 's.md': enc('# Diary\nToday #life\n'), 'p.md': '# Plain\n' });
		const notes = await t.api.listNotes();
		expect(notes.find((n) => n.id === 's.md')).toMatchObject({
			title: 'Diary',
			snippet: 'Today life',
			tags: ['life']
		});
		await t.api.listNotes();
		expect(t.decrypts()).toBe(1);
		const tags = await t.api.listTags();
		expect(tags.map((x) => x.name)).toEqual(['life']);

		t.files['s.md'] = enc('# Diary, edited and longer\n');
		expect((await t.api.listNotes()).find((n) => n.id === 's.md')?.title).toBe(
			'Diary, edited and longer'
		);
		expect(t.decrypts()).toBe(2);

		t.clear();
		t.lock();
		expect((await t.api.listNotes()).find((n) => n.id === 's.md')?.title).toBe('s');
	});

	it('keeps decrypted frontmatter out of the title and tags', async () => {
		const plain = '---\nconfig:\n  tags: [secret]\n---\n# Private note\n\nbody #seen\n';
		const t = setup({ 'private.md': enc(plain) });
		expect((await t.api.listNotes())[0]).toMatchObject({ title: 'Private note', tags: ['seen'] });
	});

	it('decrypts git diffs only while unlocked', async () => {
		const t = setup({ 's.md': enc('# One\n') });
		t.files['s.md'] = enc('# Two\n');
		const [c] = (await t.api.gitChanges())!;
		expect([c.before, c.after]).toEqual(['# One\n', '# Two\n']);
		t.lock();
		const [l] = (await t.api.gitChanges())!;
		expect(isEncryptedNote(l.after!)).toBe(true);
	});
});
