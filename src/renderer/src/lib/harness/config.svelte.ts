import { suggestedFor, withoutRetired, type SuggestedModel } from './suggested';
import { extensions } from '../extensions/registry';
import { platform } from '../platform';
import { remapPath } from '../../../../shared/paths';
import {
	CATALOG_URL,
	catalogModel,
	catalogPrice,
	endpointKey,
	opencodeModelApi,
	pickPrices,
	pricesStale,
	type PriceCache
} from './prices';
import type { Priced } from './usage';
import {
	BUILTIN_PROVIDERS,
	DEFAULT_AI_CONFIG,
	LEGACY_SEARCH_KEY_NAME,
	SEARCH_KINDS,
	currentBaseUrl,
	isOpenRouter,
	providerKeyName,
	searchKeyName,
	type AiConfig,
	type FavoriteModel,
	type ModelInfo,
	type ProviderProfile,
	type SearchKind
} from './types';

/**
 * AI settings shared by Settings → Chat & AI and the harness pane. Persisted under
 * the `ai` state key; API keys go to platform secrets, never into this object.
 */
class AiSettings {
	config = $state<AiConfig>({ ...DEFAULT_AI_CONFIG });
	loaded = $state(false);
	private loading: Promise<void> | null = null;

	load(): Promise<void> {
		return (this.loading ??= (async () => {
			const [stored, models] = await Promise.all([
				platform.getState<Partial<AiConfig>>('ai'),
				platform.getState<Record<string, ModelInfo[]>>('aiModels')
			]);
			if (models) this.models = models;
			if (stored) {
				// OpenCode's endpoints moved with its v2 console (`/zen/…` → `/inference/…`).
				let moved = false;
				const providers = (stored.providers ?? []).map((p) => {
					const baseUrl = currentBaseUrl(p.baseUrl);
					if (baseUrl === p.baseUrl) return p;
					moved = true;
					return { ...p, baseUrl, ...(p.name === 'OpenCode Zen' ? { name: 'OpenCode' } : {}) };
				});
				// Built-ins always exist (older configs may predate one), in front; an
				// OpenRouter added by hand before it was built in stands in for it.
				const missing = BUILTIN_PROVIDERS.filter(
					(b) =>
						!providers.some(
							(p) => p.id === b.id || (isOpenRouter(b.baseUrl) && isOpenRouter(p.baseUrl))
						)
				);
				const config = { ...DEFAULT_AI_CONFIG, ...stored, providers: [...missing, ...providers] };
				this.config = withoutRetired(config);
				if (moved || this.config !== config)
					void platform.setState('ai', $state.snapshot(this.config));
			}
			await this.checkKeys();
			this.loaded = true;
		})());
	}

	/** Providers with an API key saved on this device. */
	keys = $state<Record<string, boolean>>({});

	async checkKeys(): Promise<void> {
		const found = await Promise.all(
			this.config.providers.map(async (p) => [p.id, !!(await this.apiKey(p.id))] as const)
		);
		this.keys = Object.fromEntries(found);
	}

	/** Set up and ready to answer: runs locally or has a key. */
	usable(p: ProviderProfile): boolean {
		return p.local || !!this.keys[p.id] || !!extensions.adapter(p.id)?.ownsAuthentication;
	}

	// --- prices: the profile's own, else models.dev's for the model --------------

	prices = $state.raw<PriceCache | null>(null);
	private pricesTried = 0;

	/**
	 * Fill the price cache (and model details) for the cloud providers. Fetches
	 * models.dev once, for every cloud provider set up (key or not, so adding a
	 * key later fetches nothing), and again only for a provider added since; a
	 * failed fetch is retried after a few minutes.
	 */
	async loadPrices(): Promise<void> {
		this.prices ??= await platform.getState<PriceCache>('aiPrices');
		const wanted = this.config.providers.filter((p) => !p.local).map((p) => endpointKey(p.baseUrl));
		if (!pricesStale(this.prices, wanted) || Date.now() - this.pricesTried < 10 * 60_000) return;
		this.pricesTried = Date.now();
		try {
			const res = await platform.httpFetch({ url: CATALOG_URL, timeoutMs: 30_000 });
			if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
			this.prices = pickPrices(JSON.parse(res.body), wanted);
			void platform.setState('aiPrices', this.prices);
		} catch (err) {
			console.warn('[ai] model prices unavailable', err);
		}
	}

