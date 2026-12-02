import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

const git = (args: string): string =>
	execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'] })
		.toString()
		.trim();

/**
 * Compile-time constants for the renderer (`define`): the app version from
 * package.json (the one place to bump it; Android's versionName reads it too)
 * and the commit it was built from, `+` when built with uncommitted changes —
 * so two builds of the same version can be told apart in Settings.
 */
export function buildInfo(): Record<string, string> {
	const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as { version: string };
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
		// Origins the renderer may fetch directly (lib/platform/connect.ts).
		'import.meta.env.VITE_FR5A_CONNECT_SRC': JSON.stringify(connectSrc())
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

/** The CSP placeholder in index.html (`connect-src 'self' %FR5A_CONNECT_SRC%;`). */
const PLACEHOLDER = / ?%FR5A_CONNECT_SRC%/g;

/** Fills `connect-src` with `connectSrc()`; unset leaves `connect-src 'self';`. */
export function cspConnect(): Plugin {
	const src = connectSrc();
	return {
		name: 'fr5a-csp-connect',
		transformIndexHtml: {
			order: 'pre',
			handler: (html) => html.replace(PLACEHOLDER, src ? ` ${src}` : '')
		}
	};
}
