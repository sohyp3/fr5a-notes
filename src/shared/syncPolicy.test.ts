import { describe, expect, it } from 'vitest';
import {
	modeOf,
	parsePolicy,
	PRIVATE_DIR,
	PRIVATE_IGNORE,
	renameFolder,
	setFolderMode,
	type SyncMode,
	type SyncPolicy
} from './syncPolicy';

const policy = (
	fallback: SyncPolicy['default'],
	folders: Record<string, SyncMode> = {}
): SyncPolicy => ({ schema: 1, default: fallback, folders });

describe('modeOf', () => {
	it('is ai for everything without a policy', () => {
		for (const p of ['a.md', '.fr5a/maps/x.canvas', '.fr5a/sessions/device/x.md'])
			expect(modeOf(null, p)).toBe('ai');
	});

	it('follows the longest folder, else the default', () => {
		const p = policy('ai', { Health: 'private', 'Health/Public': 'ai', 'Health/Local': 'device' });
		expect(modeOf(p, 'x.md')).toBe('ai');
		expect(modeOf(p, 'Health')).toBe('private');
		expect(modeOf(p, 'Health/a/b.md')).toBe('private');
		expect(modeOf(p, 'Health/Public/a.md')).toBe('ai');
		expect(modeOf(p, 'Health/Local/a.md')).toBe('device');
		expect(modeOf(p, 'Healthy/x.md')).toBe('ai');
		expect(modeOf(p, 'health/x.md')).toBe('ai');
		const q = policy('private', { Work: 'ai', 'Work/Pay.md': 'private' });
		expect(modeOf(q, 'x.md')).toBe('private');
		expect(modeOf(q, 'Work/x.md')).toBe('ai');
		expect(modeOf(q, 'Work/Pay.md')).toBe('private');
	});

	it('has fixed modes inside the app folder', () => {
		for (const p of [policy('ai'), policy('private')]) {
			expect(modeOf(p, '.fr5a/sessions/device/x.md')).toBe('device');
			expect(modeOf(p, '.fr5a/maps/x.canvas')).toBe('private');
			expect(modeOf(p, '.fr5a/assets/private/a.png')).toBe('private');
			expect(modeOf(p, '.fr5a/assets/a.png')).toBe('ai');
			expect(modeOf(p, '.fr5a/agent/agents/main/agent.yaml')).toBe('ai');
			expect(modeOf(p, '.gitignore')).toBe('ai');
		}
		// Another repo's own app folder follows the folder it is in.
		expect(modeOf(policy('ai', { Work: 'ai' }), 'Work/.fr5a/maps/x.canvas')).toBe('ai');
	});

	it('gives a trashed file the mode it had, once', () => {
		const p = policy('ai', { Health: 'private' });
		expect(modeOf(p, '.fr5a_trash/Health/a.md')).toBe('private');
		expect(modeOf(p, '.fr5a_trash/a.md')).toBe('ai');
		expect(modeOf(p, '.fr5a_trash/.fr5a/maps/x.canvas')).toBe('private');
		expect(modeOf(policy('private'), '.fr5a_trash/a.md')).toBe('private');
	});

	it('never gives the private folder to git, whatever the policy', () => {
		const all: SyncPolicy = { ...policy('ai'), all: true };
		for (const p of [null, policy('ai'), policy('private'), all]) {
			for (const path of [PRIVATE_DIR, '.fr5a/private/chats/x.json', '/.fr5a\\private/x'])
				for (const at of [path, `.fr5a_trash/${path}`]) expect(modeOf(p, at), at).toBe('private');
			expect(modeOf(p, PRIVATE_IGNORE.path)).toBe('device');
			expect(modeOf(p, '.fr5a/privateer/x')).toBe(p?.all ? 'private' : 'ai');
			expect(modeOf(p, 'Work/.fr5a/private/x')).toBe(
				p?.all || p?.default === 'private' ? 'private' : 'ai'
			);
		}
	});

	it('with `all`, leaves git only the settings of the agent', () => {
		const table: [string, SyncMode][] = [
			['.fr5a/sessions/device/x.md', 'device'],
			['.fr5a/agent/agents/main/agent.yaml', 'ai'],
			['.fr5a/agent/memory/x.md', 'private'],
			['.fr5a/agent/memory', 'private'],
			['.fr5a/agent/memory.yaml', 'ai'],
			['.fr5a/agents/x', 'private'],
			['.fr5a/sessions/.gitignore', 'ai'],
			['.gitignore', 'ai'],
			['.gitattributes', 'ai'],
			['Work/.gitignore', 'private'],
			['.fr5a/sessions/x.md', 'private'],
			['.fr5a/maps/x.canvas', 'private'],
			['.fr5a/assets/a.png', 'private'],
			['.fr5a/skills/a.md', 'private'],
			['x.md', 'private'],
			['Work', 'private'],
			['Work/x.md', 'private'],
			['Local/x.md', 'device'],
			['Local/Open/x.md', 'private'],
			['Work/Mine/x.md', 'device']
		];
		for (const fallback of ['ai', 'private'] as const) {
			const folders: SyncPolicy['folders'] = { Work: 'ai', 'Work/Mine': 'device' };
			Object.assign(folders, { Local: 'device', 'Local/Open': 'ai' });
			const p: SyncPolicy = { ...policy(fallback, folders), all: true };
			for (const [path, mode] of table)
				for (const at of [path, `.fr5a_trash/${path}`]) expect(modeOf(p, at), at).toBe(mode);
		}
	});

	it('reads any spelling of a path', () => {
		const p = policy('ai', { ['Café'.normalize('NFC')]: 'private', صحة: 'private' });
		expect(modeOf(p, `${'Café'.normalize('NFD')}/a.md`)).toBe('private');
		expect(modeOf(p, 'صحة/ملاحظة.md')).toBe('private');
		expect(modeOf(p, '/Café\\sub\\a.md/')).toBe('private');
	});
});