	/** How a run on `providerId` / `model` is priced (see usage.ts `priceTokens`). */
	priced(providerId: string, model?: string): Priced | undefined {
		const p = this.config.providers.find((x) => x.id === providerId);
		if (!p || p.local || p.price) return p;
		const auto = this.modelInfo(p.id, model || p.model).price;
		return auto ? { price: auto } : p;
	}

	/** Where `priced` gets its price: set by you, the provider's model list, models.dev, local (free), or none. */
	priceSource(p: ProviderProfile): 'local' | 'own' | 'listed' | 'catalog' | null {
		if (p.local) return 'local';
		if (p.price) return 'own';
		if (this.listed(p.id, p.model)?.price) return 'listed';
		return catalogPrice(this.prices, p.baseUrl, p.model) ? 'catalog' : null;
	}

	/**
	 * Models per provider, from its `/models` endpoint: fetched once and kept in
	 * the `aiModels` state key (OpenRouter's list is 770 KB); Reload in
	 * Settings → Chat & AI, a new key or an edited provider fetch it again.
	 */
	models = $state.raw<Record<string, ModelInfo[]>>({});
	modelErrors = $state<Record<string, string>>({});
	/** `models` by id, per provider. */
	private modelIndex = $derived(
		Object.fromEntries(
			Object.entries(this.models).map(([id, list]) => [
				id,
				Object.fromEntries(list.map((m) => [m.id, m]))
			])
		)
	);

	private listed(providerId: string, model: string): ModelInfo | undefined {
		const byId = this.modelIndex[providerId];
		return byId && Object.prototype.hasOwnProperty.call(byId, model) ? byId[model] : undefined;
	}

	/** Models to start with at this provider: those it still lists, or models.dev does. */
	suggested(p: ProviderProfile): SuggestedModel[] {
		return suggestedFor(p.baseUrl).filter((s) =>
			this.models[p.id] ? this.listed(p.id, s.model) : catalogModel(this.prices, p.baseUrl, s.model)
		);
	}

	private saveModels(models: Record<string, ModelInfo[]>): void {
		this.models = models;
		void platform.setState('aiModels', models);
	}

	async fetchModels(id: string): Promise<void> {
		const p = this.config.providers.find((x) => x.id === id);
		if (!p) return;
		try {
			// Loaded on demand: the rest of the app reads this config without the client.
			const { listModels } = await import('./openai');
			const list = await listModels(platform, p, await this.apiKey(id));
			this.saveModels({ ...this.models, [id]: list });
			const { [id]: _drop, ...rest } = this.modelErrors;
			void _drop;
			this.modelErrors = rest;
		} catch (err) {
			this.modelErrors = {
				...this.modelErrors,
				[id]: err instanceof Error ? err.message : String(err)
			};
		}
	}

	setModel(id: string, model: string): void {
		const p = this.config.providers.find((x) => x.id === id);
		if (p && model) this.saveProvider({ ...p, model });
	}

	/** What the provider's list and models.dev say about one model (the list wins). */
	modelInfo(providerId: string, model: string): ModelInfo {
		const p = this.config.providers.find((x) => x.id === providerId);
		const known = p ? catalogModel(this.prices, p.baseUrl, model) : null;
		const fallbackApi = p ? opencodeModelApi(p.baseUrl, model) : undefined;
		return {
			...(fallbackApi ? { api: fallbackApi } : {}),
			...known,
			...this.listed(providerId, model),
			id: model
		};
	}

	/** Every model the provider lists, with what's known about each. */
	modelList(providerId: string): ModelInfo[] {
		return (this.models[providerId] ?? []).map((m) => this.modelInfo(providerId, m.id));
	}

	/**
	 * The profile as a run uses it, on `model` (null: its own): the API the
	 * model is served over and its reply limit; for another model than the
	 * profile's, also its context window when smaller than the profile's
	 * budget, and no tools when it's known not to take them.
	 */
	withModel(p: ProviderProfile, model: string | null | undefined): ProviderProfile {
		const m = model || p.model;
		const info = this.modelInfo(p.id, m);
		const run = {
			...p,
			...(info.api ? { api: info.api } : {}),
			...(info.output ? { maxOutput: info.output } : {})
		};
		if (m === p.model) return run;
		return {
			...run,
			model: m,
			contextTokens: info.context ? Math.min(info.context, p.contextTokens) : p.contextTokens,
			tools: p.tools && info.tools !== false
		};
	}

	// --- favorites: models starred in Settings, offered in the AI pane ----------

