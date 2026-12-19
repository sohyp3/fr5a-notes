import { describe, expect, it } from 'vitest';
import { suggestedFor, withoutRetired } from './suggested';
import { BUILTIN_PROVIDERS, DEFAULT_AI_CONFIG, DEEPSEEK, OPENAI, OPENROUTER } from './types';

describe('suggestedFor', () => {
	it('has a few for each built-in provider, by address, and none for others', () => {
		for (const p of BUILTIN_PROVIDERS) {
			const levels = suggestedFor(p.baseUrl).map((s) => s.level);
			expect(levels[0]).toBe('Fast');
			expect(levels.at(-1)).toBe('Best');
		}
		expect(suggestedFor(` ${OPENAI.baseUrl}/`)).toHaveLength(3);
		expect(suggestedFor('https://opencode.ai/zen/v1')).toHaveLength(3);
		expect(suggestedFor('http://localhost:11434/v1')).toEqual([]);
	});
});

describe('withoutRetired', () => {
	it('replaces only the old defaults, and only at their own provider', () => {
		const custom = { ...DEEPSEEK, id: 'mine', baseUrl: 'http://localhost:8080/v1' };
		const saved = {
			...DEFAULT_AI_CONFIG,
			providers: [
				{ ...DEEPSEEK, model: 'deepseek-chat', contextTokens: 9 },
				{ ...OPENAI, model: 'gpt-6.3-astra' },
				{ ...custom, model: 'deepseek-chat' }
			],
			lastModel: { provider: DEEPSEEK.id, model: 'deepseek-chat' }
		};
		const now = withoutRetired(saved);
		expect(now.providers.map((p) => p.model)).toEqual([
			DEEPSEEK.model,
			'gpt-6.3-astra',
			'deepseek-chat'
		]);
		expect(now.providers[0].contextTokens).toBe(9);
		expect(now.lastModel).toEqual({ provider: DEEPSEEK.id, model: DEEPSEEK.model });
	});

	it('leaves everything else as it is', () => {
		expect(withoutRetired(DEFAULT_AI_CONFIG)).toBe(DEFAULT_AI_CONFIG);
		const own = { ...DEFAULT_AI_CONFIG, lastModel: { provider: OPENROUTER.id, model: null } };
		expect(withoutRetired(own)).toBe(own);
	});
});
