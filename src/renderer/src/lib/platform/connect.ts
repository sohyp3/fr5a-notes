/**
 * Origins this build may `fetch` straight from the renderer (streaming SSE,
 * which the hosts' buffered HTTP can't do): the `FR5A_CONNECT_SRC` build
 * variable, also written into the CSP's `connect-src` (build-info.ts). Empty
 * in a plain build.
 */
export function connectOrigins(
	value: string = import.meta.env.VITE_FR5A_CONNECT_SRC ?? ''
): string[] {
	return value.split(/\s+/).filter(Boolean);
}

/** True when the CSP lets the renderer fetch `url` directly. */
export function canFetchDirect(url: string, origins: string[] = connectOrigins()): boolean {
	let origin: string;
	try {
		origin = new URL(url).origin;
	} catch {
		return false;
	}
	return origins.includes(origin);
}