	/** Plain strings: read per model row, without walking the config's proxy. */
	private favoriteKeys = $derived(this.config.favorites.map((f) => `${f.provider}|${f.model}`));

	isFavorite(providerId: string, model: string): boolean {
		return this.favoriteKeys.includes(`${providerId}|${model}`);
	}

	toggleFavorite(providerId: string, model: string): void {
		const on = this.isFavorite(providerId, model);
		const rest = this.config.favorites.filter(
			(f) => !(f.provider === providerId && f.model === model)
		);
		const favorites: FavoriteModel[] = on ? rest : [...rest, { provider: providerId, model }];
		this.update({ favorites });
	}

	/** New chats start on the model last picked or sent with. */
	rememberModel(provider: string, model: string | null): void {
		const last = this.config.lastModel;
		if (last?.provider !== provider || last.model !== model)
			this.update({ lastModel: { provider, model } });
	}

	update(patch: Partial<AiConfig>): void {
		this.config = { ...this.config, ...patch };
		void platform.setState('ai', $state.snapshot(this.config));
	}

	/** Hide folder `dir` (and everything below it) from cloud AI, or stop hiding it. */
	setFolderHidden(dir: string, hidden: boolean): void {
		const rest = this.config.localOnlyFolders.filter((f) => f !== dir);
		this.update({ localOnlyFolders: (hidden ? [...rest, dir] : rest).sort() });
	}

	/** A folder moved / was renamed: its privacy goes with it. */
	async folderMoved(from: string, to: string): Promise<void> {
		await this.load();
		const cur = this.config.localOnlyFolders;
		const next = cur.map((f) => remapPath(f, from, to) ?? f);
		if (next.some((f, i) => f !== cur[i]))
			this.update({ localOnlyFolders: next.filter((f, i) => next.indexOf(f) === i).sort() });
	}

	provider(id: string | null | undefined): ProviderProfile | null {
		const all = this.config.providers;
		return (
			all.find((p) => p.id === id) ??
			all.find((p) => p.id === this.config.defaultProvider) ??
			all[0] ??
			null
		);
	}

	saveProvider(p: ProviderProfile): void {
		const rest = this.config.providers.filter((x) => x.id !== p.id);
		const providers = [...rest, p];
		const idx = this.config.providers.findIndex((x) => x.id === p.id);
		if (idx !== -1) providers.splice(idx, 0, providers.pop()!);
		this.update({ providers, defaultProvider: this.config.defaultProvider ?? p.id });
	}

	removeProvider(id: string): void {
		const providers = this.config.providers.filter((p) => p.id !== id);
		this.update({
			providers,
			favorites: this.config.favorites.filter((f) => f.provider !== id),
			defaultProvider:
				this.config.defaultProvider === id
					? (providers[0]?.id ?? null)
					: this.config.defaultProvider
		});
		void platform.setSecret(providerKeyName(id), null);
		const { [id]: _gone, ...keys } = this.keys;
		void _gone;
		this.keys = keys;
		if (this.models[id]) {
			const { [id]: _list, ...models } = this.models;
			void _list;
			this.saveModels(models);
		}
	}

	apiKey(providerId: string): Promise<string | null> {
		return platform.getSecret(providerKeyName(providerId));
	}

	async setApiKey(providerId: string, key: string | null): Promise<void> {
		await platform.setSecret(providerKeyName(providerId), key);
		this.keys = { ...this.keys, [providerId]: !!key };
		if (key) void this.loadPrices();
	}

	/** The key for a search provider (DuckDuckGo / SearXNG need none). */
	async searchKey(kind: SearchKind | undefined): Promise<string | null> {
		if (!SEARCH_KINDS.find((k) => k.kind === kind)?.needsKey) return null;
		const key = await platform.getSecret(searchKeyName(kind!));
		// The legacy key was Brave's or Tavily's; never hand it to a provider added since.
		if (key !== null || (kind !== 'brave' && kind !== 'tavily')) return key;
		return platform.getSecret(LEGACY_SEARCH_KEY_NAME);
	}

	async setSearchKey(kind: SearchKind, key: string | null): Promise<void> {
		await platform.setSecret(searchKeyName(kind), key);
		// The old shared key would otherwise come back as the fallback.
		if (!key) await platform.setSecret(LEGACY_SEARCH_KEY_NAME, null);
	}
}

let instance: AiSettings | null = null;

export function getAiSettings(): AiSettings {
	return (instance ??= new AiSettings());
}

export type { AiSettings };
