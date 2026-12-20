import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** Recursively return the newest mtime (ms) under `target`, or 0 if missing. */
function newestMtime(target: string): number {
	let stat: fs.Stats;
	try {
		stat = fs.statSync(target);
	} catch {
		return 0;
	}
	if (!stat.isDirectory()) return stat.mtimeMs;
	let newest = stat.mtimeMs;
	for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
		if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'out') continue;
		const child = newestMtime(path.join(target, entry.name));
		if (child > newest) newest = child;
	}
	return newest;
}

/**
 * Build first-party extensions only when missing or older than their sources.
 * Keeps incremental E2E runs instant when extension code hasn't changed.
 */
export function ensureExtensions(repoRoot: string, names: readonly string[]): void {
	const sharedNewest = Math.max(
		newestMtime(path.join(repoRoot, 'scripts/build-ext.ts')),
		newestMtime(path.join(repoRoot, 'extensions/vite.ext.config.ts')),
		newestMtime(path.join(repoRoot, 'src/shared/extPackage.ts')),
		newestMtime(path.join(repoRoot, 'src/shared/extApi.ts'))
	);

	for (const name of names) {
		const outFile = path.join(repoRoot, 'out/ext', `${name}.fr5ax`);
		const outMtime = newestMtime(outFile);
		const srcNewest = Math.max(sharedNewest, newestMtime(path.join(repoRoot, 'extensions', name)));
		if (outMtime > 0 && outMtime >= srcNewest) continue;
		execFileSync('bun', ['scripts/build-ext.ts', name], {
			cwd: repoRoot,
			stdio: 'inherit'
		});
	}
}
