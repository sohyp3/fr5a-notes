import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as pgp from 'openpgp';
import { describe, expect, it } from 'vitest';
import { updateKey, updateUrl } from '../../build-info';
import { openSigned } from './signed';
import { parseRelease, updateFor } from './updates';

const sha256 = 'ab'.repeat(32);
const apk = { name: 'fr5a-0.7.1.apk', size: 30_000_000, sha256 };
const base = { schema: 1, app: 'com.fr5a.notes', version: '0.7.1', files: { apk } };
const parse = (over: object) =>
	parseRelease(JSON.stringify({ ...base, ...over }), 'com.fr5a.notes');

describe('parseRelease', () => {
	it('reads a list, and skips what a later version may add to it', () => {
		expect(parse({ notes: ' New. ', more: 1, files: { apk, msi: { any: 'thing' } } })).toEqual({
			version: '0.7.1',
			notes: 'New.',
			files: { apk }
		});
		expect(parse({}).notes).toBe('');
	});

	it('refuses anything else', () => {
		const bad = [
			{ schema: 2 },
			{ app: 'ai.other.app' },
			{ version: '0.7' },
			{ version: '0.7.1-beta' },
			{ files: undefined },
			{ files: null },
			{ files: { apk: null } },
			{ files: { apk: { ...apk, name: '../fr5a.apk' } } },
			{ files: { apk: { ...apk, name: 'https://evil.example/fr5a.apk' } } },
			{ files: { apk: { ...apk, name: '.hidden' } } },
			{ files: { apk: { ...apk, size: 0 } } },
			{ files: { apk: { ...apk, size: '3' } } },
			{ files: { apk: { ...apk, sha256: sha256.toUpperCase() } } }
		];
		for (const over of bad) expect(() => parse(over), JSON.stringify(over)).toThrow();
		for (const text of ['', 'null', '[]', '<!doctype html>'])
			expect(() => parseRelease(text, 'com.fr5a.notes'), text).toThrow(/aren’t available now/);
	});
});

describe('updateFor', () => {
	it('offers only a newer version, and only with a file for this install', () => {
		const release = parse({});
		expect(updateFor(release, 'apk', '0.7.0')).toEqual(apk);
		expect(updateFor(release, 'apk', '0.6.12')).toEqual(apk);
		expect(updateFor(release, 'apk', '0.7.1')).toBeNull();
		expect(updateFor(release, 'apk', '0.10.0')).toBeNull();
		expect(updateFor(release, 'deb', '0.7.0')).toBeNull();
	});
});

describe('openSigned', () => {
	it('gives exactly the signed text, whatever the clock says', async () => {
		const made = await pgp.generateKey({ userIDs: [{ name: 'test' }], format: 'object' });
		const key = made.publicKey.armor();
		// A line that starts with a dash is escaped in the file.
		const text = '{\n\t"é": 1,\n- "b": 2\n}';
		const sign = async (date?: Date) =>
			pgp.sign({
				message: await pgp.createCleartextMessage({ text }),
				signingKeys: made.privateKey,
				date
			});
		const signed = await sign();
		expect(await openSigned(pgp, signed, key)).toBe(text);
		// As a web server or an editor on Windows may send it.
		expect(await openSigned(pgp, signed.replace(/\r?\n/g, '\r\n'), key)).toBe(text);
		// Seen from a device whose clock is a day behind.
		expect(await openSigned(pgp, await sign(new Date(Date.now() + 864e5)), key)).toBe(text);
		expect(await openSigned(pgp, signed.replace('1', '2'), key)).toBeNull();
		expect(await openSigned(pgp, text, key)).toBeNull();
		expect(await openSigned(pgp, signed, '')).toBeNull();
	});
});

describe('build variables', () => {
	it('an updates folder needs the key its list is signed with', () => {
		expect(updateUrl('', '')).toBe('');
		expect(updateUrl('https://example.com/updates/', 'key')).toBe('https://example.com/updates');
		expect(updateUrl('http://localhost:8730', 'key')).toBe('http://localhost:8730');
		expect(() => updateUrl('https://example.com/updates', '')).toThrow(/FR5A_UPDATE_PUBKEY/);
		for (const bad of ['http://example.com', 'example.com', 'https://example.com/?a=1'])
			expect(() => updateUrl(bad, 'key'), bad).toThrow(/FR5A_UPDATE_URL/);
	});

	it('reads the public key from a file, and never takes a private one', async () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'fr5a-key-'));
		try {
			const { privateKey, publicKey } = await pgp.generateKey({ userIDs: [{ name: 'test' }] });
			const file = (name: string, text: string) => {
				writeFileSync(path.join(dir, name), text);
				return path.join(dir, name);
			};
			expect(updateKey('')).toBe('');
			expect(updateKey(file('pub.asc', publicKey))).toBe(publicKey.trim());
			expect(() => updateKey(file('priv.asc', privateKey))).toThrow(/public key/);
			expect(() => updateKey(file('both.asc', publicKey + privateKey))).toThrow(/public key/);
			expect(() => updateKey(path.join(dir, 'nothing.asc'))).toThrow();
		} finally {
			rmSync(dir, { recursive: true });
		}
	});
});
