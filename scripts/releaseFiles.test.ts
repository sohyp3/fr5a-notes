import * as pgp from 'openpgp';
import { describe, expect, it } from 'vitest';
import { oldFiles, releaseNames, signFor } from './releaseFiles';

const built = (v: string) => [
	`fr5a-${v}.AppImage`,
	`fr5a-notes-${v}.pacman`,
	`fr5a-notes_${v}_amd64.deb`,
	`fr5a-${v}.apk`
];

describe('releaseNames', () => {
	it('takes this version’s files, whatever else is in the folder', () => {
		const [appimage, pacman, deb, apk] = built('0.7.1');
		const names = [...built('0.7.10'), ...built('0.7.1'), 'builder-debug.yml'];
		expect(releaseNames(names, '0.7.1')).toEqual({ appimage, pacman, deb, apk });
	});

	it('fails when one is missing', () => {
		expect(() => releaseNames(built('0.7.0'), '0.7.1')).toThrow(/no \.AppImage for 0\.7\.1/);
	});
});

describe('oldFiles', () => {
	it('keeps the newest three versions and everything that is not a release', () => {
		const others = ['manifest.json', 'manifest.json.asc', 'README.md'];
		const all = ['0.9.0', '0.10.0', '0.8.0', '0.7.1', '0.7.0'].flatMap(built);
		expect(oldFiles([...others, ...all])).toEqual([...built('0.7.1'), ...built('0.7.0')]);
		expect(oldFiles([...others, ...built('0.9.0')])).toEqual([]);
	});
});

describe('signFor', () => {
	it('refuses a key the apps don’t know', async () => {
		const make = (name: string) => pgp.generateKey({ userIDs: [{ name }] });
		const [a, b] = await Promise.all([make('a'), make('b')]);
		expect(await signFor('x', a.privateKey, a.publicKey)).toContain('BEGIN PGP SIGNATURE');
		await expect(signFor('x', a.privateKey, b.publicKey)).rejects.toThrow(/same key pair/);
	});
});
