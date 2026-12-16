/** Talks to a 2du server through its MCP endpoint: one POST per call, same key as an agent. */
import type { ExtensionHost } from './host';

export const DEFAULT_URL = 'https://2du.hyp3.cafe/mcp';
export const KEY_SECRET = 'key';

export interface Connection {
	url: string;
	key: string;
}

/** The key was revoked, expired or mistyped. */
export class KeyError extends Error {}

export const UPDATE_HOST = 'Update fr5a to use 2du here. This version can’t connect to it.';

/** What the user typed → the MCP address; a bare server address gets `/mcp`. */
export function mcpUrl(text: string): string {
	const typed = text.trim();
	let url: URL;
	try {
		url = new URL(/^[a-z]+:\/\//i.test(typed) ? typed : `https://${typed}`);
	} catch {
		throw new Error('Enter your 2du address, like https://2du.hyp3.cafe.');
	}
	if (url.pathname === '/') url.pathname = '/mcp';
	url.search = url.hash = '';
	return url.href;
}

let nextId = 1;

async function rpc(
	host: ExtensionHost,
	conn: Connection,
	method: string,
	params: object = {}
): Promise<Record<string, unknown>> {
	if (!host.http) throw new Error(UPDATE_HOST);
	const res = await host.http.request({
		url: conn.url,
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Accept: 'application/json, text/event-stream',
			Authorization: `Bearer ${conn.key}`
		},
		body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params })
	});
	if (res.status === 401)
		throw new KeyError('2du doesn’t know this key. It may be revoked or expired.');
	let body: { result?: Record<string, unknown>; error?: string | { message?: string } };
	try {
		body = JSON.parse(res.body);
	} catch {
		throw new Error(`2du didn’t answer as expected (${res.status}). Check the address.`);
	}
	if (body.result) return body.result;
	const message = typeof body.error === 'string' ? body.error : body.error?.message;
	throw new Error(message || `2du answered with an error (${res.status}).`);
}

/** Runs one 2du tool and returns what it answered. */
export async function callTool<T = unknown>(
	host: ExtensionHost,
	conn: Connection,
	name: string,
	args: object = {}
): Promise<T> {
	const result = await rpc(host, conn, 'tools/call', { name, arguments: args });
	const text = (result.content as { text?: string }[] | undefined)?.[0]?.text ?? '';
	if (result.isError) throw new Error(text || '2du refused this.');
	return JSON.parse(text) as T;
}

/** Checks address and key, and that the key and the server can do what the extension needs. */
export async function checkConnection(host: ExtensionHost, conn: Connection): Promise<void> {
	const { tools } = await rpc(host, conn, 'tools/list');
	const names = new Set((tools as { name: string }[] | undefined)?.map((t) => t.name));
	if (names.has('start_focus')) return;
	throw new Error(
		names.has('update_task')
			? 'This 2du server is too old. Update it, then connect again.'
			: 'This key can’t change things. Create a “Read & write” key in 2du.'
	);
}

export async function loadConnection(host: ExtensionHost): Promise<Connection | null> {
	const saved = await host.state.load<{ url?: string }>();
	const key = await host.secrets?.get(KEY_SECRET);
	return key ? { url: saved?.url || DEFAULT_URL, key } : null;
}

export async function saveConnection(host: ExtensionHost, conn: Connection | null): Promise<void> {
	if (!host.secrets) throw new Error(UPDATE_HOST);
	await host.secrets.set(KEY_SECRET, conn?.key ?? null);
	await host.state.save(conn && { url: conn.url });
}
