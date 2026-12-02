import fs from 'node:fs';
import { seedRemote, startGitServer } from './gitServer';

/** Seeds the bare repo and starts the git server; workers read `FR5A_E2E_GIT_ROOT`. */
export default async function globalSetup() {
	const root = seedRemote();
	process.env.FR5A_E2E_GIT_ROOT = root;
	const server = await startGitServer(root);
	return async () => {
		await new Promise((r) => server.close(r));
		fs.rmSync(root, { recursive: true, force: true });
	};
}
