import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

/** Build first-party installable extension packages once before Playwright workers start. */
export default function globalSetup(): void {
	const root = resolve(import.meta.dirname, '..');
	for (const name of ['money', 'pixel-hq', 'focus-forge', 'twodu']) {
		execFileSync('bun', ['scripts/build-ext.ts', name], {
			cwd: root,
			stdio: 'inherit'
		});
	}
}
