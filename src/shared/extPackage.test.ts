import { describe, expect, it } from 'vitest';
import { EXT_API, type ExtPackageFile } from './extApi';
import { compareVersions, MAX_EXT_BYTES, MAX_EXT_FILES, parseExtPackage } from './extPackage';

function validPackage(overrides?: {
	format?: unknown;
	manifest?: Record<string, unknown>;
	files?: Record<string, unknown>;
}): string {
	const base = {
		format: 'fr5a-extension',
		manifest: {
			id: 'money',
			name: 'Money',
			version: '1.0.0',
			api: EXT_API,
			main: 'main.js',
			description: 'Personal ledger',
			permissions: ['widget'],
			...overrides?.manifest
		},
		files: overrides?.files ?? {
			'main.js': 'globalThis.__fr5a.define({ views: [] });',
			'grid.v1_chunk-0.js': 'globalThis.__fr5a.define({});'
		}
	};
	if (overrides && 'format' in overrides) base.format = overrides.format as string;
	return JSON.stringify(base);
}

describe('parseExtPackage', () => {
	it('accepts a valid package and normalizes manifest fields', () => {
		const res = parseExtPackage(
			validPackage({
				manifest: { name: '  Money  ', permissions: ['widget', 'widget'], extraField: 'ignored' }
			})
		);
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		const expected: ExtPackageFile = {
			format: 'fr5a-extension',
			manifest: {
				id: 'money',
				name: 'Money',
				version: '1.0.0',
				api: 1,
				main: 'main.js',
				description: 'Personal ledger',
				permissions: ['widget']
			},
			files: {
				'main.js': 'globalThis.__fr5a.define({ views: [] });',
				'grid.v1_chunk-0.js': 'globalThis.__fr5a.define({});'
			}
		};
		expect(res.pkg).toEqual(expected);
	});

	it('accepts minimal manifests without optional fields and boundary id lengths', () => {
		for (const id of ['ab', `a${'b'.repeat(39)}`]) {
			const res = parseExtPackage(
				JSON.stringify({
					format: 'fr5a-extension',
					manifest: { id, name: 'Min', version: '0.0.1', api: EXT_API, main: 'main.js' },
					files: { 'main.js': '' }
				})
			);
			expect(res.ok).toBe(true);
			if (res.ok) {
				expect(res.pkg.manifest).toEqual({
					id,
					name: 'Min',
					version: '0.0.1',
					api: 1,
					main: 'main.js'
				});
			}
		}
	});

	it('refuses invalid JSON or wrong format', () => {
		for (const bad of ['', '{broken', 'null', '[]', '"text"', '42']) {
			const res = parseExtPackage(bad);
			expect(res.ok).toBe(false);
		}
		const wrongFormat = parseExtPackage(validPackage({ format: 'other-format' }));
		expect(wrongFormat.ok).toBe(false);
		if (!wrongFormat.ok) expect(wrongFormat.error).toMatch(/not a fr5a extension/i);

		const noManifest = parseExtPackage(JSON.stringify({ format: 'fr5a-extension', files: {} }));
		expect(noManifest.ok).toBe(false);
	});

	it('refuses invalid ids and empty names', () => {
		for (const id of ['', 'a', `a${'b'.repeat(40)}`, 'Money', '1money', 'my_ext', 'my.ext', 123]) {
			const res = parseExtPackage(validPackage({ manifest: { id } }));
			expect(res.ok).toBe(false);
			if (!res.ok) expect(res.error).toMatch(/id/i);
		}
		for (const name of ['', '   ', null, 42]) {
			const res = parseExtPackage(validPackage({ manifest: { name } }));
			expect(res.ok).toBe(false);
			if (!res.ok) expect(res.error).toMatch(/name/i);
		}
	});

	it('refuses non-semver versions', () => {
		for (const version of ['', '1', '1.0', '1.0.0.0', 'v1.0.0', '1.0.0-beta', '01.0.0', 100]) {
			const res = parseExtPackage(validPackage({ manifest: { version } }));
			expect(res.ok).toBe(false);
			if (!res.ok) expect(res.error).toMatch(/version/i);
		}
	});

	it('refuses mismatched or invalid API versions with newer/older wording', () => {
		const newer = parseExtPackage(validPackage({ manifest: { api: EXT_API + 1 } }));
		expect(newer.ok).toBe(false);
		if (!newer.ok) expect(newer.error).toMatch(/newer fr5a/i);

		const older = parseExtPackage(validPackage({ manifest: { api: EXT_API - 1 } }));
		expect(older.ok).toBe(false);
		if (!older.ok) expect(older.error).toMatch(/older fr5a/i);

		for (const api of ['1', 1.5, null, undefined]) {
			const res = parseExtPackage(validPackage({ manifest: { api } }));
			expect(res.ok).toBe(false);
		}
	});

	it('refuses a missing or invalid main file', () => {
		const missing = parseExtPackage(validPackage({ manifest: { main: 'entry.js' } }));
		expect(missing.ok).toBe(false);
		if (!missing.ok) expect(missing.error).toMatch(/missing/i);

		for (const main of ['', '../main.js', 'sub/main.js', 'toString', 123]) {
			const res = parseExtPackage(validPackage({ manifest: { main } }));
			expect(res.ok).toBe(false);
		}
	});

	it('refuses invalid file names including slashes, double dots and non-js files', () => {
		const badNames = [
			'sub/main.js',
			'sub\\main.js',
			'../evil.js',
			'a..b.js',
			'main..js',
			'Main.js',
			'.hidden.js',
			'_lead.js',
			'-lead.js',
			'style.css',
			'main.mjs'
		];
		for (const name of badNames) {
			const res = parseExtPackage(validPackage({ files: { 'main.js': '', [name]: '' } }));
			expect(res.ok).toBe(false);
			if (!res.ok) expect(res.error).toMatch(/file name/i);
		}
		// Raw JSON with an own "__proto__" key inside files is also refused.
		const protoJson =
			'{"format":"fr5a-extension","manifest":{"id":"money","name":"Money","version":"1.0.0","api":1,"main":"main.js"},"files":{"main.js":"","__proto__":"x"}}';
		expect(parseExtPackage(protoJson).ok).toBe(false);
	});

	it('refuses non-string files and non-object files maps', () => {
		for (const content of [123, null, {}, ['a'], true]) {
			const res = parseExtPackage(validPackage({ files: { 'main.js': content } }));
			expect(res.ok).toBe(false);
			if (!res.ok) expect(res.error).toMatch(/text/i);
		}
		const arrFiles = parseExtPackage(
			JSON.stringify({
				format: 'fr5a-extension',
				manifest: { id: 'money', name: 'Money', version: '1.0.0', api: 1, main: 'main.js' },
				files: ['main.js']
			})
		);
		expect(arrFiles.ok).toBe(false);
	});

	it('enforces the 32-file and 8 MB limits', () => {
		const files32: Record<string, string> = { 'main.js': '' };
		for (let i = 1; i < MAX_EXT_FILES; i++) files32[`f${i}.js`] = '';
		expect(parseExtPackage(validPackage({ files: files32 })).ok).toBe(true);

		const files33 = { ...files32, 'extra.js': '' };
		const tooMany = parseExtPackage(validPackage({ files: files33 }));
		expect(tooMany.ok).toBe(false);
		if (!tooMany.ok) expect(tooMany.error).toMatch(/too many files/i);

		// Exactly 8 MB passes; 1 byte over fails (including multi-byte UTF-8).
		const exact = parseExtPackage(
			validPackage({ files: { 'main.js': 'a'.repeat(MAX_EXT_BYTES) } })
		);
		expect(exact.ok).toBe(true);

		const overByOne = parseExtPackage(
			validPackage({
				files: { 'main.js': 'a'.repeat(MAX_EXT_BYTES - 1), 'b.js': 'é' } // 'é' is 2 UTF-8 bytes
			})
		);
		expect(overByOne.ok).toBe(false);
		if (!overByOne.ok) expect(overByOne.error).toMatch(/too large/i);
	});

	it('refuses unknown permissions and invalid optional fields', () => {
		const unknownPerm = parseExtPackage(validPackage({ manifest: { permissions: ['network'] } }));
		expect(unknownPerm.ok).toBe(false);
		if (!unknownPerm.ok) expect(unknownPerm.error).toMatch(/permission/i);

		const notArray = parseExtPackage(validPackage({ manifest: { permissions: 'widget' } }));
		expect(notArray.ok).toBe(false);

		const nonStringPerm = parseExtPackage(validPackage({ manifest: { permissions: [1] } }));
		expect(nonStringPerm.ok).toBe(false);

		const badDesc = parseExtPackage(validPackage({ manifest: { description: 42 } }));
		expect(badDesc.ok).toBe(false);
	});
});

describe('compareVersions', () => {
	it('orders semver strings numerically by major, minor, and patch', () => {
		expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
		expect(compareVersions('0.0.0', '0.0.0')).toBe(0);
		expect(compareVersions('0.9.9', '1.0.0')).toBe(-1);
		expect(compareVersions('1.0.0', '0.9.9')).toBe(1);
		expect(compareVersions('1.2.0', '1.10.0')).toBe(-1);
		expect(compareVersions('1.10.0', '1.2.0')).toBe(1);
		expect(compareVersions('1.2.3', '1.2.10')).toBe(-1);
		expect(compareVersions('1.2.10', '1.2.3')).toBe(1);

		const sorted = ['1.10.0', '0.2.0', '1.2.10', '1.2.2', '2.0.0', '1.2.0'].sort(compareVersions);
		expect(sorted).toEqual(['0.2.0', '1.2.0', '1.2.2', '1.2.10', '1.10.0', '2.0.0']);
	});
});
