import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_GIT_PORT = 5395;
export const DEFAULT_APP_ORIGIN = 'http://127.0.0.1:5295';
export const DEFAULT_TOKEN = 'e2e';
export const DEFAULT_REPO = 'repo.git';

export interface GitServerOptions {
	root: string;
	port?: number;
	origin?: string;
	token?: string;
}

function corsHeaders(origin: string): Record<string, string> {
	return {
		'Access-Control-Allow-Origin': origin,
		'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
		'Access-Control-Allow-Headers':
			'Authorization, Content-Type, Accept, Git-Protocol, User-Agent, X-Authorization',
		'Access-Control-Expose-Headers': '*',
		'Access-Control-Max-Age': '600',
		Vary: 'Origin'
	};
}

function authorized(header: string | undefined, token: string): boolean {
	const m = /^Basic\s+(\S+)$/i.exec(header ?? '');
	if (!m) return false;
	const [user, pass] = Buffer.from(m[1], 'base64').toString().split(':');
	return (user === 'x-access-token' && pass === token) || user === token;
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

export function commitToRemote(
	root: string,
	message: string,
	change: (dir: string) => void,
	repo = DEFAULT_REPO
): void {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fr5a-v2-clone-'));
	try {
		git(dir, 'clone', '-q', path.join(root, repo), '.');
		change(dir);
		git(dir, 'add', '-A');
		git(dir, 'commit', '-q', '-m', message);
		git(dir, 'push', '-q', 'origin', 'HEAD:main');
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
}

export const lastCommit = (root: string, repo = DEFAULT_REPO) =>
	git(path.join(root, repo), 'log', '-1', '--format=%H %s', 'main').trim();

export const remoteFile = (root: string, file: string, repo = DEFAULT_REPO) =>
	git(path.join(root, repo), 'show', `main:${file}`);

export function seedRemote(baseDir?: string, repo = DEFAULT_REPO): string {
	const root = baseDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'fr5a-v2-git-'));
	fs.mkdirSync(root, { recursive: true });
	const bare = path.join(root, repo);
	if (!fs.existsSync(bare)) {
		git(root, 'init', '-q', '--bare', '-b', 'main', bare);
		git(bare, 'config', 'http.receivepack', 'true');
		commitToRemote(
			root,
			'Welcome',
			(dir) => fs.writeFileSync(path.join(dir, 'welcome.md'), '# Welcome\n\nHello from remote.\n'),
			repo
		);
	}
	return root;
}

export function startGitServer(opts: GitServerOptions): Promise<http.Server> {
	const port = opts.port ?? DEFAULT_GIT_PORT;
	const origin = opts.origin ?? DEFAULT_APP_ORIGIN;
	const token = opts.token ?? DEFAULT_TOKEN;
	const cors = corsHeaders(origin);

	const server = http.createServer((req, res) => {
		if (req.method === 'OPTIONS') {
			res.writeHead(204, cors).end();
			return;
		}
		if (!authorized(req.headers.authorization, token)) {
			res.writeHead(401, { ...cors, 'Content-Type': 'text/plain' }).end('Unauthorized');
			return;
		}
		const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
		const env: NodeJS.ProcessEnv = {
			...process.env,
			GIT_PROJECT_ROOT: opts.root,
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
			const headers: Record<string, string> = { ...cors };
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
		server.listen(port, '127.0.0.1', () => resolve(server));
	});
}
