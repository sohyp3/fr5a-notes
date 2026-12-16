import {
	EXT_API,
	type ExtAgentMeta,
	type ExtManifest,
	type ExtPackageFile,
	type ExtPermission
} from './extApi';

/** Valid extension id: lowercase slug of 2–40 chars starting with a letter. */
export const EXT_ID_RE = /^[a-z][a-z0-9-]{1,39}$/;
/** Valid `.js` filename inside a `.fr5ax` package (no slashes; `..` is rejected separately). */
export const EXT_FILE_NAME_RE = /^[a-z0-9][a-z0-9._-]*\.js$/;
/** Maximum number of files allowed in a single `.fr5ax` package. */
export const MAX_EXT_FILES = 32;
/** Maximum combined UTF-8 byte length of all files in a `.fr5ax` package (8 MiB). */
export const MAX_EXT_BYTES = 8 * 1024 * 1024;
/** Maximum UTF-8 byte length of `manifest.agent.doc` (16 KiB). */
export const MAX_AGENT_DOC_BYTES = 16 * 1024;

const MAX_AGENT_FOLDERS = 16;
const MAX_AGENT_MARKER_CHARS = 200;
const CONTROL_CHAR_RE = /\p{Cc}/u;
const SEMVER_RE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const KNOWN_PERMISSIONS: ReadonlySet<string> = new Set<ExtPermission>(['widget', 'network']);
const encoder = new TextEncoder();

export type ParseExtResult = { ok: true; pkg: ExtPackageFile } | { ok: false; error: string };

const fail = (error: string): ParseExtResult => ({ ok: false, error });

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(obj, key);
}

/** True when `name` is a safe top-level JS filename (no slashes, no `..`). */
export function isValidExtFileName(name: string): boolean {
	return EXT_FILE_NAME_RE.test(name) && !name.includes('..');
}

function parseAgentMeta(
	raw: unknown
): { ok: true; agent: ExtAgentMeta } | { ok: false; error: string } {
	if (!isRecord(raw)) return { ok: false, error: 'Extension agent metadata must be an object.' };

	if (typeof raw.doc !== 'string' || raw.doc.trim().length === 0)
		return { ok: false, error: 'Extension agent doc must be non-empty text.' };
	const trimmedDoc = raw.doc.trim();
	if (encoder.encode(trimmedDoc).byteLength > MAX_AGENT_DOC_BYTES)
		return { ok: false, error: 'Extension agent doc is too large (maximum 16 KB).' };

	let folders: string[] | undefined;
	if (raw.folders !== undefined) {
		if (!Array.isArray(raw.folders))
			return { ok: false, error: 'Extension agent folders must be a list.' };
		if (raw.folders.length > MAX_AGENT_FOLDERS)
			return {
				ok: false,
				error: `Extension agent folders has too many entries (maximum ${MAX_AGENT_FOLDERS}).`
			};
		const seen = new Set<string>();
		for (const item of raw.folders) {
			if (typeof item !== 'string')
				return { ok: false, error: 'Extension agent folder paths must be text.' };
			if (CONTROL_CHAR_RE.test(item) || item.includes('\\'))
				return { ok: false, error: `Invalid folder "${item}" in extension agent metadata.` };
			const normalized = item.trim().replace(/^\/+|\/+$/g, '');
			if (!normalized)
				return { ok: false, error: `Invalid folder "${item}" in extension agent metadata.` };
			const segments = normalized.split('/');
			if (segments.some((seg) => !seg || !seg.trim() || seg === '.' || seg === '..'))
				return { ok: false, error: `Invalid folder "${item}" in extension agent metadata.` };
			seen.add(normalized);
		}
		folders = [...seen];
	}

	let marker: string | undefined;
	if (raw.marker !== undefined) {
		if (typeof raw.marker !== 'string' || raw.marker.includes('\n') || raw.marker.includes('\r'))
			return { ok: false, error: 'Extension agent marker must be a single line of text.' };
		const trimmedMarker = raw.marker.trim();
		if (trimmedMarker.length === 0)
			return { ok: false, error: 'Extension agent marker must be non-empty text.' };
		if (trimmedMarker.length > MAX_AGENT_MARKER_CHARS)
			return {
				ok: false,
				error: `Extension agent marker is too long (maximum ${MAX_AGENT_MARKER_CHARS} characters).`
			};
		marker = trimmedMarker;
	}

	return {
		ok: true,
		agent: {
			doc: trimmedDoc,
			...(folders?.length ? { folders } : {}),
			...(marker ? { marker } : {})
		}
	};
}

