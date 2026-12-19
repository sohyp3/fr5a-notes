import { compareVersions } from './extPackage';
import { getSigned, unavailable, type Fetch, type Pgp } from './signed';

/**
 * The app's own updates. A web folder (`FR5A_UPDATE_URL`, plain files) holds the newest release,
 * `manifest.json` describing it, and `manifest.json.asc`: the list's signature by the key the app
 * was built with (`FR5A_UPDATE_PUBKEY`). Only a file that list names is installed, and only with the
 * hash it gives, so nobody can slip one in through the web server. `scripts/release.ts` makes it.
 */

/** Ways the app is installed that it can replace by itself. */
export const RELEASE_KINDS = ['appimage', 'pacman', 'deb', 'apk'] as const;
export type ReleaseKind = (typeof RELEASE_KINDS)[number];

export interface ReleaseFile {
	/** A plain file name, beside the list. */
	name: string;
	size: number;
	sha256: string;
}

export interface Release {
	version: string;
	/** What's new, in a line or two ('' when nothing was written). */
	notes: string;
	files: Partial<Record<ReleaseKind, ReleaseFile>>;
}

/** What the user is told about it. */
export interface NewVersion {
	version: string;
	notes: string;
}

/** `found: null`: this is the newest. */
export type UpdateCheck = { ok: true; found: NewVersion | null } | { ok: false; error: string };

/**
 * `ok`: the app restarts now, or the phone's installer is open. `error: null`: the user said no,
 * and the download waits for the next try.
 */
export type UpdateResult = { ok: true } | { ok: false; error: string | null };

const WHAT = 'the updates';
export const RELEASE_FILE = 'manifest.json';
const FILE_RE = /^[A-Za-z0-9][\w.-]*$/;

/** The list, checked; throws a message to show when it's another app's or no list at all. */
export function parseRelease(text: string, app: string): Release {
	let raw: Record<string, unknown> | null;
	try {
		raw = JSON.parse(text) as Record<string, unknown> | null;
	} catch {
		throw unavailable(WHAT);
	}
	const files: Release['files'] = {};
	const listed = raw?.files as Partial<Record<ReleaseKind, Partial<ReleaseFile>>> | undefined;
	let ok =
		raw?.schema === 1 &&
		raw.app === app &&
		typeof raw.version === 'string' &&
		/^\d+\.\d+\.\d+$/.test(raw.version) &&
		typeof listed === 'object' &&
		listed !== null;
	for (const kind of ok ? RELEASE_KINDS : []) {
		const file = listed?.[kind];
		if (file === undefined) continue;
		const { name, size, sha256 } = file;
		ok &&=
			typeof name === 'string' &&
			FILE_RE.test(name) &&
			Number.isSafeInteger(size) &&
			(size as number) > 0 &&
			typeof sha256 === 'string' &&
			/^[0-9a-f]{64}$/.test(sha256);
		files[kind] = { name, size, sha256 } as ReleaseFile;
	}
	if (!ok) throw unavailable(WHAT);
	const notes = raw?.notes;
	return {
		version: raw?.version as string,
		notes: typeof notes === 'string' ? notes.trim() : '',
		files
	};
}

/** What the folder offers now, once its signature and app are right. */
export async function newestRelease(
	fetch: Fetch,
	from: { url: string; key: string; app: string },
	pgp: () => Promise<Pgp>
): Promise<Release> {
	return parseRelease(
		await getSigned(fetch, `${from.url}/${RELEASE_FILE}`, WHAT, from.key, pgp),
		from.app
	);
}

/** The file that brings this install to a newer version, if the release has one. */
export function updateFor(
	release: Release,
	kind: ReleaseKind,
	version: string
): ReleaseFile | null {
	return compareVersions(release.version, version) > 0 ? (release.files[kind] ?? null) : null;
}
