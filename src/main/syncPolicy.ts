import fs from 'node:fs/promises';
import path from 'node:path';
import { DAMAGED_POLICY, parsePolicy, POLICY_FILE, type SyncPolicy } from '../shared/syncPolicy';
import { git } from './gitChanges';

/** The policy of this copy of the notes sits in its git dir, so it is never synced by git. */
async function policyFile(root: string): Promise<string | null> {
	const r = await git(root, ['rev-parse', '--git-path', POLICY_FILE]);
	return r.code === 0 ? path.resolve(root, r.stdout.trim()) : null;
}

/** Null without one (git sends everything). A damaged one throws: never guess what may be sent. */
export async function readPolicy(root: string): Promise<SyncPolicy | null> {
	const file = await policyFile(root);
	if (!file) return null;
	let text: string;
	try {
		text = await fs.readFile(file, 'utf8');
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
		throw err;
	}
	let policy: SyncPolicy | null = null;
	try {
		policy = parsePolicy(JSON.parse(text));
	} catch {
		// Reported below.
	}
	if (!policy) throw new Error(DAMAGED_POLICY);
	return policy;
}

export async function writePolicy(root: string, value: unknown): Promise<void> {
	const policy = value === null ? null : parsePolicy(value);
	if (value !== null && !policy) throw new Error('Not a valid sync policy.');
	const file = await policyFile(root);
	if (!file) throw new Error('Connect this folder first.');
	if (!policy) return fs.rm(file, { force: true });
	await fs.writeFile(`${file}.tmp`, JSON.stringify(policy), 'utf8');
	await fs.rename(`${file}.tmp`, file);
}