describe('parsePolicy', () => {
	it('takes a valid one', () => {
		const p = policy('private', { 'A/b': 'device' });
		for (const q of [p, { ...p, all: true }])
			expect(parsePolicy(JSON.parse(JSON.stringify(q)))).toEqual(q);
	});

	it('refuses anything else', () => {
		const bad: unknown[] = [null, 1, 'x', [], {}, { ...policy('ai'), schema: 2 }];
		bad.push({ schema: 1, default: 'device', folders: {} }, { schema: 1, default: 'ai' });
		bad.push({ schema: 1, default: 'ai', folders: [] });
		for (const all of [false, null, 1, 'true']) bad.push({ ...policy('ai'), all });
		for (const name of ['', '/a', 'a/', '..', 'a/../b', '.fr5a', '.git/x', 'a\nb', 'a\\b'])
			bad.push({ schema: 1, default: 'ai', folders: { [name]: 'private' } });
		bad.push({ schema: 1, default: 'ai', folders: { a: 'secret' } });
		for (const b of bad) expect(parsePolicy(b), JSON.stringify(b)).toBeNull();
	});
});

describe('changing a policy', () => {
	it('keeps only entries that say something, and leaves the input alone', () => {
		const start = policy('ai', { A: 'private', 'A/B': 'ai' });
		const copy = structuredClone(start);
		expect(setFolderMode(start, 'C', 'ai').folders).toEqual(copy.folders);
		expect(setFolderMode(start, 'A', 'ai').folders).toEqual({});
		expect(setFolderMode(start, 'A/B', null).folders).toEqual({ A: 'private' });
		expect(setFolderMode(start, 'A/B', 'private').folders).toEqual({ A: 'private' });
		expect(setFolderMode(start, '/D/', 'device').folders).toEqual({ ...copy.folders, D: 'device' });
		expect(() => setFolderMode(start, '.fr5a', 'private')).toThrow();
		expect(start).toEqual(copy);
	});

	it('keeps `all`, which opens nothing to AI', () => {
		const p: SyncPolicy = { ...policy('private', { A: 'device' }), all: true };
		expect(setFolderMode(p, 'B', 'device')).toEqual({
			...p,
			folders: { A: 'device', B: 'device' }
		});
		expect(setFolderMode(p, 'A', null)).toEqual({ ...p, folders: {} });
		expect(renameFolder(p, 'A', 'Z')).toEqual({ ...p, folders: { Z: 'device' } });
		expect(() => setFolderMode(p, 'B', 'ai')).toThrow('Everything is private here.');
	});

	it('follows a renamed folder', () => {
		const p = policy('ai', { A: 'private', 'A/B': 'ai', AB: 'device' });
		expect(renameFolder(p, 'A', 'Z').folders).toEqual({ Z: 'private', 'Z/B': 'ai', AB: 'device' });
		// Moved out of a private folder, it stays private; moved into one, it stays readable.
		expect(renameFolder(p, 'A/C', 'C').folders).toEqual({ ...p.folders, C: 'private' });
		expect(renameFolder(p, 'D', 'A/D').folders).toEqual({ ...p.folders, 'A/D': 'ai' });
		expect(renameFolder(policy('ai'), 'A', 'B').folders).toEqual({});
	});
});
