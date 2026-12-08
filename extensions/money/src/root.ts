/** Default Money root folder (per-device setting). */
export const DEFAULT_ROOT = 'Money';

/** A safe workspace-relative Money root: no dot segments, `DEFAULT_ROOT` when empty or invalid. */
export function cleanRootPath(value: unknown): string {
	if (typeof value !== 'string') return DEFAULT_ROOT;
	const parts = value
		.replace(/\\/g, '/')
		.trim()
		.replace(/^\/+|\/+$/g, '')
		.split('/')
		.map((s) => s.trim())
		.filter(Boolean);
	if (parts.length === 0) return DEFAULT_ROOT;
	for (const seg of parts) {
		if (seg === '.' || seg === '..' || seg.startsWith('.')) return DEFAULT_ROOT;
	}
	return parts.join('/');
}

/** Book names a saved `aiBlocked` list holds (plain folder names, no slashes or dot names). */
export function cleanBookNames(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	const out: string[] = [];
	for (const v of value) {
		if (typeof v !== 'string') continue;
		const name = v.trim();
		if (!name || name.includes('/') || name.startsWith('.') || out.includes(name)) continue;
		out.push(name);
	}
	return out;
}

/** The folders of the books kept from the AI. */
export function blockedFolders(root: string, books: readonly string[]): string[] {
	return books.map((b) => `${root}/${b}`);
}
