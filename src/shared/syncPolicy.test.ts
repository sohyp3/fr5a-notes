import { describe, expect, it } from 'vitest';
import {
	modeOf,
	parsePolicy,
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
		expect(parsePolicy(JSON.parse(JSON.stringify(p)))).toEqual(p);
	});

	it('refuses anything else', () => {
		const bad: unknown[] = [null, 1, 'x', [], {}, { ...policy('ai'), schema: 2 }];
		bad.push({ schema: 1, default: 'device', folders: {} }, { schema: 1, default: 'ai' });
		bad.push({ schema: 1, default: 'ai', folders: [] });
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

	it('follows a renamed folder', () => {
		const p = policy('ai', { A: 'private', 'A/B': 'ai', AB: 'device' });
		expect(renameFolder(p, 'A', 'Z').folders).toEqual({ Z: 'private', 'Z/B': 'ai', AB: 'device' });
		// Moved out of a private folder, it stays private; moved into one, it stays readable.
		expect(renameFolder(p, 'A/C', 'C').folders).toEqual({ ...p.folders, C: 'private' });
		expect(renameFolder(p, 'D', 'A/D').folders).toEqual({ ...p.folders, 'A/D': 'ai' });
		expect(renameFolder(policy('ai'), 'A', 'B').folders).toEqual({});
	});
});
