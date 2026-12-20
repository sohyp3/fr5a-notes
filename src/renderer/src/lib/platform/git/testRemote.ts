import { spawn } from 'node:child_process';
import type { GitHttpRequest, HttpClient } from 'isomorphic-git';

/**
 * isomorphic-git in Node against a real bare repo. Transport is `git
 * http-backend` run as a CGI per request (no server, no port), which also
 * enforces a bearer token so the auth path is exercised.
 */

/** What the remote lets in. */
export const TOKEN = 'ghp_test_token';

async function collect(body?: AsyncIterableIterator<Uint8Array> | Uint8Array[]): Promise<Buffer> {
	const parts: Buffer[] = [];
	if (body) for await (const chunk of body) parts.push(Buffer.from(chunk));
	return Buffer.concat(parts);
}

export function cgiHttp(projectRoot: string, log: GitHttpRequest[] = []): HttpClient {
	return {
		async request(req) {
			log.push(req);
			const url = new URL(req.url);
			const auth = req.headers?.['Authorization'] ?? req.headers?.['authorization'];
			const expected = `Basic ${Buffer.from(`${TOKEN}:x-oauth-basic`).toString('base64')}`;
			if (auth !== expected) {
				return {
					url: req.url,
					method: req.method,
					statusCode: 401,
					statusMessage: 'Unauthorized',
					headers: { 'www-authenticate': 'Basic realm="test"' },
					body: [] as Uint8Array[]
				} as never;
			}
			const input = await collect(req.body as AsyncIterableIterator<Uint8Array>);
			const child = spawn('git', ['http-backend'], {
				env: {
					...process.env,
					GIT_PROJECT_ROOT: projectRoot,
					GIT_HTTP_EXPORT_ALL: '1',
					REMOTE_USER: 'test',
					REQUEST_METHOD: req.method ?? 'GET',
					PATH_INFO: decodeURIComponent(url.pathname),
					QUERY_STRING: url.search.slice(1),
					CONTENT_TYPE: req.headers?.['content-type'] ?? '',
					CONTENT_LENGTH: String(input.length)
				}
			});
			// Git may answer and close before it has read everything.
			child.stdin.on('error', () => {});
			child.stdin.end(input);
			const out = await collect(child.stdout as unknown as AsyncIterableIterator<Uint8Array>);
			await new Promise((r) => child.on('close', r));
			const split = out.indexOf('\r\n\r\n');
			const head = out.subarray(0, split).toString();
			const headers: Record<string, string> = {};
			let statusCode = 200;
			for (const line of head.split('\r\n')) {
				const i = line.indexOf(':');
				const k = line.slice(0, i).toLowerCase();
				const v = line.slice(i + 1).trim();
				if (k === 'status') statusCode = parseInt(v, 10);
				else headers[k] = v;
			}
			return {
				url: req.url,
				method: req.method,
				statusCode,
				statusMessage: statusCode === 200 ? 'OK' : 'Error',
				headers,
				body: [new Uint8Array(out.subarray(split + 4))]
			} as never;
		}
	};
}
