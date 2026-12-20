import fs from 'node:fs';
import { DEFAULT_GIT_PORT, seedRemote, startGitServer } from '../lib/gitRemote';

/** Seeds a fresh bare git repo and starts the HTTP git remote for Tier 2 web E2E. */
export default async function globalSetup(): Promise<() => Promise<void>> {
	const gitPort = Number(process.env.FR5A_E2E_FULL_GIT_PORT ?? DEFAULT_GIT_PORT);
	const appPort = Number(process.env.FR5A_E2E_FULL_PORT ?? 5295);
	const origin = `http://127.0.0.1:${appPort}`;
	const root = seedRemote();
	process.env.FR5A_E2E_GIT_ROOT = root;
	const server = await startGitServer({ root, port: gitPort, origin });
	return async () => {
		await new Promise((resolve) => server.close(resolve));
		fs.rmSync(root, { recursive: true, force: true });
	};
}
