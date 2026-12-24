/**
 * Which files of the notes folder git may send. Every path has a mode:
 *
 * - `ai`: synced through git, so whoever runs the remote can read it;
 * - `private`: never given to git; an extension may sync it its own way;
 * - `device`: never leaves this device.
 *
 * Without a policy everything but `PRIVATE_DIR` is `ai`. Pure and shared by both git engines
 * and the renderer, so they can't disagree.
 */

export type SyncMode = 'ai' | 'private' | 'device';

export interface SyncPolicy {
	schema: 1;
	default: 'ai' | 'private';
	/** Folder (or single file) path → its mode; the longest match counts. */
	folders: Record<string, SyncMode>;
	/** Git keeps only the agent's settings; an `ai` entry counts as `private`. */
	all?: true;
}

/** Images of notes git may not send. */
export const PRIVATE_ASSETS_DIR = '.fr5a/assets/private';

/** Never for git, whatever the policy says, and without one. */
export const PRIVATE_DIR = '.fr5a/private';
/** Whoever first writes in `PRIVATE_DIR` writes this too: it stops a git run by hand. */
export const PRIVATE_IGNORE = { path: `${PRIVATE_DIR}/.gitignore`, text: '*\n' };

/** Where each host keeps the policy of this copy of the notes: in the git dir, never synced. */
export const POLICY_FILE = 'fr5a-policy.json';

export const DAMAGED_POLICY = 'The sync settings of this folder are damaged.';
export const notSent = (path: string) => `"${path}" is private and was not sent.`;

const TRASH = '.fr5a_trash/';
const APP = '.fr5a/';
const MODES = new Set<unknown>(['ai', 'private', 'device']);

const under = (path: string, dir: string) => path === dir || path.startsWith(`${dir}/`);

/** One spelling per path: NFC, `/` between parts, none at the ends. */
function clean(path: string): string {
	return path
		.normalize('NFC')
		.replace(/\\/g, '/')
		.replace(/\/{2,}/g, '/')
		.replace(/^\/|\/$/g, '');
}

function validFolder(name: string): boolean {
	return (
		name !== '' &&
		clean(name) === name &&
		!name.startsWith('.') &&
		!name.split('/').includes('..') &&
		!/\p{Cc}/u.test(name)
	);
}

/** A file of the notes folder, as `listFilesOf` lists it. */
export interface SyncFile {
	path: string;
	mtime: number;
	size: number;
}

/** Files half written (`writeFileBytes`), renamed into place once whole. Never synced. */
export const INCOMING_DIR = '.fr5a/sessions/device';
export const INCOMING = `${INCOMING_DIR}/.incoming-`;

/** Names no sync touches, wherever they are. */
const NEVER = new Set(['.git', 'node_modules', '.DS_Store']);
export const neverSynced = (name: string) => NEVER.has(name) || name.toLowerCase() === '.git';

/**
 * Why a file call may not touch `path` (it may come from another device), or null. The hosts
 * also refuse what only they can see: links, and folders with a git repo of their own.
 */
export function filePathError(path: string): string | null {
	const parts = path.split('/');
	const bad =
		!path ||
		/[\\\0]/.test(path) ||
		/^[a-z]:/i.test(path) ||
		parts.some((p) => p === '' || p === '.' || p === '..' || neverSynced(p));
	return bad ? `Not a file of your notes: ${path}` : null;
}

/** A policy read from a file or the network; null when it isn't a valid one. */
export function parsePolicy(value: unknown): SyncPolicy | null {
	if (typeof value !== 'object' || value === null) return null;
	const { schema, default: fallback, folders, all } = value as Record<string, unknown>;
	if (schema !== 1 || (fallback !== 'ai' && fallback !== 'private')) return null;
	if (all !== undefined && all !== true) return null;
	if (typeof folders !== 'object' || folders === null || Array.isArray(folders)) return null;
	const entries = Object.entries(folders);
	if (!entries.every(([name, mode]) => validFolder(name) && MODES.has(mode))) return null;
	const policy: SyncPolicy = {
		schema: 1,
		default: fallback,
		folders: Object.fromEntries(entries)
	};
	return all ? { ...policy, all } : policy;
}

/** The mode the longest entry above (or at) `path` gives it, else the default. */
function listed({ folders, default: fallback }: SyncPolicy, path: string): SyncMode {
	let best = '';
	for (const name of Object.keys(folders))
		if (name.length > best.length && under(path, name)) best = name;
	return best ? folders[best] : fallback;
}

/** The agent's settings. */
export const AGENT_DIR = '.fr5a/agent';

/** What git still holds with `all`: the agent's settings, without its memory. */
const agentSetting = (p: string) =>
	(under(p, AGENT_DIR) && !under(p, `${AGENT_DIR}/memory`)) || p === '.fr5a/sessions/.gitignore';

export function modeOf(policy: SyncPolicy | null, path: string): SyncMode {
	let p = clean(path);
	// Once: a trashed file keeps the mode it had.
	if (p.startsWith(TRASH)) p = p.slice(TRASH.length);
	if (p === PRIVATE_IGNORE.path) return 'device';
	if (under(p, PRIVATE_DIR)) return 'private';
	if (!policy) return 'ai';
	if (under(p, '.fr5a/sessions/device')) return 'device';
	if (policy.all && p.startsWith(APP)) return agentSetting(p) ? 'ai' : 'private';
	if (under(p, '.fr5a/maps') || under(p, PRIVATE_ASSETS_DIR)) return 'private';
	if (p.startsWith(APP)) return 'ai';
	// Git's own files (`.gitignore`) aren't notes, and a synced folder needs them.
	if (p === '.gitignore' || p === '.gitattributes') return 'ai';
	const mode = listed(policy, p);
	return policy.all && mode === 'ai' ? 'private' : mode;
}

/** Entries that say what they would inherit anyway go, shortest first. */
function compact(policy: SyncPolicy): SyncPolicy {
	const out: SyncPolicy = { ...policy, folders: {} };
	for (const name of Object.keys(policy.folders).sort((a, b) => a.length - b.length))
		if (listed(out, name) !== policy.folders[name]) out.folders[name] = policy.folders[name];
	return out;
}

/** Give a folder (or file) a mode of its own; null = whatever it inherits. */
export function setFolderMode(
	policy: SyncPolicy,
	folder: string,
	mode: SyncMode | null
): SyncPolicy {
	const name = clean(folder);
	if (!validFolder(name)) throw new Error(`Not a folder of your notes: ${folder}`);
	if (policy.all && mode === 'ai') throw new Error('Everything is private here.');
	const folders = { ...policy.folders };
	if (mode === null) delete folders[name];
	else folders[name] = mode;
	return compact({ ...policy, folders });
}

/**
 * The folder moved: its entries, and those below it, follow. What it only inherited is written
 * down, so a private folder moved into a readable one stays private.
 */
export function renameFolder(policy: SyncPolicy, from: string, to: string): SyncPolicy {
	const [a, b] = [clean(from), clean(to)];
	if (!validFolder(b)) throw new Error(`Not a folder of your notes: ${to}`);
	const folders: SyncPolicy['folders'] = {};
	for (const [name, mode] of Object.entries(policy.folders))
		folders[under(name, a) ? b + name.slice(a.length) : name] = mode;
	folders[b] = modeOf(policy, a);
	return compact({ ...policy, folders });
}
