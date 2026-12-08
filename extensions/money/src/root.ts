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
