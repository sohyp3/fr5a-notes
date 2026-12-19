import { currentBaseUrl, DEEPSEEK, OPENAI, OPENCODE, OPENROUTER, type AiConfig } from './types';

/** A model worth starting with. Checked against the providers' lists on 2026-12-19. */
export interface SuggestedModel {
	level: 'Fast' | 'Balanced' | 'Best';
	model: string;
}

const pick = (fast: string, balanced: string | null, best: string): SuggestedModel[] => [
	{ level: 'Fast', model: fast },
	...(balanced ? [{ level: 'Balanced' as const, model: balanced }] : []),
	{ level: 'Best', model: best }
];

/** OpenRouter's `~…-latest` names follow each maker's newest model by themselves. */
const SUGGESTED: Record<string, SuggestedModel[]> = {
	[OPENROUTER.baseUrl]: pick(
		'~deepseek/deepseek-flash-latest',
		'~anthropic/claude-sonnet-latest',
		'~openai/gpt-astra-latest'
	),
	[OPENAI.baseUrl]: pick('gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra'),
	[OPENCODE.baseUrl]: pick('deepseek-v4.1-flash', 'claude-sonnet-5-5', 'gpt-6.3-astra'),
	[DEEPSEEK.baseUrl]: pick('deepseek-flash', null, 'deepseek-v4-pro')
};

/** Defaults of earlier versions that are gone or on their way out, and what stands in for them. */
const RETIRED: Record<string, Record<string, string>> = {
	// Answers only inside OpenCode's own app.
	[OPENCODE.baseUrl]: { 'big-pickle': OPENCODE.model },
	[OPENAI.baseUrl]: { 'gpt-4o-mini': OPENAI.model },
	[DEEPSEEK.baseUrl]: { 'deepseek-chat': DEEPSEEK.model }
};

const at = (baseUrl: string) => currentBaseUrl(baseUrl.trim()).replace(/\/+$/, '');

export const suggestedFor = (baseUrl: string): SuggestedModel[] => SUGGESTED[at(baseUrl)] ?? [];

/** Saved settings with the retired defaults replaced; the same object when there is none. */
export function withoutRetired(config: AiConfig): AiConfig {
	const next = (baseUrl: string, model: string) => RETIRED[at(baseUrl)]?.[model] ?? model;
	const providers = config.providers.map((p) => {
		const model = next(p.baseUrl, p.model);
		return model === p.model ? p : { ...p, model };
	});
	const last = config.lastModel;
	const of = last?.model && config.providers.find((p) => p.id === last.provider);
	const lastModel = of ? { ...last, model: next(of.baseUrl, last.model!) } : last;
	if (lastModel?.model === last?.model && providers.every((p, i) => p === config.providers[i]))
		return config;
	return { ...config, providers, lastModel };
}
