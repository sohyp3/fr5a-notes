/**
 * Standalone runner for the two-tier E2E suite and localhost web dev host.
 * Does not require package.json changes while legacy tests are still active.
 *
 * Usage:
 *   bun e2e/run.ts fast                  # Tier 1: incremental agent/dev E2E (seconds)
 *   bun e2e/run.ts fast @editor          # Tier 1: only @editor tagged tests
 *   bun e2e/run.ts fast notes.spec.ts    # Tier 1: single spec file
 *   bun e2e/run.ts full                  # Tier 2: pre-build real web + responsive E2E
 *   bun e2e/run.ts full --no-build       # Tier 2: reuse existing out/web-e2e build
 *   bun e2e/run.ts web-dev [--with-git]  # Localhost HMR web dev version
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const [mode, ...rest] = process.argv.slice(2);

function usage(): never {
	console.log(`Usage:
  bun e2e/run.ts fast [@tag | file | playwright-args...]
  bun e2e/run.ts full [--no-build] [playwright-args...]
  bun e2e/run.ts web-dev [--with-git] [--reset] [--port 5198]`);
	process.exit(mode ? 1 : 0);
}

if (!mode || mode === '-h' || mode === '--help') usage();

if (mode === 'web-dev') {
	const res = spawnSync('bun', ['e2e/web-dev.ts', ...rest], { cwd: ROOT, stdio: 'inherit' });
	process.exit(res.status ?? 1);
}

if (mode === 'fast') {
	const pwArgs: string[] = [];
	for (const arg of rest) {
		if (arg.startsWith('@')) {
			pwArgs.push('--grep', arg);
		} else {
			pwArgs.push(arg);
		}
	}
	const res = spawnSync(
		'bunx',
		['playwright', 'test', '-c', 'e2e/playwright.fast.config.ts', ...pwArgs],
		{ cwd: ROOT, stdio: 'inherit' }
	);
	process.exit(res.status ?? 1);
}

if (mode === 'full') {
	const env: NodeJS.ProcessEnv = { ...process.env };
	const pwArgs: string[] = [];
	for (const arg of rest) {
		if (arg === '--no-build') env.FR5A_E2E_SKIP_BUILD = '1';
		else pwArgs.push(arg);
	}
	const res = spawnSync(
		'bunx',
		['playwright', 'test', '-c', 'e2e/playwright.full.config.ts', ...pwArgs],
		{ cwd: ROOT, env, stdio: 'inherit' }
	);
	process.exit(res.status ?? 1);
}

console.error(`Unknown mode: ${mode}`);
usage();