/**
 * Parse and validate a `.fr5ax` extension package JSON string.
 * Returns human-readable error sentences suitable for display in Settings.
 */
export function parseExtPackage(text: string): ParseExtResult {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		return fail('This file is not valid JSON.');
	}

	if (!isRecord(raw) || raw.format !== 'fr5a-extension')
		return fail('This file is not a fr5a extension package.');

	if (!isRecord(raw.manifest)) return fail('Extension package is missing a valid manifest.');
	const m = raw.manifest;

	if (typeof m.id !== 'string' || !EXT_ID_RE.test(m.id))
		return fail(
			'Extension id must be 2–40 lowercase letters, digits, or hyphens, starting with a letter.'
		);

	if (typeof m.name !== 'string' || !m.name.trim()) return fail('Extension name cannot be empty.');

	if (typeof m.version !== 'string' || !SEMVER_RE.test(m.version))
		return fail('Extension version must be in x.y.z format.');

	if (typeof m.api !== 'number' || !Number.isInteger(m.api))
		return fail('Extension manifest has an invalid API version.');
	if (m.api > EXT_API)
		return fail('Built for a newer fr5a. Update fr5a to install this extension.');
	if (m.api < EXT_API)
		return fail('Built for an older fr5a and is not compatible with this version.');

	if (m.description !== undefined && typeof m.description !== 'string')
		return fail('Extension description must be text.');

	let permissions: ExtPermission[] | undefined;
	if (m.permissions !== undefined) {
		if (!Array.isArray(m.permissions)) return fail('Extension permissions must be a list.');
		const seen = new Set<ExtPermission>();
		for (const perm of m.permissions) {
			if (typeof perm !== 'string' || !KNOWN_PERMISSIONS.has(perm))
				return fail(`Extension asks for an unknown permission: ${String(perm)}.`);
			seen.add(perm as ExtPermission);
		}
		permissions = [...seen];
	}

	let agent: ExtAgentMeta | undefined;
	if (m.agent !== undefined) {
		const parsedAgent = parseAgentMeta(m.agent);
		if (!parsedAgent.ok) return fail(parsedAgent.error);
		agent = parsedAgent.agent;
	}

	if (!isRecord(raw.files)) return fail('Extension package is missing its files.');
	const entries = Object.entries(raw.files);
	if (entries.length > MAX_EXT_FILES)
		return fail(`Extension package has too many files (maximum ${MAX_EXT_FILES}).`);

	const files: Record<string, string> = {};
	let totalBytes = 0;
	for (const [name, content] of entries) {
		if (!isValidExtFileName(name)) return fail(`Invalid file name "${name}" in extension package.`);
		if (typeof content !== 'string')
			return fail(`File "${name}" in extension package must be text.`);
		totalBytes += encoder.encode(content).byteLength;
		if (totalBytes > MAX_EXT_BYTES) return fail('Extension package is too large (maximum 8 MB).');
		files[name] = content;
	}

	if (typeof m.main !== 'string' || !isValidExtFileName(m.main))
		return fail('Extension manifest must specify a valid main .js file.');
	if (!hasOwn(files, m.main))
		return fail(`Main file "${m.main}" is missing from the extension package.`);

	const manifest: ExtManifest = {
		id: m.id,
		name: m.name.trim(),
		version: m.version,
		api: EXT_API,
		main: m.main
	};
	if (m.description !== undefined) manifest.description = m.description;
	if (permissions !== undefined) manifest.permissions = permissions;
	if (agent !== undefined) manifest.agent = agent;

	return {
		ok: true,
		pkg: {
			format: 'fr5a-extension',
			manifest,
			files
		}
	};
}

/**
 * Compare two semver `x.y.z` version strings numerically.
 * Returns `-1` when `a < b`, `0` when equal, and `1` when `a > b`.
 */
export function compareVersions(a: string, b: string): number {
	const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
	const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
	const len = Math.max(pa.length, pb.length, 3);
	for (let i = 0; i < len; i++) {
		const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
		if (diff !== 0) return diff < 0 ? -1 : 1;
	}
	return 0;
}
