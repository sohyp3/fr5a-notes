/**
 * Localhost web dev host for fr5a-notes (HMR via vite.web.config.ts).
 *
 * Usage:
 *   bun e2e/web-dev.ts                  # http://127.0.0.1:5198 (offline IndexedDB)
 *   bun e2e/web-dev.ts --with-git       # + local HTTP git remote on :5390 for testing sync
 *   bun e2e/web-dev.ts --port 5200
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_REPO, seedRemote, startGitServer } from './lib/gitRemote';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);

function flagValue(name: string, fallback: string): string {
	const idx = args.indexOf(name);
	if (idx !== -1 && args[idx + 1]) return args[idx + 1];
	const eq = args.find((a) => a.startsWith(`${name}=`));
	return eq ? eq.slice(name.length + 1) : fallback;
}

const port = Number(flagValue('--port', process.env.FR5A_WEB_DEV_PORT ?? '5198'));
const gitPort = Number(flagValue('--git-port', '5390'));
const withGit = args.includes('--with-git');
const resetGit = args.includes('--reset');
const gitToken = 'dev';
const origin = `http://127.0.0.1:${port}`;

async function main(): Promise<void> {
	const env: NodeJS.ProcessEnv = { ...process.env };
	let stopGit: (() => Promise<void>) | null = null;

	if (withGit) {
		const gitDir = path.join(ROOT, 'out', 'dev-web-git');
		if (resetGit) fs.rmSync(gitDir, { recursive: true, force: true });
		seedRemote(gitDir, DEFAULT_REPO);
		const server = await startGitServer({
			root: gitDir,
			port: gitPort,
			origin,
			token: gitToken
		});
		stopGit = () => new Promise((resolve) => server.close(() => resolve()));
		const existing = env.FR5A_CONNECT_SRC?.trim();
		env.FR5A_CONNECT_SRC = [existing, `http://127.0.0.1:${gitPort}`].filter(Boolean).join(' ');
	}

	console.log('\nfr5a web dev (localhost)');
	console.log(`  App:        ${origin}`);
	if (withGit) {
		console.log(`  Git remote: http://127.0.0.1:${gitPort}/${DEFAULT_REPO}`);
		console.log(`  Git token:  ${gitToken}`);
	} else {
		console.log('  Tip:        pass --with-git to also start a local git sync remote');
	}
	console.log('');

	const vite = spawn(
		'bunx',
		[
			'vite',
			'-c',
			'vite.web.config.ts',
			'--host',
			'127.0.0.1',
			'--port',
			String(port),
			'--strictPort'
		],
		{ cwd: ROOT, env, stdio: 'inherit' }
	);

	const shutdown = async () => {
		vite.kill('SIGTERM');
		if (stopGit) await stopGit();
	};
	process.once('SIGINT', () => void shutdown().finally(() => process.exit(130)));
	process.once('SIGTERM', () => void shutdown().finally(() => process.exit(143)));

	const code: number = await new Promise((resolve) => {
		vite.on('exit', (c) => resolve(c ?? 0));
	});
	if (stopGit) await stopGit();
	process.exit(code);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
