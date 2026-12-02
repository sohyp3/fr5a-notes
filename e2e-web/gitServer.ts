import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

/**
 * A git remote for the web e2e suite: `node:http` on 127.0.0.1 running
 * `git http-backend` as a CGI per request over the bare repos in `root`. It
 * checks a token (Basic auth) and answers CORS for the web build's origin, as
 * a hosted remote the browser talks to must.
 */

export const GIT_PORT = 5398;
export const APP_ORIGIN = 'http://127.0.0.1:5298';
export const TOKEN = 'e2e';
export const REPO = 'repo.git';

const CORS: Record<string, string> = {
	'Access-Control-Allow-Origin': APP_ORIGIN,
	'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
	'Access-Control-Allow-Headers':
		'Authorization, Content-Type, Accept, Git-Protocol, User-Agent, X-Authorization',
	'Access-Control-Expose-Headers': '*',
	'Access-Control-Max-Age': '600',
	Vary: 'Origin'
};

/**
 * Basic auth carrying the token: `x-access-token:e2e` (GitHub's form), or the
 * token as the user name, which is what the app's isomorphic-git sends.
 */
function authorized(header: string | undefined): boolean {
	const m = /^Basic\s+(\S+)$/i.exec(header ?? '');
	if (!m) return false;
	const [user, pass] = Buffer.from(m[1], 'base64').toString().split(':');
	return (user === 'x-access-token' && pass === TOKEN) || user === TOKEN;
}

const git = (cwd: string, ...args: string[]) =>
	execFileSync('git', args, {
		cwd,
		encoding: 'utf8',
		env: {
			...process.env,
			GIT_AUTHOR_NAME: 'e2e',
			GIT_AUTHOR_EMAIL: 'e2e@example.com',
			GIT_COMMITTER_NAME: 'e2e',
			GIT_COMMITTER_EMAIL: 'e2e@example.com'
		}
	});

/** Clone the bare repo to a temp dir, let `change` edit it, commit and push. */
export function commitToRemote(root: string, message: string, change: (dir: string) => void) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fr5a-e2e-clone-'));
	try {
		git(dir, 'clone', '-q', path.join(root, REPO), '.');
		change(dir);
		git(dir, 'add', '-A');
		git(dir, 'commit', '-q', '-m', message);
		git(dir, 'push', '-q', 'origin', 'HEAD:main');
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
}

/** `git log -1` of the bare repo's main: `<sha> <subject>`. */
export const lastCommit = (root: string) =>
	git(path.join(root, REPO), 'log', '-1', '--format=%H %s', 'main').trim();

/** A bare repo's file at main. */
export const remoteFile = (root: string, file: string) =>
	git(path.join(root, REPO), 'show', `main:${file}`);

/** A temp dir holding `repo.git`, seeded with one commit of `welcome.md`. */
export function seedRemote(): string {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fr5a-e2e-git-'));
	const bare = path.join(root, REPO);
	git(root, 'init', '-q', '--bare', '-b', 'main', bare);
	// Accept pushes over smart HTTP (off by default for anonymous users).
	git(bare, 'config', 'http.receivepack', 'true');
	commitToRemote(root, 'Welcome', (dir) =>
		fs.writeFileSync(path.join(dir, 'welcome.md'), '# Welcome\n\nHello from the remote.\n')
	);
	return root;
}

export function startGitServer(root: string): Promise<http.Server> {
	const server = http.createServer((req, res) => {
		if (req.method === 'OPTIONS') {
			res.writeHead(204, CORS).end();
			return;
		}
		if (!authorized(req.headers.authorization)) {
			// No WWW-Authenticate: a browser would show its own login prompt.
			res.writeHead(401, { ...CORS, 'Content-Type': 'text/plain' }).end('Unauthorized');
			return;
		}
		const url = new URL(req.url ?? '/', `http://127.0.0.1:${GIT_PORT}`);
		const env: NodeJS.ProcessEnv = {
			...process.env,
			GIT_PROJECT_ROOT: root,
			GIT_HTTP_EXPORT_ALL: '1',
			REMOTE_USER: 'e2e',
			REMOTE_ADDR: '127.0.0.1',
			REQUEST_METHOD: req.method ?? 'GET',
			PATH_INFO: decodeURIComponent(url.pathname),
			QUERY_STRING: url.search.slice(1),
			CONTENT_TYPE: req.headers['content-type'] ?? ''
		};
		if (req.headers['content-length']) env.CONTENT_LENGTH = req.headers['content-length'];
		const protocol = req.headers['git-protocol'];
		if (typeof protocol === 'string') env.GIT_PROTOCOL = protocol;
		const child = spawn('git', ['http-backend'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
		req.pipe(child.stdin);
		const chunks: Buffer[] = [];
		child.stdout.on('data', (c: Buffer) => chunks.push(c));
		child.stderr.on('data', (c: Buffer) => process.stderr.write(c));
		child.on('close', () => {
			const out = Buffer.concat(chunks);
			const split = out.indexOf('\r\n\r\n');
			const headers: Record<string, string> = { ...CORS };
			let status = 200;
			for (const line of out.subarray(0, split).toString().split('\r\n')) {
				const i = line.indexOf(':');
				const k = line.slice(0, i).trim();
				const v = line.slice(i + 1).trim();
				if (k.toLowerCase() === 'status') status = parseInt(v, 10);
				else if (k) headers[k] = v;
			}
			res.writeHead(status, headers).end(out.subarray(split + 4));
		});
	});
	return new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(GIT_PORT, '127.0.0.1', () => resolve(server));
	});
}
