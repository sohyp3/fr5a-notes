import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSpaces, type SpacesSchema } from './spaces';

const KEYS = ['lastOpenFile', 'settings', 'theme', 'ext'];

let dir: string;
let first: string;
beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'fr5a-spaces-'));
	first = path.join(dir, 'first');
	mkdirSync(first);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function setup(data: SpacesSchema & Record<string, unknown> = {}) {
	const store = { store: data as SpacesSchema & Record<string, unknown> };
	return { store, spaces: createSpaces(store, KEYS) };
}

describe('spaces', () => {
	it('keeps folder, state and secrets apart; the theme is shared', () => {
		const { spaces, store } = setup({
			workspace: first,
			lastOpenFile: 'a.md',
			theme: 'dark',
			secrets: { key: 'x' }
		});
		spaces.open('a');
		expect(spaces.current()).toBe('a');
		expect(spaces.workspace()).toBeUndefined();
		expect(spaces.getState('lastOpenFile')).toBeNull();
		expect(spaces.getState('theme')).toBe('dark');
		expect(spaces.secretName('key')).toBe('@a:key');
		expect(spaces.secretName('key', true)).toBe('key');

		spaces.setWorkspace(path.join(dir, 'a'));
		spaces.setState('lastOpenFile', 'mine.md');
		spaces.setState('theme', 'light');
		expect(spaces.getState('lastOpenFile')).toBe('mine.md');

		spaces.open(null);
		expect(spaces.workspace()).toBe(first);
		expect(spaces.getState('lastOpenFile')).toBe('a.md');
		expect(spaces.getState('theme')).toBe('light');
		expect(spaces.secretName('key')).toBe('key');
		expect(store.store.space).toBeUndefined();

		spaces.open('a');
		expect(spaces.workspace()).toBe(path.join(dir, 'a'));
		expect(spaces.getState('lastOpenFile')).toBe('mine.md');
		spaces.setState('lastOpenFile', null);
		expect(spaces.getState('lastOpenFile')).toBeNull();
	});

	it('adopts the default space once, and leaves the device its own', () => {
		const { spaces, store } = setup({
			workspace: first,
			lastOpenFile: 'a.md',
			settings: { vim: true },
			theme: 'dark',
			secrets: { 'sync:token': 's', 'app:login': 'd', '@b:key': 'b' }
		});
		spaces.markDevice('app:login', true);
		spaces.open('a', true);
		expect(spaces.workspace()).toBe(first);
		expect(spaces.getState('settings')).toEqual({ vim: true });
		expect(store.store.secrets).toEqual({ '@a:sync:token': 's', 'app:login': 'd', '@b:key': 'b' });

		spaces.open(null);
		expect(spaces.workspace()).toBeUndefined();
		expect(spaces.getState('settings')).toBeNull();
		expect(spaces.getState('theme')).toBe('dark');

		// The space exists: adopting again changes nothing.
		spaces.setWorkspace(path.join(dir, 'new'));
		spaces.open('a', true);
		expect(spaces.workspace()).toBe(first);
		spaces.open(null);
		expect(spaces.workspace()).toBe(path.join(dir, 'new'));
	});

	it('removes a space’s entries only, and never the open one', () => {
		const { spaces, store } = setup({ workspace: first });
		spaces.open('a');
		spaces.setWorkspace(path.join(dir, 'a'));
		store.store = { ...store.store, secrets: { '@a:key': '1', '@ab:key': '2', key: '3' } };
		mkdirSync(path.join(dir, 'a'));
		expect(() => spaces.remove('a')).toThrow('open space');
		spaces.open(null);
		spaces.remove('a');
		expect(store.store.spaces).toEqual({});
		expect(store.store.secrets).toEqual({ '@ab:key': '2', key: '3' });
		// The folder is the user's: free to be picked again, and still there.
		expect(spaces.taken(path.join(dir, 'a'))).toBe(false);
		expect(() => mkdirSync(path.join(dir, 'a'))).toThrow('EEXIST');
	});

	it('refuses a folder another space uses, also from above, below or by a link', () => {
		const { spaces } = setup({ workspace: first });
		expect(spaces.taken(first)).toBe(false);
		spaces.open('a');
		expect(spaces.taken(first)).toBe(true);
		expect(spaces.taken(`${first}${path.sep}`)).toBe(true);
		expect(spaces.taken(path.join(first, 'work'))).toBe(true);
		expect(spaces.taken(dir)).toBe(true);
		expect(spaces.taken(`${first}-2`)).toBe(false);
		expect(spaces.taken(path.join(dir, '..first'))).toBe(false);
		symlinkSync(first, path.join(dir, 'link'));
		expect(spaces.taken(path.join(dir, 'link'))).toBe(true);

		const second = path.join(dir, 'second');
		spaces.setWorkspace(second);
		expect(spaces.taken(second)).toBe(false);
		spaces.open(null);
		expect(spaces.taken(second)).toBe(true);
	});

	it('a folder that is gone still belongs to its space', () => {
		const { spaces } = setup({ workspace: path.join(dir, 'gone') });
		expect(spaces.workspace()).toBe(path.join(dir, 'gone'));
		spaces.open('a');
		expect(spaces.taken(path.join(dir, 'gone'))).toBe(true);
	});

	it('takes only plain ids and secret names', () => {
		const { spaces, store } = setup({ space: '../x' });
		expect(spaces.current()).toBeNull();
		for (const id of ['', 'A', 'a/b', '..', 'a'.repeat(65), 5 as unknown as string]) {
			expect(() => spaces.open(id)).toThrow('Invalid space id');
			expect(() => spaces.remove(id)).toThrow('Invalid space id');
		}
		expect(() => spaces.secretName('@a:key')).toThrow('Invalid secret name');
		// Names every object has aren't spaces.
		spaces.open('constructor', true);
		expect(Object.keys(store.store.spaces ?? {})).toEqual(['constructor']);
		expect(spaces.workspace()).toBeUndefined();
	});
});
