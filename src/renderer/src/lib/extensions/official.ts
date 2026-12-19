import { EXT_API, type ExtPackageFile, type InstalledExt } from '../../../../shared/extApi';
import {
	compareVersions,
	EXT_ID_RE,
	MAX_EXT_BYTES,
	parseExtPackage
} from '../../../../shared/extPackage';
import { getSigned, getText, unavailable, type Fetch, type Pgp } from '../../../../shared/signed';

/** Where the official extensions are (`FR5A_EXTENSIONS_URL`, build-info.ts); '' = no list. */
export const OFFICIAL_URL: string = import.meta.env.VITE_FR5A_EXTENSIONS_URL ?? '';

/** The key the list is signed with (`FR5A_UPDATE_PUBKEY`); '' = this build can't tell. */
export const OFFICIAL_KEY: string = import.meta.env.VITE_FR5A_UPDATE_PUBKEY ?? '';

/** One extension in the official list (`<OFFICIAL_URL>/index.json`). */
export interface OfficialExt {
	id: string;
	name: string;
	version: string;
	description: string;
	/** Host API it was built for. */
	api: number;
	/** Absolute, always below `OFFICIAL_URL`. */
	url: string;
	sha256: string;
}

const WHAT = 'the extensions';

const VERSION_RE = /^\d+\.\d+\.\d+$/;
const FILE_RE = /^[a-z0-9][a-z0-9.-]*\.fr5ax$/;

/** The list's entries; one that doesn't check out is left out rather than failing the rest. */
export function parseOfficialList(text: string, base: string): OfficialExt[] {
	const raw = JSON.parse(text) as { schema?: unknown; extensions?: unknown } | null;
	if (raw?.schema !== 1 || !Array.isArray(raw.extensions)) throw new Error('Unknown list format.');
	const seen: string[] = [];
	return (raw.extensions as (Record<string, unknown> | null)[]).flatMap((e) => {
		const ok =
			typeof e?.id === 'string' &&
			EXT_ID_RE.test(e.id) &&
			!seen.includes(e.id) &&
			typeof e.name === 'string' &&
			!!e.name.trim() &&
			typeof e.version === 'string' &&
			VERSION_RE.test(e.version) &&
			typeof e.api === 'number' &&
			typeof e.url === 'string' &&
			FILE_RE.test(e.url) &&
			typeof e.sha256 === 'string' &&
			/^[0-9a-f]{64}$/.test(e.sha256);
		if (!ok) return [];
		seen.push(e.id as string);
		return [
			{
				id: e.id as string,
				name: (e.name as string).trim(),
				version: e.version as string,
				description: typeof e.description === 'string' ? e.description : '',
				api: e.api as number,
				url: `${base}/${e.url as string}`,
				sha256: e.sha256 as string
			}
		];
	});
}

/** Asks for the list, and makes sure it's fr5a's own when this build has the key. */
export async function loadOfficial(
	fetch: Fetch,
	base = OFFICIAL_URL,
	key = OFFICIAL_KEY
): Promise<OfficialExt[]> {
	const url = `${base}/index.json`;
	const text = key
		? await getSigned(fetch, url, WHAT, key, () => import('openpgp/lightweight') as Promise<Pgp>)
		: await getText(fetch, url, WHAT);
	try {
		return parseOfficialList(text, base);
	} catch {
		throw unavailable(WHAT);
	}
}

/** Downloads one and makes sure it is what the list says it is. */
export async function downloadOfficial(fetch: Fetch, ext: OfficialExt): Promise<ExtPackageFile> {
	const text = await getText(fetch, ext.url, WHAT, 60_000);
	const bytes = new TextEncoder().encode(text);
	const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	const hex = [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');
	// The package limit counts the files; their JSON escapes come on top.
	if (hex !== ext.sha256 || bytes.length > MAX_EXT_BYTES * 2)
		throw new Error(`The download of ${ext.name} is damaged. Try again.`);
	const parsed = parseExtPackage(text);
	if (!parsed.ok) throw new Error(parsed.error);
	const { id, version } = parsed.pkg.manifest;
	if (id !== ext.id || version !== ext.version)
		throw new Error(`The download of ${ext.name} is damaged. Try again.`);
	return parsed.pkg;
}

/** What the list's button does, given what's on this device. */
export function officialState(
	ext: Pick<OfficialExt, 'id' | 'version' | 'api'>,
	installed: readonly InstalledExt[]
): 'install' | 'update' | 'installed' | 'needsApp' {
	const here = installed.find((i) => i.manifest.id === ext.id);
	if (here && compareVersions(ext.version, here.manifest.version) <= 0) return 'installed';
	if (ext.api !== EXT_API) return 'needsApp';
	return here ? 'update' : 'install';
}
