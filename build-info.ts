import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

const git = (args: string): string =>
	execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'] })
		.toString()
		.trim();

/**
 * Compile-time constants (`define`): the app version from
 * package.json (the one place to bump it; Android's versionName reads it too)
 * and the commit it was built from, `+` when built with uncommitted changes —
 * so two builds of the same version can be told apart in Settings.
 */
export function buildInfo(): Record<string, string> {
	const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as {
		name: string;
		version: string;
		build: { appId: string };
	};
	let commit = '';
	try {
		commit = git('rev-parse --short HEAD');
		if (git('status --porcelain --untracked-files=no')) commit += '+';
	} catch {
		// Not a git checkout (e.g. a source tarball): version only.
	}
	return {
		__APP_VERSION__: JSON.stringify(pkg.version),
		__APP_COMMIT__: JSON.stringify(commit),
		// Which app this is, and its Linux package's name (shared/updates.ts, main/updater.ts).
		__APP_ID__: JSON.stringify(pkg.build.appId),
		__APP_PACKAGE__: JSON.stringify(pkg.name),
		// Origins the renderer may fetch directly (lib/platform/connect.ts).
		'import.meta.env.VITE_FR5A_CONNECT_SRC': JSON.stringify(connectSrc()),
		// The official extensions' folder (lib/extensions/official.ts).
		'import.meta.env.VITE_FR5A_EXTENSIONS_URL': JSON.stringify(extensionsUrl()),
		// The app's own updates, and the key they (and the extensions' list) are signed with.
		'import.meta.env.VITE_FR5A_UPDATE_URL': JSON.stringify(updateUrl()),
		'import.meta.env.VITE_FR5A_UPDATE_PUBKEY': JSON.stringify(updateKey())
	};
}

const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):\d{1,5}$/;

/**
 * Extra origins the renderer may `fetch` directly (CSP `connect-src`), from
 * the `FR5A_CONNECT_SRC` build variable: space-separated `https://` origins,
 * or `http://localhost:<port>` / `http://127.0.0.1:<port>` for dev. Throws on
 * anything else, so a typo fails the build instead of the app. '' when unset.
 */
export function connectSrc(value: string | undefined = process.env.FR5A_CONNECT_SRC): string {
	const entries = (value ?? '').split(/\s+/).filter(Boolean);
	for (const entry of entries) {
		let ok = LOCAL_ORIGIN.test(entry);
		if (!ok && entry.startsWith('https://')) {
			try {
				const url = new URL(entry);
				ok = url.origin === entry && /^[a-z0-9.-]+$/.test(url.hostname);
			} catch {
				ok = false;
			}
		}
		if (!ok) throw new Error(`FR5A_CONNECT_SRC: not an https:// (or local http) origin: ${entry}`);
	}
	return entries.join(' ');
}

/** A web folder: `https://`, or local `http://` for dev. Without a trailing slash; '' when unset. */
function webFolder(name: string, value: string | undefined): string {
	const text = (value ?? '').trim().replace(/\/+$/, '');
	if (!text) return '';
	let url: URL | null = null;
	try {
		url = new URL(text);
	} catch {
		// Reported below.
	}
	const ok =
		url && (url.protocol === 'https:' || LOCAL_ORIGIN.test(url.origin)) && !url.search && !url.hash;
	if (!ok) throw new Error(`${name}: not an https:// (or local http) address: ${text}`);
	return text;
}

/**
 * The web folder with the official extensions' `index.json` and packages, from the
 * `FR5A_EXTENSIONS_URL` build variable; '' when unset (Settings then offers installing from a
 * file only).
 */
export const extensionsUrl = (value = process.env.FR5A_EXTENSIONS_URL): string =>
	webFolder('FR5A_EXTENSIONS_URL', value);

/**
 * The web folder with the app's releases (shared/updates.ts), from the `FR5A_UPDATE_URL` build
 * variable; '' when unset: such a build never looks for updates. Needs `FR5A_UPDATE_PUBKEY`,
 * since an unsigned update is never installed.
 */
export function updateUrl(value = process.env.FR5A_UPDATE_URL, key = updateKey()): string {
	const url = webFolder('FR5A_UPDATE_URL', value);
	if (url && !key) throw new Error('FR5A_UPDATE_URL: set FR5A_UPDATE_PUBKEY too.');
	return url;
}

/**
 * The public key releases are signed with, from the file the `FR5A_UPDATE_PUBKEY` build variable
 * names (armored OpenPGP, `bun run release:key` makes one); '' when unset.
 */
export function updateKey(file = process.env.FR5A_UPDATE_PUBKEY): string {
	if (!file?.trim()) return '';
	const key = readFileSync(resolve(file.trim()), 'utf8').trim();
	// The private half in here would end up in every copy of the app.
	if (!key.startsWith('-----BEGIN PGP PUBLIC KEY BLOCK-----') || key.includes('PRIVATE KEY'))
		throw new Error(`FR5A_UPDATE_PUBKEY: not an armored public key: ${file}`);
	return key;
}

/** The CSP placeholder in index.html (`connect-src 'self' %FR5A_CONNECT_SRC%;`). */
const PLACEHOLDER = / ?%FR5A_CONNECT_SRC%/g;

/** Fills `connect-src` with `connectSrc()` and these folders' origins; unset leaves `connect-src 'self';`. */
export function cspConnect(): Plugin {
	// The web build fetches extensions and updates itself; the other hosts' HTTP isn't the page's.
	const folders = [extensionsUrl(), updateUrl()].map((url) => url && new URL(url).origin);
	const all = [...connectSrc().split(' '), ...folders].filter(Boolean);
	const src = [...new Set(all)].join(' ');
	return {
		name: 'fr5a-csp-connect',
		transformIndexHtml: {
			order: 'pre',
			handler: (html) => html.replace(PLACEHOLDER, src ? ` ${src}` : '')
		}
	};
}
