import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

/** Build the Money extension package once before Playwright workers start. */
export default function globalSetup(): void {
	const root = resolve(import.meta.dirname, '..');
	execFileSync('bun', ['scripts/build-ext.ts', 'money'], {
		cwd: root,
		stdio: 'inherit'
	});
}
