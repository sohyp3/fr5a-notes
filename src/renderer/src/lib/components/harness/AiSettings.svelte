<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { getAppState } from '../../stores/app.svelte';
	import { platform } from '../../platform';
	import { getAiSettings } from '../../harness/config.svelte';
	import { chatCompletion } from '../../harness/openai';
	import { exaOptions, webSearch } from '../../harness/web';
	import { loadSkillTree, type Skill } from '../../harness/skills';
	import { getHarness } from '../../harness/harness.svelte';
	import { syncErrorMessage } from '../../sync';
	import {
		isBuiltinProvider,
		DEFAULT_EXA_SEARCH,
		EXA_CATEGORIES,
		EXA_SEARCH_TYPES,
		KEY_URLS,
		DEEPSEEK,
		OPENCODE,
		OPENCODE_GO_URL,
		OPENCODE_KEY_URL,
		OPENROUTER,
		OTHER_API_NAMES,
		SEARCH_KINDS,
		currentBaseUrl,
		isOpenRouter,
		isOpencode,
		type ModelInfo,
		type ProviderProfile,
		type SearchKind,
		type ExaSearchOptions
	} from '../../harness/types';
	import Icon from '../Icon.svelte';
	import UsagePanel from './UsagePanel.svelte';
	import { buildFolderTree, type FolderNode } from '../../folders';
	import { folderPrivacy } from '../../harness/privacy';
	import { cleanChatsFolder } from '../../../../../shared/paths';
	import { reducedMotion } from '../../portal';
	import { catalogModel, catalogPrice, opencodeModelApi } from '../../harness/prices';
	import { formatTokens } from '../../harness/usage';

	/** Which of the AI's settings to show; they are on different pages. */
	let { part }: { part: 'models' | 'search' | 'more' } = $props();

	const app = getAppState();
	const ai = getAiSettings();
	const cfg = $derived(ai.config);

	/** Starting points; every field stays editable. */
	const PRESETS: { label: string; p: Partial<ProviderProfile> }[] = [
		{ label: 'Custom', p: {} },
		{
			label: 'OpenCode (pay as you go)',
			p: {
				name: OPENCODE.name,
				baseUrl: OPENCODE.baseUrl,
				model: 'kimi-k2.6',
				local: false,
				contextTokens: OPENCODE.contextTokens
			}
		},
		{
			label: 'OpenCode Go (subscription)',
			p: {
				name: 'OpenCode Go',
				baseUrl: OPENCODE_GO_URL,
				model: 'kimi-k2.6',
				local: false,
				contextTokens: OPENCODE.contextTokens
			}
		},
		{
			label: 'DeepSeek',
			p: {
				name: 'DeepSeek',
				baseUrl: 'https://api.deepseek.com/v1',
				model: DEEPSEEK.model,
				local: false
			}
		},
		{
			label: 'OpenRouter',
			p: {
				name: OPENROUTER.name,
				baseUrl: OPENROUTER.baseUrl,
				model: OPENROUTER.model,
				local: false,
				contextTokens: OPENROUTER.contextTokens
			}
		},
		{
			label: 'Ollama (local / VPN)',
			p: { name: 'Ollama', baseUrl: 'http://localhost:11434/v1', model: 'qwen3:8b', local: true }
		},
		{
			label: 'llama.cpp server',
			p: { name: 'llama.cpp', baseUrl: 'http://localhost:8080/v1', model: 'local', local: true }
		}
	];

	/** Prices are edited as text: empty = no price. */
	type Draft = ProviderProfile & {
		apiKey: string;
		hasKey: boolean;
		priceIn: string;
		priceOut: string;
	};
	let draft = $state<Draft | null>(null);
	let usageOpen = $state(false);
	/** The one provider row showing its key + model fields. */
	let expanded = $state<string | null>(null);
	// --- hidden from cloud AI: folder tree + single notes ---------------------
	type PrivacyRow = { path: string; name: string; depth: number; count: number };
	function flattenTree(nodes: FolderNode[], depth: number, out: PrivacyRow[]): PrivacyRow[] {
		for (const n of nodes) {
			out.push({ path: n.path, name: n.name, depth, count: n.count });
			flattenTree(n.children, depth + 1, out);
		}
		return out;
	}
	const privacyRows = $derived(
		flattenTree(buildFolderTree(app.notes, app.folders), 1, [
			{ path: '', name: 'Everything', depth: 0, count: app.notes.length }
		])
	);
	const hiddenCount = $derived(app.notes.filter((n) => app.hiddenFromAi(n)).length);
	/** Notes hidden on their own (`<!-- ai: local -->`), not through a folder. */
	const singles = $derived(
		app.notes.filter((n) => n.aiLocal && !folderPrivacy(dirOf(n.id), cfg.localOnlyFolders))
	);
	function dirOf(id: string): string {
		return id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : '';
	}
	let testing = $state(false);
	let message = $state<{ kind: 'ok' | 'error'; text: string } | null>(null);

	let searchKey = $state('');
	let hasSearchKey = $state(false);
	let searchMsg = $state<{ kind: 'ok' | 'error'; text: string } | null>(null);
	const exa = $derived(cfg.search?.kind === 'exa' ? exaOptions(cfg.search) : null);

	// --- skills: own files + packs cloned from git into .fr5a/skills/<name> ---
	let skills = $state.raw<Skill[]>([]);
	let packUrl = $state('');
	let installing = $state(false);
	let packMsg = $state<{ kind: 'ok' | 'error'; text: string } | null>(null);

	async function loadSkills(): Promise<void> {
		skills = await loadSkillTree({
			list: (rel) => platform.listMeta(rel),
			read: (rel) => platform.readMeta(rel)
		});
	}

	async function installPack(): Promise<void> {
		if (!platform.syncAddRepo) return;
		const url = packUrl.trim();
		const name =
			(url.split(/[/:]/).pop() ?? '').replace(/\.git$/, '').replace(/[^\w.-]/g, '') || 'pack';
		installing = true;
		packMsg = null;
		const res = await platform.syncAddRepo(`.fr5a/skills/${name}`, url, '');
		installing = false;
		if (!res.ok) packMsg = { kind: 'error', text: syncErrorMessage(res.error) };
		else {
			packUrl = '';
			await loadSkills();
			await getHarness().loadSkills();
			packMsg = { kind: 'ok', text: `Installed ${name}. Sync pulls its updates (never pushes).` };
		}
	}

	// Per provider: the key being typed, model list loading (saved keys: `ai.keys`).
	let keyInput = $state<Record<string, string>>({});
	let loadingModels = $state<Record<string, boolean>>({});

	async function refreshModels(id: string): Promise<void> {
		loadingModels[id] = true;
		await ai.fetchModels(id);
		loadingModels[id] = false;
	}

	async function saveKey(id: string): Promise<void> {
		const key = keyInput[id]?.trim();
		if (!key) return;
		await ai.setApiKey(id, key);
		keyInput[id] = '';
		await refreshModels(id);
	}

	/** OpenCode and OpenRouter list their models without a key. */
	const listsWithoutKey = (p: ProviderProfile) => isOpencode(p.baseUrl) || isOpenRouter(p.baseUrl);
	const canList = (p: ProviderProfile) => !!ai.keys[p.id] || p.local || listsWithoutKey(p);

	function toggle(p: ProviderProfile): void {
		expanded = expanded === p.id ? null : p.id;
		// Keyless lists (OpenRouter's is big) load once the provider is opened.
		if (expanded && canList(p) && !ai.models[p.id] && !loadingModels[p.id])
			void refreshModels(p.id);
	}

	onMount(async () => {
		await ai.load();
		await ai.checkKeys();
		void ai.loadPrices();
		await refreshSearchKey();
		// Fetch model lists for providers that can answer (key saved, or local).
		await Promise.all(
			cfg.providers.map(async (p) => {
				if ((ai.keys[p.id] || p.local) && !ai.models[p.id]) await refreshModels(p.id);
			})
		);
		await loadSkills();
	});

	// --- all models of a provider, starred ones offered in the AI pane --------

	let modelQuery = $state<Record<string, string>>({});

	/** Default first, then starred models, then by id; filtered by name or id. */
	function modelRows(p: ProviderProfile, listed: ModelInfo[], query: string): ModelInfo[] {
		// Starred models the list no longer has stay, so they can be unstarred.
		const gone = cfg.favorites
			.filter((f) => f.provider === p.id && !listed.some((m) => m.id === f.model))
			.map((f) => ai.modelInfo(p.id, f.model));
		const q = query.trim().toLowerCase();
		const rank = (m: ModelInfo) => (m.id === p.model ? 0 : ai.isFavorite(p.id, m.id) ? 1 : 2);
		return [...gone, ...listed]
			.filter((m) => !q || m.id.toLowerCase().includes(q) || m.name?.toLowerCase().includes(q))
			.sort((a, b) => rank(a) - rank(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	}

	/** "kimi-k2.6 · 262k context · $0.95 in · $4 out", what's known of it. */
	function modelMeta(m: ModelInfo): string {
		return [
			m.name ? m.id : '',
			m.context ? `${formatTokens(m.context)} context` : '',
			m.price ? priceText(m.price.input, m.price.output) : '',
			m.tools === false ? 'no tools' : '',
			m.api ? OTHER_API_NAMES[m.api] : ''
		]
			.filter(Boolean)
			.join(' · ');
	}

	function blank(): Draft {
		return {
			id: crypto.randomUUID().slice(0, 8),
			name: '',
			baseUrl: '',
			model: '',
			local: false,
			tools: true,
			contextTokens: 32000,
			apiKey: '',
			hasKey: false,
			priceIn: '',
			priceOut: ''
		};
	}

	async function edit(p: ProviderProfile | null): Promise<void> {
		message = null;
		draft = p
			? {
					...p,
					apiKey: '',
					hasKey: !!ai.keys[p.id],
					priceIn: p.price ? String(p.price.input) : '',
					priceOut: p.price ? String(p.price.output) : ''
				}
			: blank();
		// It opens below the provider list: on a tablet that's off screen.
		await tick();
		formEl?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
	}

	let formEl = $state<HTMLDivElement>();
	/** models.dev's price for the provider being edited, used while its own fields are empty. */
	const draftAuto = $derived(draft ? catalogPrice(ai.prices, draft.baseUrl, draft.model) : null);

	/** "$0.15 in · $0.60 out" per 1M tokens, or "Free". */
	function priceText(input: number, output: number): string {
		return input || output ? `$${input} in · $${output} out` : 'Free';
	}

	/** The price line under a provider: what a run costs, and where that comes from. */
	function priceLine(p: ProviderProfile): string {
		const source = ai.priceSource(p);
		const price = ai.priced(p.id, p.model)?.price;
		if (source === 'local') return 'Free: runs on your hardware';
		if (price && source === 'own') return `${priceText(price.input, price.output)} (set by you)`;
		if (price && source === 'listed') return `${priceText(price.input, price.output)} (${p.name})`;
		if (price) return `${priceText(price.input, price.output)} (models.dev)`;
		return isOpenRouter(p.baseUrl)
			? 'Reported by OpenRouter with each reply'
			: 'Unknown: models.dev doesn’t list this model. Edit… to set one.';
	}

	function preset(e: Event): void {
		const p = PRESETS[Number((e.currentTarget as HTMLSelectElement).value)];
		if (draft && p) Object.assign(draft, p.p);
	}

	function profileOf(d: Draft): ProviderProfile {
		const price = (v: string) => Math.max(0, Number(v.trim().replace(',', '.')) || 0);
		const priced = !d.local && (d.priceIn.trim() || d.priceOut.trim());
		return {
			id: d.id,
			name: d.name.trim() || d.model || 'Provider',
			baseUrl: currentBaseUrl(d.baseUrl.trim()),
			model: d.model.trim(),
			local: d.local,
			tools: d.tools,
			contextTokens: Math.max(2048, Number(d.contextTokens) || 32000),
			...(priced ? { price: { input: price(d.priceIn), output: price(d.priceOut) } } : {})
		};
	}

	async function save(): Promise<void> {
		if (!draft) return;
		if (!draft.baseUrl.trim() || !draft.model.trim()) {
			message = { kind: 'error', text: 'Base URL and model are required.' };
			return;
		}
		const id = draft.id;
		if (draft.apiKey.trim()) await ai.setApiKey(id, draft.apiKey.trim());
		ai.saveProvider(profileOf(draft));
		draft = null;
		void refreshModels(id);
	}

	async function test(): Promise<void> {
		if (!draft) return;
		testing = true;
		message = null;
		try {
			const key = draft.apiKey.trim() || (await ai.apiKey(draft.id));
			const profile = profileOf(draft);
			const api =
				catalogModel(ai.prices, profile.baseUrl, profile.model)?.api ??
				opencodeModelApi(profile.baseUrl, profile.model);
			const res = await chatCompletion(platform, {
				profile: { ...profile, tools: false, ...(api ? { api } : {}) },
				apiKey: key,
				messages: [{ role: 'user', content: 'Reply with just: OK' }]
			});
			message = { kind: 'ok', text: `Connected — “${res.content.trim().slice(0, 60)}”` };
		} catch (err) {
			message = { kind: 'error', text: err instanceof Error ? err.message : String(err) };
		} finally {
			testing = false;
		}
	}

	async function refreshSearchKey(): Promise<void> {
		hasSearchKey = !!(await ai.searchKey(cfg.search?.kind));
	}

	function setSearchKind(kind: SearchKind | ''): void {
		ai.update({
			search: kind
				? {
						kind,
						baseUrl: cfg.search?.baseUrl ?? '',
						...(kind === 'exa' ? { exa: cfg.search?.exa ?? DEFAULT_EXA_SEARCH } : {})
					}
				: null
		});
		searchKey = '';
		searchMsg = null;
		void refreshSearchKey();
	}

	function updateExa(patch: Partial<ExaSearchOptions>): void {
		if (cfg.search?.kind !== 'exa') return;
		ai.update({ search: { ...cfg.search, exa: { ...exaOptions(cfg.search), ...patch } } });
	}

	function domains(value: string): string[] {
		return [
			...new Set(
				value
					.split(/[\s,]+/)
					.map((v) => v.trim())
					.filter(Boolean)
			)
		].slice(0, 1200);
	}

	/** Saved on Enter, on leaving the field, and before a test — not only via the button. */
	async function saveSearchKey(): Promise<void> {
		const kind = cfg.search?.kind;
		const key = searchKey.trim();
		if (!kind || !key) return;
		searchKey = '';
		await ai.setSearchKey(kind, key);
		hasSearchKey = true;
		searchMsg = { kind: 'ok', text: 'Key saved.' };
	}

	async function testSearch(): Promise<void> {
		if (!cfg.search) return;
		await saveSearchKey();
		searchMsg = null;
		try {
			const r = await webSearch(
				platform,
				cfg.search,
				await ai.searchKey(cfg.search.kind),
				'fr5a markdown',
				3
			);
			searchMsg = { kind: 'ok', text: `${r.length} results — ${r[0]?.title ?? ''}` };
		} catch (err) {
			searchMsg = { kind: 'error', text: err instanceof Error ? err.message : String(err) };
		}
	}
</script>

{#if part === 'models'}
	<section class="group">
		<h3>Providers</h3>
		<p class="lead">The selected provider is the default; each AI tab can switch.</p>
		<div class="providers" role="radiogroup" aria-label="Default provider">
			{#each cfg.providers as p (p.id)}
				{@const open = expanded === p.id}
				{@const starred = cfg.favorites.filter((f) => f.provider === p.id).length}
				<div class={['provider', { open, 'is-default': cfg.defaultProvider === p.id }]}>
					<div class="phead">
						<label class="pick">
							<input
								type="radio"
								name="default-provider"
								checked={cfg.defaultProvider === p.id}
								onchange={() => ai.update({ defaultProvider: p.id })}
							/>
							<span class="pname">
								<span class="name">{p.name}</span>
								<span class="desc">{p.model || 'no model'}</span>
							</span>
						</label>
						<span class="badges">
							{#if starred}<span class="badge" title="Extra models in the chat picker"
									>{starred} {starred === 1 ? 'shortcut' : 'shortcuts'}</span
								>{/if}
							{#if p.local}<span class="badge">local</span>{/if}
							{#if !p.local && !ai.keys[p.id]}<span class="badge warn">no key</span>{/if}
						</span>
						<button
							class="btn icon"
							aria-expanded={open}
							aria-label="{open ? 'Hide' : 'Show'} {p.name} details"
							onclick={() => toggle(p)}
						>
							<span class={['chev', { open }]}><Icon name="chevron" size={15} /></span>
						</button>
					</div>
					{#if open}
						{@const models = ai.modelList(p.id)}
						{@const picks = ai.suggested(p)}
						<div class="pbody">
							<label class="field" for="key-{p.id}">
								<span class="small">API key</span>
								<div class="inline">
									<input
										id="key-{p.id}"
										type="password"
										autocomplete="off"
										bind:value={keyInput[p.id]}
										placeholder={ai.keys[p.id]
											? '•••••• saved'
											: p.local
												? 'optional'
												: 'paste your key'}
									/>
									<button
										class="btn"
										disabled={!keyInput[p.id]?.trim()}
										onclick={() => saveKey(p.id)}>Save</button
									>
								</div>
								{#if KEY_URLS[p.id]}
									<span class="desc"
										>Get one at <a href={KEY_URLS[p.id]} target="_blank" rel="noreferrer"
											>{KEY_URLS[p.id].replace(/^https:\/\//, '')}</a
										></span
									>
								{/if}
							</label>
							<label class="field" for="model-{p.id}">
								<span class="small">Model</span>
								<div class="inline">
									<select
										id="model-{p.id}"
										value={p.model}
										onchange={(e) =>
											ai.setModel(p.id, (e.currentTarget as HTMLSelectElement).value)}
									>
										{#if !models.some((m) => m.id === p.model)}<option value={p.model}
												>{p.model}</option
											>{/if}
										{#each models as m (m.id)}<option value={m.id}>{m.id}</option>{/each}
									</select>
									<button
										class="btn icon"
										title="Reload the model list"
										aria-label="Reload models for {p.name}"
										disabled={loadingModels[p.id]}
										onclick={() => refreshModels(p.id)}
										><span class={{ spin: loadingModels[p.id] }}
											><Icon name="retry" size={15} /></span
										></button
									>
								</div>
								<span class="desc"
									>{ai.modelErrors[p.id]
										? `Couldn't list models: ${ai.modelErrors[p.id]}`
										: models.length
											? `${models.length} models. The default for new chats.`
											: canList(p)
												? 'Loading models…'
												: 'Save a key to list models'}</span
								>
							</label>
							{#if picks.length}
								<div class="field">
									<span class="small">Suggested</span>
									<div class="picks" role="radiogroup" aria-label="Suggested {p.name} models">
										{#each picks as s (s.level)}
											<button
												class={['pick', { on: s.model === p.model }]}
												role="radio"
												aria-checked={s.model === p.model}
												onclick={() => ai.setModel(p.id, s.model)}
											>
												<span class="level">{s.level}</span>
												<span class="desc"
													>{modelMeta({ ...ai.modelInfo(p.id, s.model), name: s.model })}</span
												>
											</button>
										{/each}
									</div>
								</div>
							{/if}
							{#if models.length || starred}
								{@const rows = modelRows(p, models, modelQuery[p.id] ?? '')}
								<div class="field all-models">
									<div class="mhead">
										<span class="small">All models</span>
										<span class="desc"
											>Your default is always in the chat picker. Star any extra models you use
											often.</span
										>
									</div>
									<input
										type="search"
										autocomplete="off"
										aria-label="Filter {p.name} models"
										placeholder="Filter {models.length} models"
										bind:value={modelQuery[p.id]}
									/>
									<div class="models" role="group" aria-label="{p.name} models">
										{#each rows as m (m.id)}
											{@const fav = ai.isFavorite(p.id, m.id)}
											<div class={['mrow', { on: fav }]}>
												<span class="mname">
													<span class="mid">{m.name ?? m.id}</span>
													{#if modelMeta(m)}<span class="desc">{modelMeta(m)}</span>{/if}
												</span>
												{#if m.id === p.model}
													<span class="badge">default</span>
													<span class="shortcut">Always in picker</span>
												{:else}
													<button
														class="shortcut-action"
														aria-pressed={fav}
														aria-label="{m.name ?? m.id}: {fav
															? 'remove'
															: 'add'} chat picker shortcut"
														title={fav
															? 'Remove shortcut from the chat picker'
															: 'Add shortcut to the chat picker'}
														onclick={() => ai.toggleFavorite(p.id, m.id)}
													>
														<Icon name="star" size={15} />
														<span>{fav ? 'In picker' : 'Add'}</span>
													</button>
												{/if}
											</div>
										{:else}
											<p class="desc pad">No model matches.</p>
										{/each}
									</div>
								</div>
							{/if}
							<div class="field">
								<span class="small">Price per 1M tokens</span>
								<span class="desc">{priceLine(p)}</span>
							</div>
							<div class="actions">
								<span class="desc url">{p.baseUrl}</span>
								<button class="btn" onclick={() => edit(p)}>Edit…</button>
								{#if !isBuiltinProvider(p.id)}
									<button class="btn danger" onclick={() => ai.removeProvider(p.id)}>Remove</button>
								{/if}
							</div>
						</div>
					{/if}
				</div>
			{/each}
		</div>

		{#if draft}
			<div class="form" bind:this={formEl}>
				<label class="field">
					<span class="name">Start from</span>
					<select onchange={preset}>
						{#each PRESETS as pr, i (pr.label)}<option value={i}>{pr.label}</option>{/each}
					</select>
				</label>
				<label class="field"
					><span class="name">Name</span><input
						bind:value={draft.name}
						placeholder="DeepSeek"
					/></label
				>
				<label class="field">
					<span class="name">Base URL</span>
					<input
						type="url"
						inputmode="url"
						autocomplete="off"
						bind:value={draft.baseUrl}
						placeholder="https://api.example.com/v1"
					/>
					<span class="desc"
						>Any OpenAI-compatible endpoint, incl. a model on your server over VPN.</span
					>
				</label>
				<label class="field"
					><span class="name">Model</span><input
						autocomplete="off"
						bind:value={draft.model}
						placeholder="model name"
					/></label
				>
				<label class="field">
					<span class="name">API key</span>
					<input
						type="password"
						autocomplete="off"
						bind:value={draft.apiKey}
						placeholder={draft.hasKey
							? '•••••• saved (leave blank to keep)'
							: 'optional for local servers'}
					/>
					<span class="desc"
						>Stored encrypted (OS keyring / Android Keystore), never in your notes or sync.</span
					>
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={draft.local} />
					<span
						><span class="name">Runs on my hardware (local)</span>
						{#if isOpencode(draft.baseUrl)}
							<span class="desc"
								>OpenCode needs a key from
								<a href={OPENCODE_KEY_URL} target="_blank" rel="noreferrer">opencode.ai/console</a>;
								its free models only answer inside the OpenCode app.</span
							>
						{/if}<span class="desc"
							>localhost, your LAN or VPN. Local providers may read notes hidden from cloud AI.</span
						></span
					>
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={draft.tools} />
					<span
						><span class="name">Tool calling</span><span class="desc"
							>Questions, note reading/writing and web search. Turn off for models that don't
							support tools.</span
						></span
					>
				</label>
				<label class="field"
					><span class="name">Context window (tokens)</span><input
						type="number"
						min="2048"
						step="1024"
						bind:value={draft.contextTokens}
					/></label
				>
				{#if !draft.local}
					<div class="field">
						<span class="name">Price per 1M tokens (USD, optional)</span>
						<div class="prices">
							<label
								><span class="small">Input</span><input
									class="num"
									inputmode="decimal"
									bind:value={draft.priceIn}
									placeholder={draftAuto ? String(draftAuto.input) : '0.27'}
								/></label
							>
							<label
								><span class="small">Output</span><input
									class="num"
									inputmode="decimal"
									bind:value={draft.priceOut}
									placeholder={draftAuto ? String(draftAuto.output) : '1.10'}
								/></label
							>
						</div>
						<span class="desc"
							>Empty: models.dev's price for the model{draftAuto
								? ` (${priceText(draftAuto.input, draftAuto.output)})`
								: ', when it lists one'}. Shows what each chat costs. Not needed for OpenRouter,
							which reports the cost itself. Local providers are free.</span
						>
					</div>
				{/if}
				{#if message}<p class={['msg', { error: message.kind === 'error' }]}>{message.text}</p>{/if}
				<div class="actions">
					<button class="btn" onclick={() => (draft = null)}>Cancel</button>
					<button class="btn" disabled={testing || !draft.baseUrl} onclick={test}
						>{testing ? 'Testing…' : 'Test'}</button
					>
					<button class="btn primary" onclick={save}>Save</button>
				</div>
			</div>
		{:else}
			<button class="btn add" onclick={() => edit(null)}>
				<Icon name="plus" size={15} /> Add provider…
			</button>
		{/if}
	</section>

	<section class="group">
		<h3>Usage</h3>
		<div class="row">
			<div class="label">
				<span class="name">What your chats cost</span>
				<span class="desc">Today, this month and all time, per model and per chat.</span>
			</div>
			<button class="btn" onclick={() => (usageOpen = true)}>Open…</button>
		</div>
	</section>
	{#if usageOpen}<UsagePanel onclose={() => (usageOpen = false)} />{/if}
{:else if part === 'search'}
	<section class="group" id="web-search">
		<h3>Web search</h3>
		<p class="lead">
			Lets the AI look things up (<code>web_search</code> + <code>fetch_url</code>): ask it to
			search, or run <code>/sources</code> or <code>/fact-check</code>. Only the search query and
			the pages it reads leave the device.
		</p>
		<div class="search-kinds" role="radiogroup" aria-label="Web search provider">
			<button
				class={['kind', { on: !cfg.search }]}
				role="radio"
				aria-checked={!cfg.search}
				onclick={() => setSearchKind('')}
			>
				<span class="name">Off</span><span class="desc">No web access</span>
			</button>
			{#each SEARCH_KINDS as k (k.kind)}
				<button
					class={['kind', { on: cfg.search?.kind === k.kind }]}
					role="radio"
					aria-checked={cfg.search?.kind === k.kind}
					onclick={() => setSearchKind(k.kind)}
				>
					<span class="name">{k.label}</span><span class="desc">{k.hint}</span>
				</button>
			{/each}
		</div>
		{#if cfg.search}
			<div class="search-cfg">
				{#if cfg.search.kind === 'searxng'}
					<label class="field">
						<span class="small">SearXNG URL</span>
						<input
							type="url"
							value={cfg.search.baseUrl}
							placeholder="https://search.example.com"
							onchange={(e) =>
								ai.update({
									search: {
										kind: 'searxng',
										baseUrl: (e.currentTarget as HTMLInputElement).value.trim()
									}
								})}
						/>
						<span class="desc"
							>Needs <code>json</code> enabled in the instance's <code>search.formats</code>.</span
						>
					</label>
				{:else if cfg.search.kind !== 'duckduckgo'}
					<label class="field">
						<span class="small">API key</span>
						<div class="inline">
							<input
								type="password"
								autocomplete="off"
								bind:value={searchKey}
								placeholder={hasSearchKey ? '•••••• saved' : 'API key'}
								onchange={saveSearchKey}
								onkeydown={(e) => e.key === 'Enter' && saveSearchKey()}
							/>
							<button class="btn" disabled={!searchKey.trim()} onclick={saveSearchKey}>Save</button>
						</div>
					</label>
				{/if}
				{#if cfg.search.kind === 'exa' && exa}
					<div class="exa-config">
						<p class="exa-title">Exa search</p>
						<div class="exa-grid">
							<label class="field">
								<span class="small">Search mode</span>
								<select
									value={exa.type}
									onchange={(e) =>
										updateExa({
											type: (e.currentTarget as HTMLSelectElement).value as ExaSearchOptions['type']
										})}
								>
									{#each EXA_SEARCH_TYPES as type (type)}
										<option value={type}>{type}</option>
									{/each}
								</select>
								<span class="desc"
									>Instant is quickest; deep modes trade time and cost for research.</span
								>
							</label>
							<label class="field">
								<span class="small">Data category</span>
								<input
									list="exa-categories"
									value={exa.category}
									placeholder="Any"
									onchange={(e) => updateExa({ category: e.currentTarget.value.trim() })}
								/>
								<datalist id="exa-categories">
									{#each EXA_CATEGORIES.filter(Boolean) as category (category)}
										<option value={category}></option>
									{/each}
								</datalist>
								<span class="desc"
									>Company, people, news, publications, financial reports—or a custom hint.</span
								>
							</label>
							<label class="field">
								<span class="small">Results</span>
								<input
									type="number"
									min="1"
									max="100"
									value={exa.numResults}
									onchange={(e) =>
										updateExa({
											numResults: Math.max(1, Math.min(Number(e.currentTarget.value), 100))
										})}
								/>
							</label>
							<label class="field">
								<span class="small">Result content</span>
								<select
									value={exa.content}
									onchange={(e) =>
										updateExa({ content: e.currentTarget.value as ExaSearchOptions['content'] })}
								>
									<option value="highlights">Relevant highlights</option>
									<option value="text">Page text</option>
									<option value="summary">AI summary</option>
								</select>
							</label>
							{#if exa.content !== 'summary'}
								<label class="field">
									<span class="small">Characters per result</span>
									<input
										type="number"
										min="1"
										max="1000000"
										value={exa.maxCharacters}
										onchange={(e) =>
											updateExa({
												maxCharacters: Math.max(
													1,
													Math.min(Number(e.currentTarget.value), 1_000_000)
												)
											})}
									/>
								</label>
							{/if}
							<label class="field">
								<span class="small">Content freshness (hours)</span>
								<input
									type="number"
									min="-1"
									max="720"
									value={exa.maxAgeHours ?? ''}
									placeholder="automatic"
									onchange={(e) =>
										updateExa({
											maxAgeHours:
												e.currentTarget.value === ''
													? null
													: Math.max(-1, Math.min(Number(e.currentTarget.value), 720))
										})}
								/>
								<span class="desc"
									>Blank: automatic · 0: fetch fresh · -1: cache only · up to 720.</span
								>
							</label>
							<label class="field wide">
								<span class="small">Only these domains</span>
								<input
									value={exa.includeDomains.join(', ')}
									placeholder="example.com, *.example.org/docs"
									onchange={(e) => updateExa({ includeDomains: domains(e.currentTarget.value) })}
								/>
							</label>
							<label class="field wide">
								<span class="small">Exclude domains</span>
								<input
									value={exa.excludeDomains.join(', ')}
									placeholder="pinterest.com, example.net"
									disabled={exa.category === 'company' || exa.category === 'people'}
									onchange={(e) => updateExa({ excludeDomains: domains(e.currentTarget.value) })}
								/>
								{#if exa.category === 'company' || exa.category === 'people'}
									<span class="desc"
										>Exa does not support this filter for company or people searches.</span
									>
								{/if}
							</label>
							<label class="field">
								<span class="small">Published after</span>
								<input
									type="date"
									value={exa.startPublishedDate}
									disabled={exa.category === 'company' || exa.category === 'people'}
									onchange={(e) => updateExa({ startPublishedDate: e.currentTarget.value })}
								/>
							</label>
							<label class="field">
								<span class="small">Published before</span>
								<input
									type="date"
									value={exa.endPublishedDate}
									disabled={exa.category === 'company' || exa.category === 'people'}
									onchange={(e) => updateExa({ endPublishedDate: e.currentTarget.value })}
								/>
							</label>
							<label class="field">
								<span class="small">Result country</span>
								<input
									maxlength="2"
									value={exa.userLocation}
									placeholder="US"
									onchange={(e) => updateExa({ userLocation: e.currentTarget.value.toUpperCase() })}
								/>
								<span class="desc">Optional two-letter country code.</span>
							</label>
						</div>
						<label class="check">
							<input
								type="checkbox"
								checked={exa.moderation}
								onchange={(e) => updateExa({ moderation: e.currentTarget.checked })}
							/>
							<span
								><span class="name">Content moderation</span><span class="desc"
									>Ask Exa to filter unsafe search results.</span
								></span
							>
						</label>
					</div>
				{/if}
				<div class="actions start">
					<button class="btn" onclick={testSearch}>Test search</button>
					{#if searchMsg}<p class={['msg', { error: searchMsg.kind === 'error' }]}>
							{searchMsg.text}
						</p>{/if}
				</div>
			</div>
		{/if}
	</section>
{:else}
	<section class="group">
		<h3>Hidden from cloud AI</h3>
		<p class="lead">
			Cloud providers never receive these notes — not as context, not through tools. Providers that
			run on your hardware can read everything.
		</p>
		<p class="psum" role="status">
			<Icon name="shield" size={14} stroke={2} />
			<span
				><strong>{hiddenCount}</strong> of {app.notes.length}
				{app.notes.length === 1 ? 'note' : 'notes'} hidden{cfg.localOnlyFolders.length ||
				singles.length
					? ` · ${cfg.localOnlyFolders.length} ${cfg.localOnlyFolders.length === 1 ? 'folder' : 'folders'}, ${singles.length} single ${singles.length === 1 ? 'note' : 'notes'}`
					: ''}</span
			>
		</p>

		<div class="ptree" role="group" aria-label="Folders hidden from cloud AI">
			{#each privacyRows as r (r.path)}
				{@const state = folderPrivacy(r.path, cfg.localOnlyFolders)}
				<label
					class={['prow', { on: !!state }]}
					style:padding-inline-start="{10 + r.depth * 16}px"
					title={state?.via === 'parent'
						? `Hidden because “${state.folder || 'Everything'}” is hidden`
						: undefined}
				>
					<input
						type="checkbox"
						checked={!!state}
						disabled={state?.via === 'parent'}
						onchange={(e) => {
							// The store's refresh re-checks it once the notes are encrypted.
							e.currentTarget.checked = !!state;
							void (state ? app.unhideFolderFromAi(r.path) : app.hideFolderFromAi(r.path));
						}}
					/>
					<Icon name={r.path ? 'folder' : 'note'} size={14} />
					<span class="pname">{r.name}</span>
					<span class="pcount">{r.count}</span>
					{#if state}
						<span class={['pstate', { inherited: state.via === 'parent' }]}
							>{state.via === 'self' ? 'Hidden' : 'Hidden via parent'}</span
						>
					{/if}
				</label>
			{/each}
		</div>

		<div class="singles">
			<span class="small">Single notes</span>
			{#each singles as n (n.id)}
				<div class="single">
					<span class="label">
						<span class="sname">{n.title}</span>
						<span class="desc">{n.id}</span>
					</span>
					<button class="btn" onclick={() => app.unhideFromAi(n.id)}
						>{n.encrypted ? 'Let AI read (stays encrypted)' : 'Let AI read'}</button
					>
				</div>
			{:else}
				<p class="desc">
					None. Hide one note from its menu (⋯ or long-press → Hide from AI); it adds
					<code>&lt;!-- ai: local --&gt;</code> to the file and encrypts it.
				</p>
			{/each}
		</div>
	</section>

	<section class="group">
		<h3>Skills</h3>
		<p class="lead">
			Markdown prompts in <code>.fr5a/skills/</code> — edit or add your own. Packs from git (incl.
			Claude-style <code>name/SKILL.md</code> folders) install into
			<code>.fr5a/skills/&lt;repo&gt;</code>.
		</p>
		<div class="skills">
			{#each skills as sk (sk.name)}
				<span class="skill" title={sk.source}>/{sk.name}</span>
			{:else}
				<span class="desc">No skills yet (built-ins appear the first time the AI pane opens).</span>
			{/each}
		</div>
		{#if platform.syncAddRepo}
			<div class="inline pack">
				<input
					type="url"
					inputmode="url"
					autocomplete="off"
					bind:value={packUrl}
					placeholder="https://github.com/someone/skills.git"
				/>
				<button class="btn" disabled={installing || !packUrl.trim()} onclick={installPack}
					>{installing ? 'Installing…' : 'Install pack'}</button
				>
			</div>
		{/if}
		{#if packMsg}<p class={['msg', { error: packMsg.kind === 'error' }]}>{packMsg.text}</p>{/if}
	</section>

	<section class="group">
		<h3>Limits</h3>
		<div class="row">
			<label class="label" for="chats-folder">
				<span class="name">Saved chats folder</span>
				<span class="desc"
					>Where ⋯ → Save to notes puts a chat (it syncs with your notes). The default, .fr5a/chats,
					lists them under AI chats in the sidebar, apart from your notes. Empty = top level.</span
				>
			</label>
			<input
				id="chats-folder"
				class="text"
				type="text"
				spellcheck="false"
				autocomplete="off"
				autocapitalize="off"
				value={cfg.chatsFolder ?? ''}
				placeholder="top level"
				onchange={(e) =>
					ai.update({ chatsFolder: cleanChatsFolder((e.currentTarget as HTMLInputElement).value) })}
			/>
		</div>
		<div class="row">
			<label class="label" for="max-steps">
				<span class="name">Max steps per run</span>
				<span class="desc">Each tool call costs a model round-trip.</span>
			</label>
			<input
				id="max-steps"
				class="num"
				type="number"
				min="1"
				max="40"
				value={cfg.maxSteps}
				onchange={(e) =>
					ai.update({
						maxSteps: Math.min(
							40,
							Math.max(1, Number((e.currentTarget as HTMLInputElement).value) || 8)
						)
					})}
			/>
		</div>
	</section>
{/if}

<style>
	.group {
		margin-bottom: 28px;
	}
	.group h3 {
		font-size: 13px;
		font-weight: 600;
		color: var(--text-muted);
		margin: 0 0 4px;
	}
	.lead {
		margin: 0 0 10px;
		font-size: 12.5px;
		line-height: 1.5;
		color: var(--text-muted);
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 10px 2px;
	}
	.label,
	.field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}
	.name {
		font-size: 14px;
		font-weight: 500;
		color: var(--text-strong);
	}
	.desc {
		font-size: 12px;
		line-height: 1.45;
		color: var(--text-muted);
		overflow-wrap: anywhere;
	}
	.small {
		font-size: 12px;
		font-weight: 500;
		color: var(--text-muted);
	}

	/* --- suggested models --------------------------------------------------- */
	.picks {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.pick {
		flex: 1 1 150px;
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-height: var(--tap);
		padding: 8px 12px;
		border-radius: var(--btn-radius);
		background: var(--bg-hover);
		text-align: start;
		transition:
			background var(--dur-fast) ease,
			transform var(--dur-fast) ease;
	}
	.pick .level {
		font-size: 13px;
		font-weight: 500;
		color: var(--text-strong);
	}
	.pick.on {
		box-shadow: inset 0 0 0 2px var(--accent);
	}
	.pick:active {
		transform: scale(var(--press-wide));
	}
	.pick:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 2px;
	}
	@media (hover: hover) {
		.pick:hover {
			background: var(--bg-active);
		}
	}

	/* --- providers --------------------------------------------------------- */
	.providers {
		display: flex;
		flex-direction: column;
		border-radius: 12px;
		background: var(--bg-list);
		overflow: hidden;
	}
	.provider + .provider {
		box-shadow: inset 0 1px 0 var(--bg-hover);
	}
	.phead {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 52px;
		padding: 4px 6px 4px 12px;
	}
	.pick {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 12px;
		cursor: pointer;
	}
	.pick input {
		flex: 0 0 auto;
		width: 18px;
		height: 18px;
		accent-color: var(--accent);
	}
	.pname {
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.pname .desc {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.badges {
		display: flex;
		gap: 4px;
	}
	.badge {
		padding: 1px 7px;
		border-radius: 999px;
		background: var(--accent-soft);
		font-size: 10.5px;
		color: var(--text);
		white-space: nowrap;
	}
	.badge.warn {
		background: rgba(220, 120, 40, 0.16);
	}
	.chev {
		display: grid;
		transition: transform var(--dur-pane) var(--ease-out);
	}
	.chev.open {
		transform: rotate(90deg);
	}
	.pbody {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		gap: 12px;
		padding: 4px 14px 14px 42px;
	}
	:global(.settings.phone) .pbody {
		padding-left: 14px;
	}
	.pbody .actions {
		grid-column: 1 / -1;
	}
	.url {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.add {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		margin-top: 10px;
	}
	.form {
		display: flex;
		flex-direction: column;
		gap: 12px;
		margin-top: 10px;
		padding: 14px;
		border-radius: 12px;
		background: var(--bg-list);
	}
	.all-models {
		grid-column: 1 / -1;
	}
	.mhead {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 2px 10px;
	}
	.models {
		display: flex;
		flex-direction: column;
		max-height: 320px;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 4px;
		border-radius: 10px;
		background: var(--bg-secondary);
	}
	.mrow {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 36px;
		padding: 4px 8px;
		border-radius: 7px;
		color: var(--text-main);
	}
	.mrow:hover {
		background: var(--bg-hover);
	}
	.shortcut-action {
		flex: 0 0 auto;
		display: inline-flex;
		align-items: center;
		gap: 5px;
		min-height: 32px;
		padding: 0 7px;
		border-radius: 7px;
		color: var(--text-faint);
		font-size: 11.5px;
	}
	.shortcut-action:hover {
		background: var(--bg-active);
		color: var(--text-main);
	}
	.shortcut-action :global(.icon) {
		color: var(--text-faint);
	}
	.mrow.on .shortcut-action {
		color: var(--accent-ink);
	}
	.mrow.on .shortcut-action :global(.icon) {
		color: var(--accent-ink);
		fill: currentColor;
	}
	:global(html[data-touch]) .mrow {
		min-height: 44px;
	}
	:global(html[data-touch]) .shortcut-action {
		min-height: 44px;
	}
	.mname {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.mid {
		font-size: 13px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.mname .desc {
		font-size: 11.5px;
	}
	.shortcut {
		flex: 0 0 auto;
		color: var(--text-faint);
		font-size: 11.5px;
	}
	.models .pad {
		margin: 0;
		padding: 8px;
	}

	/* --- web search -------------------------------------------------------- */
	.search-kinds {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
		gap: 6px;
	}
	.kind {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 1px;
		min-height: 52px;
		padding: 8px 12px;
		border-radius: 10px;
		background: var(--bg-list);
		box-shadow: inset 0 0 0 1px var(--bg-hover);
		text-align: start;
		transition:
			box-shadow var(--dur-fast) ease,
			background var(--dur-fast) ease;
	}
	.kind:hover {
		background: var(--bg-hover);
	}
	.kind.on {
		background: var(--accent-soft);
		box-shadow: inset 0 0 0 1.5px var(--accent);
	}
	.search-cfg {
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin-top: 12px;
	}
	.exa-config {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 14px;
		border-radius: 12px;
		background: var(--bg-list);
	}
	.exa-title {
		margin: 0;
		font-size: 13px;
		font-weight: 600;
		color: var(--text-muted);
	}
	.exa-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
		gap: 12px;
	}
	.exa-grid .wide {
		grid-column: span 2;
	}
	:global(.settings.phone) .exa-grid .wide {
		grid-column: auto;
	}

	/* --- shared controls --------------------------------------------------- */
	input:not([type='checkbox']):not([type='radio']),
	select {
		font: inherit;
		font-size: 13.5px;
		min-height: 34px;
		padding: 0 10px;
		border-radius: 8px;
		border: 1px solid var(--bg-hover);
		background: var(--bg-secondary);
		color: var(--text-main);
	}
	:global(html[data-touch]) input:not([type='checkbox']):not([type='radio']),
	:global(html[data-touch]) select {
		min-height: 44px;
		font-size: 16px;
	}
	input:focus,
	select:focus {
		outline: 2px solid var(--focus-ring);
		outline-offset: -1px;
	}
	.num {
		width: 80px;
	}
	.prices {
		display: flex;
		gap: 12px;
	}
	.prices label {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.check {
		display: flex;
		gap: 10px;
		align-items: flex-start;
	}
	.check > span {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.check input {
		margin-top: 3px;
		accent-color: var(--accent);
	}

	/* --- hidden from cloud AI -------------------------------------------- */
	.psum {
		display: flex;
		align-items: center;
		gap: 7px;
		margin: 0 0 8px;
		font-size: 13px;
		color: var(--text-muted);
	}
	.psum :global(.icon) {
		color: var(--accent-ink);
	}
	.psum strong {
		color: var(--text-strong);
	}
	.ptree {
		display: flex;
		flex-direction: column;
		max-height: 300px;
		overflow-y: auto;
		padding: 4px;
		border-radius: 10px;
		background: var(--bg-list);
	}
	.prow {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 32px;
		padding-inline-end: 8px;
		border-radius: 7px;
		font-size: 13px;
		cursor: pointer;
	}
	.prow:hover {
		background: var(--bg-hover);
	}
	.prow :global(.icon) {
		color: var(--text-muted);
	}
	.prow.on :global(.icon) {
		color: var(--accent-ink);
	}
	.prow input {
		accent-color: var(--accent);
		margin: 0;
	}
	.prow input:disabled {
		opacity: 0.55;
	}
	:global(html[data-touch]) .prow {
		min-height: 44px;
		font-size: 15px;
	}
	.pname {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.pcount {
		font-size: 11px;
		color: var(--text-faint);
		font-variant-numeric: tabular-nums;
	}
	.pstate {
		flex: 0 0 auto;
		padding: 1px 8px;
		border-radius: 999px;
		background: var(--accent-soft);
		color: var(--accent-ink);
		font-size: 11px;
		font-weight: 600;
	}
	.pstate.inherited {
		background: var(--bg-hover);
		color: var(--text-muted);
		font-weight: 500;
	}
	.singles {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin-top: 14px;
	}
	.single {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 6px 2px;
	}
	.sname {
		font-size: 13.5px;
		font-weight: 500;
		color: var(--text-strong);
	}
	.text {
		width: 180px;
		min-width: 0;
	}
	.actions {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 8px;
		flex-wrap: wrap;
	}
	.actions.start {
		justify-content: flex-start;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: var(--btn-h-dense);
		padding: 0 14px;
		border-radius: var(--btn-radius);
		background: var(--bg-hover);
		color: var(--text-main);
		font-size: 13px;
		font-weight: 500;
		transition:
			background var(--dur-fast) ease,
			transform var(--dur-fast) ease;
	}
	:global(html[data-touch]) .btn {
		min-height: var(--tap);
	}
	:global(html[data-touch]) .btn.icon {
		min-width: 44px;
	}
	.btn:hover {
		background: var(--bg-active);
	}
	.btn:active:not(:disabled) {
		transform: scale(var(--press));
	}
	.btn.primary {
		background: var(--accent);
		color: var(--on-accent);
	}
	.btn.danger {
		color: var(--danger);
	}
	.btn:disabled {
		opacity: 0.5;
	}
	.btn.icon {
		padding: 0 9px;
		background: none;
	}
	.btn.icon:hover {
		background: var(--bg-hover);
	}
	.spin {
		display: grid;
		animation: spin var(--dur-spin) linear infinite;
	}
	.msg {
		margin: 0;
		font-size: 13px;
		color: var(--text-muted);
		overflow-wrap: anywhere;
	}
	.msg.error {
		color: var(--danger);
	}
	.skills {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
	}
	.skill {
		padding: 2px 9px;
		border-radius: 999px;
		background: var(--accent-soft);
		font-family: var(--font-mono);
		font-size: 11.5px;
	}
	.pack {
		margin-top: 10px;
	}
	a {
		color: var(--accent-ink);
	}
	.inline select {
		flex: 1;
		min-width: 0;
	}
	.inline {
		display: flex;
		gap: 8px;
	}
	.inline input {
		flex: 1;
		min-width: 0;
	}
	code {
		font-family: var(--font-mono);
		font-size: 11.5px;
		/* `<!--` must not become an arrow ligature. */
		font-variant-ligatures: none;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
