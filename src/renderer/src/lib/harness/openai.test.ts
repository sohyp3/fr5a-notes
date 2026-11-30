import { describe, expect, it } from 'vitest';
import { chatCompletion, createAccumulator, completionsUrl, listModels } from './openai';
import { OPENCODE, currentBaseUrl, type Http, type ProviderProfile } from './types';

const profile: ProviderProfile = {
	id: 'p',
	name: 'Test',
	baseUrl: 'http://x/v1/',
	model: 'm',
	local: true,
	tools: true,
	contextTokens: 8000
};

const sse = (...events: unknown[]) =>
	events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join('');

describe('completionsUrl', () => {
	it('appends the path once', () => {
		expect(completionsUrl('http://x/v1/')).toBe('http://x/v1/chat/completions');
		expect(completionsUrl('http://x/v1/chat/completions')).toBe('http://x/v1/chat/completions');
	});
});

describe('chatCompletion', () => {
	it('streams text deltas and merges tool-call fragments', async () => {
		const body = sse(
			{ choices: [{ delta: { content: 'Hel' } }] },
			{ choices: [{ delta: { content: 'lo' } }] },
			{
				choices: [
					{
						delta: {
							tool_calls: [{ index: 0, id: 'c1', function: { name: 'read_', arguments: '{"id"' } }]
						}
					}
				]
			},
			{
				choices: [
					{ delta: { tool_calls: [{ index: 0, function: { name: 'note', arguments: ':"a"}' } }] } }
				]
			},
			{ choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
			'[DONE]'
		);
		const deltas: string[] = [];
		const http: Http = {
			httpFetch: async () => ({ status: 200, headers: {}, body: '' }),
			httpStream: async (_id, _req, onChunk) => {
				for (let i = 0; i < body.length; i += 7) onChunk(body.slice(i, i + 7));
				return { status: 200, headers: {}, body: '' };
			}
		};
		const r = await chatCompletion(http, {
			profile,
			apiKey: 'k',
			messages: [{ role: 'user', content: 'hi' }],
			onDelta: (t) => deltas.push(t)
		});
		expect(deltas.join('')).toBe('Hello');
		expect(r.content).toBe('Hello');
		expect(r.toolCalls).toEqual([{ id: 'c1', name: 'read_note', arguments: '{"id":"a"}' }]);
		expect(r.finishReason).toBe('tool_calls');
	});

	it('parses a buffered SSE body or a plain JSON completion (no streaming)', async () => {
		const buffered: Http = {
			httpFetch: async () => ({
				status: 200,
				headers: {},
				body: sse({ choices: [{ delta: { content: 'ok' } }] }, '[DONE]')
			})
		};
		expect((await chatCompletion(buffered, { profile, apiKey: null, messages: [] })).content).toBe(
			'ok'
		);
		const json: Http = {
			httpFetch: async () => ({
				status: 200,
				headers: {},
				body: JSON.stringify({
					choices: [{ message: { content: 'whole' }, finish_reason: 'stop' }]
				})
			})
		};
		expect((await chatCompletion(json, { profile, apiKey: null, messages: [] })).content).toBe(
			'whole'
		);
	});

	it('surfaces the provider error message', async () => {
		const http: Http = {
			httpFetch: async () => ({
				status: 401,
				headers: {},
				body: JSON.stringify({ error: { message: 'bad key' } })
			})
		};
		await expect(chatCompletion(http, { profile, apiKey: 'x', messages: [] })).rejects.toThrow(
			'401: bad key'
		);
	});
});

describe('listModels', () => {
	it('lists chat models with the key, dropping embeddings / audio / images', async () => {
		let seen: { url: string; headers?: Record<string, string> } | null = null;
		const http: Http = {
			httpFetch: async (req) => {
				seen = req;
				return {
					status: 200,
					headers: {},
					body: JSON.stringify({
						data: [
							{ id: 'gpt-4o' },
							{ id: 'text-embedding-3-small' },
							{ id: 'whisper-1' },
							{ id: 'big-pickle' }
						]
					})
				};
			}
		};
		expect(await listModels(http, { baseUrl: 'https://x/v1/' }, 'k')).toEqual([
			{ id: 'big-pickle' },
			{ id: 'gpt-4o' }
		]);
		expect(seen).toMatchObject({
			url: 'https://x/v1/models',
			headers: { Authorization: 'Bearer k' }
		});
	});

	it("keeps what OpenRouter's list says: name, context, tools, price per 1M tokens", async () => {
		const http: Http = {
			httpFetch: async () => ({
				status: 200,
				headers: {},
				body: JSON.stringify({
					data: [
						{
							id: 'deepseek/deepseek-chat',
							name: 'DeepSeek: DeepSeek V3',
							context_length: 163840,
							pricing: { prompt: '0.00000032', completion: '0.00000089' },
							supported_parameters: ['max_tokens', 'tools', 'tool_choice']
						},
						// Price varies with the routed model: none.
						{
							id: 'openrouter/auto',
							name: 'Auto Router',
							pricing: { prompt: '-1', completion: '-1' }
						},
						{ id: 'sao10k/l3-lunaris-8b', supported_parameters: ['max_tokens'] },
						{ id: 'deepseek/deepseek-chat', name: 'duplicate' }
					]
				})
			})
		};
		expect(await listModels(http, { baseUrl: 'https://openrouter.ai/api/v1' }, null)).toEqual([
			{
				id: 'deepseek/deepseek-chat',
				name: 'DeepSeek: DeepSeek V3',
				context: 163840,
				tools: true,
				price: { input: 0.32, output: 0.89 }
			},
			{ id: 'openrouter/auto', name: 'Auto Router' },
			{ id: 'sao10k/l3-lunaris-8b', tools: false }
		]);
	});
});

describe('OpenCode', () => {
	it('moves the endpoints of before its v2 console to the current ones', () => {
		expect(currentBaseUrl('https://opencode.ai/zen/v1')).toBe('https://opencode.ai/inference/v1');
		expect(currentBaseUrl('https://opencode.ai/zen/go/v1/')).toBe(
			'https://opencode.ai/inference/go/v1/'
		);
		expect(currentBaseUrl('https://opencode.ai/inference/v1')).toBe(
			'https://opencode.ai/inference/v1'
		);
		expect(currentBaseUrl('https://example.com/zen/v1')).toBe('https://example.com/zen/v1');
		expect(OPENCODE.baseUrl).toBe('https://opencode.ai/inference/v1');
	});

	it('sends the chat id and the client name to OpenCode only', async () => {
		const seen: Record<string, string>[] = [];
		const http: Http = {
			httpFetch: async (req) => {
				seen.push(req.headers ?? {});
				return { status: 200, headers: {}, body: sse({ choices: [{ delta: { content: 'ok' } }] }) };
			}
		};
		const req = { apiKey: 'k', messages: [], session: 'fr5a-abc', client: 'fr5a/1.0.0' };
		await chatCompletion(http, {
			...req,
			profile: { ...profile, baseUrl: 'https://opencode.ai/inference/go/v1' }
		});
		await chatCompletion(http, {
			...req,
			profile: { ...profile, baseUrl: 'https://api.deepseek.com/v1' }
		});
		expect(seen[0]).toMatchObject({
			'x-opencode-session': 'fr5a-abc',
			'User-Agent': 'fr5a/1.0.0',
			Authorization: 'Bearer k'
		});
		expect(seen[1]).not.toHaveProperty('x-opencode-session');
		expect(seen[1]).not.toHaveProperty('User-Agent');
	});
});

describe('chatCompletion usage', () => {
	it('asks for usage and reads it from the last chunk (cost from OpenRouter)', async () => {
		const sent: Record<string, unknown>[] = [];
		const http: Http = {
			httpFetch: async (req) => {
				sent.push(JSON.parse(req.body!));
				return {
					status: 200,
					headers: {},
					body: sse(
						{ choices: [{ delta: { content: 'hi' } }] },
						{ choices: [], usage: { prompt_tokens: 120, completion_tokens: 8, cost: 0.0003 } },
						'[DONE]'
					)
				};
			}
		};
		const r = await chatCompletion(http, {
			profile: { ...profile, baseUrl: 'https://openrouter.ai/api/v1' },
			apiKey: 'k',
			messages: []
		});
		expect(r.usage).toEqual({ input: 120, output: 8, cost: 0.0003 });
		expect(sent[0].stream_options).toEqual({ include_usage: true });
		expect(sent[0].usage).toEqual({ include: true });
	});

	it('has no usage when the provider sends none, and drops stream_options if refused', async () => {
		const sent: Record<string, unknown>[] = [];
		const http: Http = {
			httpFetch: async (req) => {
				const body = JSON.parse(req.body!);
				sent.push(body);
				if (body.stream_options)
					return {
						status: 400,
						headers: {},
						body: '{"error":{"message":"Unknown field stream_options"}}'
					};
				return { status: 200, headers: {}, body: sse({ choices: [{ delta: { content: 'ok' } }] }) };
			}
		};
		const p = { ...profile, baseUrl: 'http://strict/v1' };
		const r = await chatCompletion(http, { profile: p, apiKey: null, messages: [] });
		expect(r.content).toBe('ok');
		expect(r.usage).toBeNull();
		expect(sent.map((b) => 'stream_options' in b)).toEqual([true, false]);
		// Remembered: the next request goes straight without it.
		await chatCompletion(http, { profile: p, apiKey: null, messages: [] });
		expect(sent.map((b) => 'stream_options' in b)).toEqual([true, false, false]);
		expect('usage' in sent[1]).toBe(false);
	});
});

describe('reasoning deltas', () => {
	it('streams reasoning_content / reasoning apart from the reply', () => {
		const text: string[] = [];
		const thought: string[] = [];
		const acc = createAccumulator(
			(t) => text.push(t),
			(t) => thought.push(t)
		);
		acc.push(JSON.stringify({ choices: [{ delta: { reasoning_content: 'Let me ' } }] }));
		acc.push(JSON.stringify({ choices: [{ delta: { reasoning: 'think.' } }] }));
		acc.push(JSON.stringify({ choices: [{ delta: { content: 'Hi' }, finish_reason: 'stop' }] }));
		expect(thought.join('')).toBe('Let me think.');
		expect(text.join('')).toBe('Hi');
		expect(acc.result().content).toBe('Hi');
	});
});
