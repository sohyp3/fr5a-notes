import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { extensionsUrl } from '../../../../../build-info';
import type { InstalledExt } from '../../../../shared/extApi';
import { downloadOfficial, loadOfficial, officialState, parseOfficialList } from './official';

const BASE = 'https://ext.example/x';
const pkg = JSON.stringify({
	format: 'fr5a-extension',
	manifest: { id: 'hello', name: 'Hello', version: '1.2.0', api: 1, main: 'main.js' },
	files: { 'main.js': '__fr5a.define({}) // é' }
});
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const entry = {
	id: 'hello',
	name: 'Hello',
	version: '1.2.0',
	api: 1,
	description: 'Hi',
	url: 'hello-1.2.0.fr5ax',
	sha256: sha(pkg)
};
const list = (...extensions: unknown[]) => JSON.stringify({ schema: 1, extensions });
const serve =
	(body: string, status = 200) =>
	async () => ({ status, headers: {}, body });

describe('parseOfficialList', () => {
	it('makes addresses absolute', () => {
		expect(parseOfficialList(list(entry), BASE)).toEqual([
			{ ...entry, url: `${BASE}/hello-1.2.0.fr5ax` }
		]);
	});

	it('drops entries that point elsewhere, repeat an id or are incomplete', () => {
		const bad = [
			{ ...entry, id: 'a1', url: 'https://evil.example/a.fr5ax' },
			{ ...entry, id: 'a2', url: '../a.fr5ax' },
			{ ...entry, id: 'a3', sha256: 'nope' },
			{ ...entry, id: '../a' },
			{ ...entry, id: 'a4', version: '1' },
			null,
			entry
		];
		expect(parseOfficialList(list(entry, ...bad), BASE).map((e) => e.id)).toEqual(['hello']);
	});

	it('refuses another format', () => {
		expect(() => parseOfficialList('{"schema":2,"extensions":[]}', BASE)).toThrow();
		expect(() => parseOfficialList('null', BASE)).toThrow();
	});
});

describe('loading and downloading', () => {
	const [ext] = parseOfficialList(list(entry), BASE);

	it('says what went wrong in words', async () => {
		const offline = async () => {
			throw new TypeError('Failed to fetch');
		};
		await expect(loadOfficial(offline, BASE)).rejects.toThrow('Check your connection');
		await expect(loadOfficial(serve('', 404), BASE)).rejects.toThrow('aren’t available now');
		await expect(loadOfficial(serve('<html>'), BASE)).rejects.toThrow('aren’t available now');
	});

	it('gives the package when it matches the list', async () => {
		expect((await downloadOfficial(serve(pkg), ext)).manifest.id).toBe('hello');
	});

	it('refuses changed content, and another extension under this name', async () => {
		await expect(downloadOfficial(serve(pkg + ' '), ext)).rejects.toThrow('damaged');
		await expect(downloadOfficial(serve(pkg), { ...ext, id: 'other' })).rejects.toThrow('damaged');
		await expect(downloadOfficial(serve(pkg), { ...ext, version: '1.3.0' })).rejects.toThrow(
			'damaged'
		);
	});
});

describe('officialState', () => {
	const has = (version: string) => [{ manifest: { id: 'hello', version } } as InstalledExt];

	it('compares with what is installed', () => {
		expect(officialState(entry, [])).toBe('install');
		expect(officialState(entry, has('1.1.9'))).toBe('update');
		expect(officialState(entry, has('1.2.0'))).toBe('installed');
		// The user's own newer build is never offered a downgrade.
		expect(officialState(entry, has('1.10.0'))).toBe('installed');
	});

	it('one built for another host API needs a newer app', () => {
		expect(officialState({ ...entry, api: 2 }, [])).toBe('needsApp');
		expect(officialState({ ...entry, api: 2 }, has('1.2.0'))).toBe('installed');
	});
});

describe('extensionsUrl (build variable)', () => {
	it('takes https and local addresses, without the trailing slash', () => {
		expect(extensionsUrl('')).toBe('');
		expect(extensionsUrl('https://a.example/ext/')).toBe('https://a.example/ext');
		expect(extensionsUrl('http://localhost:8080/ext')).toBe('http://localhost:8080/ext');
	});

	it('fails the build on anything else', () => {
		for (const bad of ['http://a.example', 'a.example', 'https://a.example/?x=1', 'file:///x'])
			expect(() => extensionsUrl(bad)).toThrow('FR5A_EXTENSIONS_URL');
	});
});
