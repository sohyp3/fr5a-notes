/**
 * Make the key pair releases are signed with, once: `bun run release:key <folder>`.
 * Keep the private one off the server and back it up. Without it, installed apps refuse every
 * later update.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as pgp from 'openpgp';

const folder = process.argv[2];
if (!folder) {
	console.error('Usage: bun run release:key <folder outside the repo>');
	process.exit(1);
}
const { privateKey, publicKey } = await pgp.generateKey({
	type: 'ecc',
	curve: 'ed25519Legacy',
	userIDs: [{ name: 'fr5a updates' }]
});
const dir = resolve(folder);
const [secret, open] = ['fr5a-updates.private.asc', 'fr5a-updates.pub.asc'].map((n) =>
	join(dir, n)
);
mkdirSync(dir, { recursive: true, mode: 0o700 });
// `wx`: never replaces a key that is there.
writeFileSync(secret, privateKey, { mode: 0o600, flag: 'wx' });
writeFileSync(open, publicKey, { flag: 'wx' });
console.log(`Made the key pair. Back up ${secret} now.

FR5A_SIGNING_KEY=${secret}
FR5A_UPDATE_PUBKEY=${open}`);
