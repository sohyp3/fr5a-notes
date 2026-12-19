/** The release script's own rules (release.ts), kept apart so they can be tested. */
import * as pgp from 'openpgp';
import { compareVersions } from '../src/shared/extPackage';
import { isSigned } from '../src/shared/signed';
import type { ReleaseKind } from '../src/shared/updates';

const ENDS: Record<ReleaseKind, string> = {
	appimage: '.AppImage',
	pacman: '.pacman',
	deb: '.deb',
	apk: '.apk'
};

/** This version's file of each kind among `names`; throws when one is missing. */
export function releaseNames(names: string[], version: string): Record<ReleaseKind, string> {
	const found = Object.entries(ENDS).map(([kind, end]) => {
		const name = names.find((n) => n.endsWith(end) && versionOf(n) === version);
		if (!name) throw new Error(`The build made no ${end} for ${version}.`);
		return [kind, name];
	});
	return Object.fromEntries(found) as Record<ReleaseKind, string>;
}

const versionOf = (name: string): string | null =>
	/[-_](\d+\.\d+\.\d+)(?:[-_]\w+)?\.(?:AppImage|pacman|deb|apk)$/.exec(name)?.[1] ?? null;

/** Files of all but the newest `keep` versions. Anything that isn't a release's stays. */
export function oldFiles(names: string[], keep = 3): string[] {
	const versions = new Set(names.map(versionOf).filter((v) => v !== null));
	const newest = [...versions].sort((a, b) => compareVersions(b, a)).slice(0, keep);
	return names.filter((n) => {
		const version = versionOf(n);
		return version !== null && !newest.includes(version);
	});
}

/** Sign `text` with the armored private key; fails when apps with `publicKey` would refuse it. */
export async function signFor(text: string, privateKey: string, publicKey: string) {
	const signature = (await pgp.sign({
		message: await pgp.createMessage({ binary: new TextEncoder().encode(text) }),
		signingKeys: await pgp.readPrivateKey({ armoredKey: privateKey }),
		detached: true
	})) as string;
	if (!(await isSigned(pgp, text, signature, publicKey)))
		throw new Error('FR5A_SIGNING_KEY and FR5A_UPDATE_PUBKEY are not the same key pair.');
	return signature;
}
