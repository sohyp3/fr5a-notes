<script lang="ts">
	import { tick } from 'svelte';
	import { fade, fly, slide } from 'svelte/transition';
	import { online } from 'svelte/reactivity/window';
	import { getAppState } from '../../stores/app.svelte';
	import { getAiSettings } from '../../harness/config.svelte';
	import { getHarness, type Approval, type Entry } from '../../harness/harness.svelte';
	import { fromKey, mentionText, type Mention } from '../../harness/mentions';
	import { describeError } from '../../harness/errors';
	import { flattenTagTree } from '../../editor/TagSuggest';
	import {
		OPENCODE,
		OPENCODE_KEY_URL,
		SEARCH_KINDS,
		type ProviderProfile,
		type SearchProfile
	} from '../../harness/types';
	import { exaOptions } from '../../harness/web';
	import { reducedMotion } from '../../portal';
	import { ms } from '../../motion';
	import {
		formatTokens,
		formatUsd,
		recordCost,
		totalOf,
		usageLine,
		type UsageRecord
	} from '../../harness/usage';
	import Markdown from './Markdown.svelte';
	import UsagePanel from './UsagePanel.svelte';
	import QuestionPanel from './QuestionPanel.svelte';
	import ToolRow from './ToolRow.svelte';
	import Thinking from './Thinking.svelte';
	import DiffView from '../DiffView.svelte';
	import Icon from '../Icon.svelte';
	import ActionMenu, { type MenuItem } from '../ActionMenu.svelte';
	import EmptyState from '../EmptyState.svelte';
	import mascotSearch from '$lib/assets/fr5a-search.png';
	import mascotChat from '$lib/assets/fr5a-chat.png';
	import mascotOffline from '$lib/assets/fr5a-offline.png';

	const app = getAppState();
	const ai = getAiSettings();
	const h = getHarness();
	h.init();

	const tab = $derived(h.tab);
	const provider = $derived(tab ? h.providerFor(tab) : null);
	const skill = $derived(tab ? h.skill(tab.skill) : null);
	const ctx = $derived(tab ? h.context(tab) : null);
	const phone = $derived(app.layout === 'phone');

	const MODE_LABEL: Record<Approval['mode'], string> = {
		append: 'append',
		replace: 'replace',
		insert: 'insert',
		edit: 'edit',
		delete: 'delete',
		'create-map': 'Create map',
		'edit-map': 'Edit map',
		'delete-map': 'Delete map',
		'ext-action': 'Apply'
	};

	let inputEl: HTMLTextAreaElement | undefined = $state();
	let scroller: HTMLDivElement | undefined = $state();
	let historyOpen = $state(false);
	let confirmDelete = $state<string | null>(null);
	let toast = $state('');
	let toastTimer: ReturnType<typeof setTimeout> | null = null;
	let actMenu = $state<{ at: { x: number; y: number }; entry: Entry; last: boolean } | null>(null);
	let sessionBtn = $state<HTMLButtonElement | null>(null);
	let sessionMenu = $state<{ x: number; y: number } | null>(null);
	let saving = $state(false);
	let usageOpen = $state(false);

	// What this chat cost so far (records priced with today's prices when the provider didn't say).
	const priced = (id: string, model: string) => ai.priced(id, model);
	const chatTotal = $derived(totalOf(tab?.session.usage ?? [], priced));
	const chatCost = $derived(
		chatTotal.unpriced === chatTotal.runs
			? `${formatTokens(chatTotal.input + chatTotal.output)} tok`
			: `${formatUsd(chatTotal.cost)}${chatTotal.unpriced ? '+' : ''}`
	);
	const replyUsage = (u: UsageRecord) =>
		usageLine(u.input, u.output, recordCost(u, priced(u.provider, u.model)));

	// The default (OpenCode) and other cloud providers need a key; say so up front.
	const keyMissing = $derived(!!provider && ai.loaded && !ai.usable(provider));

	type Choice = { key: string; provider: ProviderProfile; model: string; level?: string };
	const choiceKey = (providerId: string, model: string) => `${providerId}|${model}`;
	/**
	 * The model picker, per provider: the suggested models, its default, extra ones starred
	 * in Settings → Chat & AI, and the model this chat already uses (to show it).
	 */
	const choices = $derived.by((): Choice[] => {
		const out: Choice[] = [];
		const add = (p: ProviderProfile, model: string, level?: string) => {
			const key = choiceKey(p.id, model);
			if (model && !out.some((c) => c.key === key)) out.push({ key, provider: p, model, level });
		};
		for (const p of ai.config.providers) {
			const current = p.id === provider?.id;
			if (!ai.usable(p) && !current) continue;
			if (ai.usable(p)) for (const s of ai.suggested(p)) add(p, s.model, s.level);
			add(p, p.model);
			if (current && provider) add(p, provider.model);
			for (const f of ai.config.favorites) if (f.provider === p.id) add(p, f.model);
		}
		return out;
	});

	function pickModel(key: string): void {
		const c = choices.find((x) => x.key === key);
		if (!c || !tab) return;
		tab.providerId = c.provider.id;
		// The provider's own model: follow it when it's changed in Settings.
		tab.model = c.model === c.provider.model ? null : c.model;
		ai.rememberModel(tab.providerId, tab.model);
	}

	/** Context details unfolded; a question or a change to review folds them to make room. */
	let ctxOpen = $derived.by(() => {
		void (tab?.question ?? tab?.approval);
		return false;
	});

	function flash(text: string): void {
		toast = text;
		if (toastTimer) clearTimeout(toastTimer);
		toastTimer = setTimeout(() => (toast = ''), 2200);
	}

	// --- web search toggle (global setting, surfaced here) -----------------------

	let lastSearch: SearchProfile | null = ai.config.search;
	const searchLabel = $derived(
		ai.config.search
			? (SEARCH_KINDS.find((k) => k.kind === ai.config.search?.kind)?.label ?? 'on')
			: null
	);
	const exa = $derived(ai.config.search?.kind === 'exa' ? exaOptions(ai.config.search) : null);
	const exaContent = $derived(
		exa
			? `${exa.content}${exa.content === 'summary' ? '' : ` · ${exa.maxCharacters.toLocaleString()} chars`}`
			: ''
	);
	const exaFreshness = $derived(
		exa?.maxAgeHours === null
			? 'Exa default'
			: exa?.maxAgeHours === -1
				? 'Cache only'
				: exa?.maxAgeHours === 0
					? 'Always fresh'
					: `${exa?.maxAgeHours}h cache`
	);
	const exaCategoryLimitsFilters = $derived(
		exa?.category === 'company' || exa?.category === 'people'
	);
	function toggleWeb(): void {
		if (ai.config.search) {
			lastSearch = ai.config.search;
			ai.update({ search: null });
			flash('Web search off');
		} else {
			// DuckDuckGo needs no key, so it works the moment it's switched on.
			ai.update({ search: lastSearch ?? { kind: 'duckduckgo', baseUrl: '' } });
			flash(`Web search on (${searchLabel ?? 'DuckDuckGo'})`);
		}
	}

	// --- / and @ suggestions ---------------------------------------------------

	type Suggestion = { label: string; hint: string; insert: string };

	const suggestions = $derived.by((): Suggestion[] => {
		const input = tab?.draft ?? '';
		const slash = /^\/([\w-]*)$/.exec(input);
		if (slash) {
			const q = slash[1].toLowerCase();
			return h.skills
				.filter((s) => s.name.startsWith(q))
				.map((s) => ({ label: `/${s.name}`, hint: s.description, insert: `/${s.name} ` }));
		}
		const at = /(?:^|\s)@([^\s"]*)$/.exec(input);
		if (at) {
			const raw = at[1];
			const head = input.slice(0, input.length - raw.length - 1);
			const insert = (m: Mention) => `${head}${mentionText(m)} `;
			// @#… → tags
			if (raw.startsWith('#')) {
				const q = raw.slice(1).toLowerCase();
				return flattenTagTree(app.tags)
					.filter((t) => t.toLowerCase().includes(q))
					.slice(0, 8)
					.map((t) => ({
						label: `#${t}`,
						hint: 'tag',
						insert: insert({ kind: 'tag', value: t })
					}));
			}
			const folders = (q: string, max: number) =>
				app.folders
					.filter((f) => f.toLowerCase().includes(q))
					.slice(0, max)
					.map((f) => ({
						label: `${f}/`,
						hint: `folder · ${app.aiNotes.filter((n) => n.id.startsWith(`${f}/`)).length} notes`,
						insert: insert({ kind: 'dir', value: f })
					}));
			// @/… → folders only (every note in one, recursive)
			if (raw.startsWith('/')) return folders(raw.slice(1).toLowerCase(), 8);
			const q = raw.toLowerCase();
			const dirs = folders(q, 4);
			// @tabs: every note open in a tab, read when the message is sent.
			const open = app.settings.tabs ? app.tabIds.length : 0;
			const tabs =
				open && 'tabs'.startsWith(q)
					? [
							{
								label: '@tabs',
								hint: `all ${open} open ${open === 1 ? 'tab' : 'tabs'}`,
								insert: insert({ kind: 'tabs', value: '' })
							}
						]
					: [];
			const notes = app.aiNotes
				.filter((n) => n.id.toLowerCase().includes(q) || n.title.toLowerCase().includes(q))
				.slice(0, 8 - dirs.length)
				.map((n) => ({
					label: n.title,
					hint: n.id,
					insert: insert({ kind: 'note', value: n.id })
				}));
			const hints = raw
				? []
				: [
						{ label: '/folder', hint: 'type @/ for folders', insert: `${head}@/` },
						{ label: '#tag', hint: 'type @# for tags', insert: `${head}@#` }
					];
			return [...tabs, ...dirs, ...notes, ...hints];
		}
		return [];
	});

	/** Highlighted suggestion: the first again whenever the list changes. */
	let suggestIndex = $derived.by(() => {
		void suggestions;
		return 0;
	});

	function pick(s: Suggestion): void {
		if (tab) tab.draft = s.insert;
		inputEl?.focus();
	}

	// --- sending -----------------------------------------------------------------

	async function submit(): Promise<void> {
		const t = tab;
		if (!t) return;
		const text = t.draft.trim();
		if (!text || t.running) return;
		const before = t.entries.length;
		t.draft = '';
		pinned = true;
		await h.send(text, t);
		// Nothing went out (no provider, unknown skill…): keep the draft.
		if (!t.entries.slice(before).some((e) => e.kind === 'you') && !t.draft) t.draft = text;
	}

	function retry(): void {
		pinned = true;
		void h.retry(tab);
	}

	function onKeydown(e: KeyboardEvent): void {
		if (suggestions.length) {
			if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				e.preventDefault();
				const n = suggestions.length;
				suggestIndex = (suggestIndex + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
				return;
			}
			if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
				e.preventDefault();
				pick(suggestions[suggestIndex]);
				return;
			}
		}
		// Enter sends; Shift+Enter (hardware keyboards) adds a line.
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			void submit();
		} else if (e.key === 'Escape' && tab?.running) {
			e.preventDefault();
			tab.stop();
		}
	}

	/** Attachment: the message box grows with its text, up to 180px. */
	function autosize(el: HTMLTextAreaElement): void {
		void tab?.draft;
		el.style.height = 'auto';
		el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
	}

	// --- transcript -------------------------------------------------------------

	// Follow the stream only while the user is at the bottom.
	let pinned = $state(true);
	function onScroll(): void {
		if (!scroller) return;
		pinned = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40;
	}
	function jumpToLatest(): void {
		pinned = true;
		scroller?.scrollTo({
			top: scroller.scrollHeight,
			behavior: reducedMotion() ? 'auto' : 'smooth'
		});
	}
	/** Attachment: keep the transcript at the bottom as it grows, while pinned. */
	function follow(el: HTMLDivElement): void {
		const t = tab;
		if (!t) return;
		// Track the length + the last entry's text so streaming keeps us pinned.
		void t.entries.length;
		const last = t.entries[t.entries.length - 1];
		void (last && 'text' in last ? last.text : null);
		void t.question;
		void t.approval;
		if (pinned) void tick().then(() => (el.scrollTop = el.scrollHeight));
	}

	async function act(e: Entry, mode: 'insert' | 'append' | 'new' | 'copy'): Promise<void> {
		if (e.kind !== 'ai') return;
		try {
			if (mode === 'copy') {
				await navigator.clipboard.writeText(e.text);
				flash('Copied');
			} else flash(await h.applyText(e.text, mode));
		} catch (err) {
			flash(err instanceof Error ? err.message : String(err));
		}
	}

	function sessionLabel(key: string): string {
		return key
			.replace(/^device\//, '')
			.replace(/\.md$/, '')
			.replace(/^(\d{4}-\d{2}-\d{2})-\d{6}-/, '$1 · ');
	}

	/** The one output action a skill recommends; Copy otherwise. */
	const primary = $derived<'insert' | 'new' | 'copy'>(
		skill?.output === 'insert' ? 'insert' : skill?.output === 'new-note' ? 'new' : 'copy'
	);
	const hasNote = $derived((!!app.activeId || app.draft) && !app.aiBlocksActive);
	const ACT_LABEL = { insert: 'Insert', append: 'Append', new: 'New note', copy: 'Copy' } as const;

	const lastAi = $derived.by(() => {
		if (!tab) return -1;
		for (let i = tab.entries.length - 1; i >= 0; i--) {
			const e = tab.entries[i];
			if (e.kind === 'ai' && e.text.trim()) return i;
		}
		return -1;
	});
	/**
	 * One "working" label from Send until something shows: hidden while a
	 * reply or its reasoning streams, a tool row spins, or a card waits on you.
	 */
	const waiting = $derived.by(() => {
		if (!tab?.running || tab.question || tab.approval) return false;
		const last = tab.entries[tab.entries.length - 1];
		if (last?.kind === 'ai') return !last.text && !last.reasoning;
		return !(last?.kind === 'tool' && last.result === null);
	});
	/** Index of the newest entry; Retry lives on the last error / stop / reply. */
	const lastIndex = $derived(tab ? tab.entries.length - 1 : -1);

	function openActs(ev: MouseEvent, e: Entry, last: boolean): void {
		const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
		actMenu = { at: { x: r.left, y: r.bottom + 4 }, entry: e, last };
	}

	const actItems = $derived.by((): MenuItem[] => {
		if (!actMenu) return [];
		const e = actMenu.entry;
		const items: MenuItem[] = (['copy', 'insert', 'append', 'new'] as const)
			.filter((m) => m !== primary)
			.map((m) => ({
				label: ACT_LABEL[m],
				icon: m === 'copy' ? 'copy' : m === 'new' ? 'note' : m === 'insert' ? 'insert' : 'append',
				disabled: (m === 'insert' || m === 'append') && !hasNote,
				action: () => void act(e, m)
			}));
		if (actMenu.last && !tab?.running)
			items.push({ label: 'Retry', icon: 'retry', divider: true, action: retry });
		return items;
	});

	// --- session menu: save to notes, fork ----------------------------------------

	const savedNote = $derived(
		tab?.session.saved ? app.notes.find((n) => n.id === tab.session.saved) : undefined
	);
	const chatsFolder = $derived(ai.config.chatsFolder?.trim() || 'top level');
	const hiddenCount = $derived(app.notes.filter((n) => app.hiddenFromAi(n)).length);

	async function saveChat(asNew = false): Promise<void> {
		if (saving) return;
		saving = true;
		try {
			const msg = await h.saveToNotes(tab, asNew);
			if (msg) flash(msg);
		} catch (err) {
			flash(err instanceof Error ? err.message : String(err));
		} finally {
			saving = false;
		}
	}

	function forkChat(): void {
		h.fork(tab);
		flash('Forked — the original is unchanged');
	}

	function openSessionMenu(): void {
		if (sessionMenu) {
			sessionMenu = null;
			return;
		}
		const r = sessionBtn!.getBoundingClientRect();
		sessionMenu = { x: r.right - 220, y: r.bottom + 4 };
	}

	const sessionItems = $derived.by((): MenuItem[] => {
		const empty = !tab?.entries.some((e) => e.kind === 'ai' || e.kind === 'you');
		const busy = !!tab?.running || saving;
		const items: MenuItem[] = savedNote
			? [
					{
						label: 'Update saved note',
						icon: 'save',
						hint:
							savedNote.title.length > 22 ? `${savedNote.title.slice(0, 21)}…` : savedNote.title,
						disabled: empty || busy,
						action: () => void saveChat()
					},
					{
						label: 'Save as new note',
						icon: 'note',
						disabled: empty || busy,
						action: () => void saveChat(true)
					},
					{
						label: 'Open saved note',
						icon: 'eye',
						action: () => void app.openNote(savedNote.id)
					}
				]
			: [
					{
						label: 'Save to notes',
						icon: 'save',
						hint: `${chatsFolder}/`,
						disabled: empty || busy,
						action: () => void saveChat()
					}
				];
		items.push(
			{
				label: 'Fork conversation',
				icon: 'fork',
				divider: true,
				disabled: empty || !!tab?.running,
				action: forkChat
			},
			{
				label: 'Usage & cost',
				icon: 'usage',
				hint: chatTotal.runs ? chatCost : undefined,
				action: () => (usageOpen = true)
			}
		);
		return items;
	});

	async function deleteSession(file: string): Promise<void> {
		confirmDelete = null;
		try {
			await h.deleteSession(file);
		} catch (err) {
			flash(err instanceof Error ? err.message : String(err));
		}
	}

	function openHistory(): void {
		historyOpen = !historyOpen;
		confirmDelete = null;
		if (historyOpen) void h.refreshSessions();
	}
</script>

{#snippet retryBtn()}
	<button class="chip-btn" onclick={retry} disabled={tab?.running}>
		<Icon name="retry" size={14} /> Retry
	</button>
{/snippet}

<section class={['harness', { phone }]} aria-label="AI harness">
	<header class="tabs">
		<div class="tab-strip" role="tablist">
			{#each h.tabs as t, i (t)}
				<div class={['tab', { on: i === h.active }]} role="tab" aria-selected={i === h.active}>
					<button class="tab-name" onclick={() => (h.active = i)} title={t.title}>
						{#if t.running}<span class="dot" aria-label="running"></span>{/if}
						<span class="idx">{i + 1}</span><span class="ttl">{t.title}</span>
					</button>
					<button class="tab-x" aria-label="Close tab" onclick={() => h.closeTab(i)}
						><Icon name="close" size={13} stroke={2} /></button
					>
				</div>
			{/each}
		</div>
		<button class="icon" title="New session" aria-label="New session" onclick={() => h.newTab()}>
			<Icon name="plus" size={17} />
		</button>
		<button
			class={['icon', { on: historyOpen }]}
			title="Past sessions"
			aria-label="Past sessions"
			aria-expanded={historyOpen}
			onclick={openHistory}
		>
			<Icon name="history" size={16} />
		</button>
		<button
			bind:this={sessionBtn}
			class={['icon', { on: !!sessionMenu }]}
			title="Save to notes, fork, usage"
			aria-label="Session actions"
			aria-haspopup="menu"
			aria-expanded={!!sessionMenu}
			onclick={openSessionMenu}
		>
			<Icon name="more" size={16} />
		</button>
		<button
			class="icon"
			title="Close (Mod+J)"
			aria-label="Close AI pane"
			onclick={() => app.closeHarness()}
		>
			<Icon name="close" size={16} />
		</button>
	</header>

	{#if historyOpen}
		<div
			class={['history', { sheet: phone }]}
			transition:fly={{ y: phone ? 24 : -6, duration: ms.pop }}
		>
			<div class="hist-head">
				<strong>Sessions <span class="muted">· on this device</span></strong>
				<span class="muted">{h.sessionFiles.length || ''}</span>
				<button class="icon" aria-label="Close sessions" onclick={() => (historyOpen = false)}>
					<Icon name="close" size={15} />
				</button>
			</div>
			<div class="hist-list">
				{#if h.sessionsLoading && !h.sessionFiles.length}
					<p class="muted pad">Loading…</p>
				{:else if h.sessionsError}
					<div class="pad">
						<p class="err-text">Couldn’t list sessions: {h.sessionsError}</p>
						<button class="chip-btn" onclick={() => h.refreshSessions()}>
							<Icon name="retry" size={14} /> Try again
						</button>
					</div>
				{:else}
					{#each h.sessionFiles as f (f)}
						<div class="hist-row" transition:slide={{ duration: ms.pop }}>
							{#if confirmDelete === f}
								<span class="confirm">Delete this session?</span>
								<button class="chip-btn danger" onclick={() => deleteSession(f)}>Delete</button>
								<button class="chip-btn" onclick={() => (confirmDelete = null)}>Keep</button>
							{:else}
								<button
									class="hist-open"
									title="Kept on this device; Save to notes to sync it"
									onclick={() => {
										historyOpen = false;
										void h.openSession(f);
									}}>{sessionLabel(f)}</button
								>
								<button
									class="icon small"
									aria-label="Delete session"
									title="Delete"
									onclick={() => (confirmDelete = f)}><Icon name="trash" size={14} /></button
								>
							{/if}
						</div>
					{:else}
						<EmptyState
							small
							src={mascotChat}
							title="No sessions yet"
							body="Working chats stay only on this device; use ⋯ → Save to notes to sync one with your notes."
						/>
					{/each}
				{/if}
			</div>
		</div>
	{/if}

	{#if tab}
		<div class="context">
			<button class="ctx-sum" aria-expanded={ctxOpen} onclick={() => (ctxOpen = !ctxOpen)}>
				{#if provider?.local}<span class="local" title="Local provider"></span>{/if}
				<span class="prov">
					{provider ? `${provider.name} · ${provider.model}` : 'No provider'}
				</span>
				{#if ctx}
					<span class="pill" title="Notes sent with the next message"
						>{ctx.ids.length}{ctx.omitted ? `+${ctx.omitted}` : ''}
						{ctx.ids.length === 1 && !ctx.omitted ? 'note' : 'notes'}</span
					>
				{/if}
				{#if tab.attached.length}
					<span class="pill" title={tab.attached.join(', ')}>+{tab.attached.length} attached</span>
				{/if}
				{#if skill}<span class="pill accent">/{skill.name}</span>{/if}
				{#if tab.sensitive}<span
						class="pill"
						title="This chat read encrypted notes; Save to notes will preserve encryption."
						><Icon name="lock" size={11} stroke={2} /> private context</span
					>{/if}
				{#if searchLabel}<span class="pill" title="Web search on"
						><Icon name="web" size={11} /> web</span
					>{/if}
				{#if tab.readAll}<span class="pill" title="This chat may read any note"
						><Icon name="notes" size={11} /> all notes</span
					>{/if}
				<span class="tokens" title="Approximate tokens in history + open note"
					>~{h.estimate(tab).toLocaleString()}</span
				>
				{#if chatTotal.runs}
					<span
						class="chat-cost"
						title="This chat so far: {formatTokens(chatTotal.input)} tokens in, {formatTokens(
							chatTotal.output
						)} out{chatTotal.unpriced
							? ` (${chatTotal.unpriced} ${chatTotal.unpriced === 1 ? 'run' : 'runs'} without a price)`
							: ''}">{chatCost}</span
					>
				{/if}
				<span class={['chev', { open: ctxOpen }]}><Icon name="chevron" size={13} /></span>
			</button>
			{#if ctxOpen}
				<div class="ctx-more" transition:slide={{ duration: ms.pop }}>
					<div class="ctx-row">
						<span class="k">Model</span>
						<select
							class="provider"
							aria-label="Model"
							value={provider ? choiceKey(provider.id, provider.model) : ''}
							onchange={(e) => pickModel((e.currentTarget as HTMLSelectElement).value)}
						>
							{#each choices as c (c.key)}
								<option value={c.key}
									>{c.provider.name} · {c.model}{c.level ? ` (${c.level})` : ''}{ai.usable(
										c.provider
									)
										? ''
										: ' (no key)'}</option
								>
							{:else}
								<option value="">No provider</option>
							{/each}
						</select>
						<button
							class="chip"
							title="Choose provider defaults and add extra models in Settings"
							onclick={() => app.openSettings('ai')}
							><Icon name="star" size={12} stroke={2} /> Edit models…</button
						>
					</div>
					<div class="ctx-row">
						<span class="k">Context</span>
						<div class="chips">
							<button
								class={['chip', { off: !tab.useCurrent || app.aiBlocksActive }]}
								aria-pressed={tab.useCurrent}
								title={app.aiBlocksActive
									? 'The open note is encrypted: unlock it (and allow it in Settings → Sync & privacy → Encryption) for the assistant to read it'
									: app.activeEncrypted
										? 'Attach the open note (encrypted: the chat then stays on this device)'
										: app.settings.tabs
											? 'Attach the note in the current tab'
											: 'Attach the open note'}
								onclick={() => (tab.useCurrent = !tab.useCurrent)}
							>
								<Icon
									name={tab.useCurrent && !app.aiBlocksActive ? 'on' : 'off'}
									size={12}
									stroke={2}
								/>
								{app.settings.tabs ? 'current tab' : 'open note'}{app.activeEncrypted
									? ' (encrypted)'
									: ''}
							</button>
							{#each tab.attached as id (id)}
								{@const m = fromKey(id)}
								<span class="chip {m.kind}" title={id}>
									{#if m.kind === 'dir'}<Icon name="folder" size={12} />{/if}
									{m.kind === 'tag'
										? `#${m.value}`
										: m.kind === 'dir'
											? `${m.value || 'all'}/`
											: m.kind === 'tabs'
												? 'all tabs'
												: `@${m.value.split('/').pop()}`}
									<button
										aria-label="Detach"
										onclick={() => (tab.attached = tab.attached.filter((x) => x !== id))}
										><Icon name="close" size={12} stroke={2} /></button
									>
								</span>
							{/each}
							{#if skill}
								<span class="chip skill" title={skill.description}>
									/{skill.name}
									<button aria-label="Clear skill" onclick={() => (tab.skill = null)}
										><Icon name="close" size={12} stroke={2} /></button
									>
								</span>
							{/if}
						</div>
					</div>
					<div class="ctx-row">
						<span class="k">Web</span>
						<button
							class={['chip', { off: !searchLabel }]}
							aria-pressed={!!searchLabel}
							onclick={toggleWeb}
						>
							<Icon name="web" size={12} />
							{searchLabel ? `Search on · ${searchLabel}` : 'Search off — turn on'}
						</button>
						<button class="link" onclick={() => app.openSettings('webSearch')}>Settings…</button>
					</div>
					<div class="ctx-row">
						<span class="k">Access</span>
						<button
							class={['chip', { off: !tab.readAll }]}
							aria-pressed={tab.readAll}
							title={tab.readAll
								? 'The agent may search and read any note in this workspace for this chat'
								: 'The agent may read only the open note and notes mentioned with @'}
							onclick={() => (tab.readAll = !tab.readAll)}
						>
							<Icon name={tab.readAll ? 'on' : 'off'} size={12} stroke={2} />
							{tab.readAll ? 'Read all notes on' : 'Mentioned notes only'}
						</button>
					</div>
					{#if exa}
						<dl class="search-params" aria-label="Exa search parameters">
							<div>
								<dt>Type</dt>
								<dd>{exa.type}</dd>
							</div>
							<div>
								<dt>Results</dt>
								<dd>{exa.numResults}</dd>
							</div>
							<div>
								<dt>Content</dt>
								<dd>{exaContent}</dd>
							</div>
							<div>
								<dt>Freshness</dt>
								<dd>{exaFreshness}</dd>
							</div>
							{#if exa.category}<div>
									<dt>Category</dt>
									<dd>{exa.category}</dd>
								</div>{/if}
							{#if exa.includeDomains.length}<div class="wide">
									<dt>Include</dt>
									<dd>{exa.includeDomains.join(', ')}</dd>
								</div>{/if}
							{#if !exaCategoryLimitsFilters && exa.excludeDomains.length}<div class="wide">
									<dt>Exclude</dt>
									<dd>{exa.excludeDomains.join(', ')}</dd>
								</div>{/if}
							{#if !exaCategoryLimitsFilters && (exa.startPublishedDate || exa.endPublishedDate)}<div
									class="wide"
								>
									<dt>Published</dt>
									<dd>{exa.startPublishedDate || 'any'} → {exa.endPublishedDate || 'now'}</dd>
								</div>{/if}
							{#if exa.userLocation}<div>
									<dt>Location</dt>
									<dd>{exa.userLocation}</dd>
								</div>{/if}
							{#if exa.moderation}<div>
									<dt>Moderation</dt>
									<dd>On</dd>
								</div>{/if}
						</dl>
					{/if}
					{#if provider && !provider.local}
						<p class="privacy">
							<strong>{provider.name}</strong> is a cloud provider. {hiddenCount
								? `${hiddenCount} ${hiddenCount === 1 ? 'note is' : 'notes are'} hidden from cloud AI and never sent.`
								: 'No notes are hidden from cloud AI.'}
							<button class="link" onclick={() => app.openSettings('aiMore')}>Manage…</button>
						</p>
					{:else if provider}
						<p class="privacy">
							<strong>{provider.name}</strong> runs on your hardware: it may read every note, including
							ones hidden from cloud AI, when this chat's note access allows it.
						</p>
					{/if}
				</div>
			{/if}
		</div>

		<div class="transcript-wrap">
			<div class="transcript" bind:this={scroller} {@attach follow} onscroll={onScroll}>
				{#if !tab.entries.length}
					<div class="welcome" in:fade={{ duration: ms.pop }}>
						{#if keyMissing && provider}
							<p class="lead">
								{provider.name} needs an API key.
							</p>
							{#if provider.id === OPENCODE.id}
								<p class="muted">
									Get one at <a href={OPENCODE_KEY_URL} target="_blank" rel="noreferrer"
										>opencode.ai/console</a
									>, then paste it in Settings → Chat & AI.
								</p>
							{/if}
							<button class="btn" onclick={() => app.openSettings('ai')}>Open AI settings</button>
						{:else if !ai.config.providers.length}
							<p class="lead">
								Add a provider (DeepSeek, OpenRouter, a local llama.cpp / Ollama over VPN…) to
								start.
							</p>
							<button class="btn" onclick={() => app.openSettings('ai')}>Open AI settings</button>
						{:else}
							<EmptyState
								small
								src={online.current ? mascotSearch : mascotOffline}
								title={online.current
									? `Ask about ${ctx?.ids.length ? 'this note' : 'your notes'}`
									: 'You’re offline'}
							/>
							<p class="muted">
								<kbd>/</kbd> skills, <kbd>@</kbd> note, <kbd>@/</kbd> folder, <kbd>@#</kbd>
								tag{#if app.settings.tabs}, <kbd>@tabs</kbd> open tabs{/if}{#if !searchLabel},
									<button class="link" onclick={toggleWeb}>turn on web search</button>
								{/if}
							</p>
							<div class="skills">
								{#each h.skills as s (s.name)}
									<button
										class="skill-btn"
										title={s.description}
										onclick={() => h.send(`/${s.name}`, tab)}
									>
										<span>/{s.name}</span><small>{s.description}</small>
									</button>
								{/each}
							</div>
						{/if}
					</div>
				{/if}

				{#each tab.entries as e, i (e)}
					{#if e.kind === 'you'}
						<div class="msg you" dir="auto"><span class="pre">{e.text}</span></div>
					{:else if e.kind === 'ai'}
						<!-- Nothing back yet: the waiting label below stands in, so it never swaps looks. -->
						{#if !e.streaming || e.text || e.reasoning}
							<div class={['msg ai', { streaming: e.streaming }]}>
								{#if e.reasoning}
									<Thinking
										text={e.reasoning}
										active={e.streaming && !e.text}
										thoughtMs={e.thoughtMs}
									/>
								{/if}
								{#if e.text}<Markdown text={e.text} />{/if}
								{#if e.streaming && e.text}<span class="caret" aria-hidden="true"></span>{/if}
								{#if e.usage && !e.streaming}
									<div
										class="usage"
										title={recordCost(e.usage, priced(e.usage.provider, e.usage.model)) === null
											? 'Tokens of this reply (tool steps included). models.dev lists no price for this model: add one under Settings → Chat & AI to see the cost.'
											: 'Tokens and cost of this reply, tool steps included'}
									>
										{replyUsage(e.usage)}
									</div>
								{/if}
								{#if !e.streaming && e.text.trim()}
									<div class={['acts', { show: i === lastAi }]}>
										<button
											class="primary"
											disabled={primary !== 'copy' && primary !== 'new' && !hasNote}
											onclick={() => act(e, primary)}
										>
											<Icon
												name={primary === 'copy' ? 'copy' : primary === 'new' ? 'note' : 'insert'}
												size={13}
											/>
											{ACT_LABEL[primary]}
										</button>
										{#if phone}
											<button
												aria-label="More actions"
												aria-haspopup="menu"
												onclick={(ev) => openActs(ev, e, i === lastIndex)}
											>
												<Icon name="more" size={15} />
											</button>
										{:else}
											{#each (['copy', 'insert', 'append', 'new'] as const).filter((m) => m !== primary) as m (m)}
												<button
													disabled={(m === 'insert' || m === 'append') && !hasNote}
													onclick={() => act(e, m)}>{ACT_LABEL[m]}</button
												>
											{/each}
											{#if i === lastIndex && !tab.running}
												<button title="Run the last message again" onclick={retry}>
													<Icon name="retry" size={13} /> Retry
												</button>
											{/if}
										{/if}
									</div>
								{/if}
							</div>
						{/if}
					{:else if e.kind === 'tool'}
						<ToolRow entry={e} running={tab.running} />
					{:else if e.kind === 'error'}
						{@const info = describeError(e.text, e.status, online.current)}
						<div class="note err" role="alert">
							<div class="err-head">
								<Icon name="close" size={14} stroke={2.2} />
								<strong>{info.title}</strong>
							</div>
							<p class="err-text" dir="auto">{e.text}</p>
							{#if info.hint}<p class="err-hint">{info.hint}</p>{/if}
							{#if i === lastIndex && (info.retry || info.settings)}
								<div class="err-acts">
									{#if info.retry}{@render retryBtn()}{/if}
									{#if info.settings}
										<button class="chip-btn" onclick={() => app.openSettings('ai')}>
											<Icon name="settings" size={14} /> AI settings
										</button>
									{/if}
								</div>
							{/if}
						</div>
					{:else if e.text === 'Stopped.'}
						<div class="note stopped">
							<span><Icon name="stop" size={11} stroke={2.4} /> Stopped.</span>
							{#if i === lastIndex}{@render retryBtn()}{/if}
						</div>
					{:else}
						<div class="note">{e.text}</div>
					{/if}
				{/each}

				{#if waiting}
					<Thinking />
				{/if}
			</div>
			{#if !pinned && tab.entries.length}
				<button class="jump" onclick={jumpToLatest} transition:fly={{ y: 8, duration: ms.pop }}>
					<Icon name="down" size={14} /> Latest
				</button>
			{/if}
		</div>

		{#if !online.current}
			<div class="offline" role="status" transition:slide={{ duration: ms.pop }}>
				You’re offline. Messages will fail until the connection is back.
			</div>
		{/if}

		{#if tab.question}
			<QuestionPanel
				question={tab.question}
				onanswer={(a) => tab.reply(a)}
				onstop={() => tab.stop()}
			/>
		{:else if tab.approval}
			{@const a = tab.approval}
			<div
				class="dock approval"
				role="group"
				aria-label="Review change"
				in:fly={{ y: 16, duration: ms.pane }}
			>
				<div class="dock-head">
					<span class="dock-title"
						>{a.mode.endsWith('-map') ? 'Review map change' : 'Review change'}</span
					>
					{#if a.added > 0 || a.removed > 0 || a.mode !== 'ext-action'}
						<span class="stat add">+{a.added}</span><span class="stat del">−{a.removed}</span>
					{/if}
				</div>
				<p class="what"><strong>{MODE_LABEL[a.mode] ?? a.mode}</strong> → {a.label}</p>
				{#if a.summary?.length}
					<ul class="change-list">
						{#each a.summary as line, i (i)}
							<li>{line}</li>
						{/each}
					</ul>
				{:else if a.diff.length}
					<div class="dock-body">
						<DiffView lines={a.diff} numbers={false} />
					</div>
				{/if}
				<div class="dock-foot">
					<button class="ghost" onclick={() => tab.stop()} title="Stop the run">Stop</button>
					<span class="spacer"></span>
					<button class="ghost" onclick={() => tab.settle(false)}>Reject</button>
					<button class="primary" onclick={() => tab.settle(true)}
						>{a.mode === 'delete' || a.mode === 'delete-map'
							? 'Continue to confirmation'
							: 'Apply'}</button
					>
				</div>
			</div>
		{:else}
			<footer class="prompt">
				{#if suggestions.length}
					<ul class="suggest" role="listbox">
						{#each suggestions as s, k (s.label + s.hint)}
							<li role="option" aria-selected={k === suggestIndex}>
								<button
									class={{ on: k === suggestIndex }}
									onmousedown={(ev) => ev.preventDefault()}
									onclick={() => pick(s)}
								>
									<span>{s.label}</span><small>{s.hint}</small>
								</button>
							</li>
						{/each}
					</ul>
				{/if}
				<span class="ps1" aria-hidden="true"><Icon name="chevron" size={15} stroke={2.6} /></span>
				<textarea
					bind:this={inputEl}
					{@attach autosize}
					bind:value={tab.draft}
					rows="1"
					dir="auto"
					aria-label="Message"
					enterkeyhint="send"
					placeholder={tab.running ? 'Running… draft your next message' : 'Ask, /skill, @note'}
					onkeydown={onKeydown}></textarea>
				{#if tab.running}
					<button class="send stop" aria-label="Stop" title="Stop (Esc)" onclick={() => tab.stop()}>
						<Icon name="stop" size={13} stroke={2.4} /><span>Stop</span>
					</button>
				{:else}
					<button
						class="send"
						aria-label="Send"
						title="Send (Enter)"
						disabled={!tab.draft.trim()}
						onclick={submit}
					>
						<Icon name="send" size={15} stroke={2.2} />
					</button>
				{/if}
			</footer>
		{/if}
	{/if}

	{#if toast}<div class="toast" role="status" transition:fade={{ duration: ms.out }}>
			{toast}
		</div>{/if}
</section>

{#if usageOpen}
	<UsagePanel onclose={() => (usageOpen = false)} />
{/if}

{#if sessionMenu}
	<ActionMenu
		items={sessionItems}
		at={sessionMenu}
		sheet={phone}
		title={tab?.title ?? 'Session'}
		label="Session actions"
		trigger={sessionBtn}
		onclose={() => (sessionMenu = null)}
	/>
{/if}

{#if actMenu}
	<ActionMenu
		items={actItems}
		at={actMenu.at}
		sheet={phone}
		title="Reply"
		label="Reply actions"
		onclose={() => (actMenu = null)}
	/>
{/if}

<style>
	.harness {
		position: relative;
		height: 100%;
		display: flex;
		flex-direction: column;
		background: var(--bg-editor);
		border-radius: 12px;
		box-shadow: var(--shadow-pane);
		overflow: hidden;
		font-size: 13px;
		color: var(--text);
	}

	/* --- tab strip (tmux-like) --------------------------------------------- */
	.tabs {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		gap: 2px;
		/* Tab centres line up with the list search and the editor crumb. */
		padding: 9px 6px 0;
		box-shadow: inset 0 -1px 0 var(--bg-active);
		font-family: var(--font-mono);
		font-size: 11.5px;
	}
	.tab-strip {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: flex-end;
		gap: 2px;
		overflow-x: auto;
		scrollbar-width: none;
	}
	.tab {
		display: flex;
		align-items: center;
		max-width: 180px;
		border-radius: 8px 8px 0 0;
		color: var(--text-muted);
		transition: background var(--dur-fast) ease;
	}
	.tab.on {
		background: var(--accent-soft);
		color: var(--text-strong);
	}
	.tab-name {
		display: flex;
		align-items: center;
		gap: 5px;
		min-width: 0;
		min-height: 30px;
		padding: 0 2px 0 9px;
		white-space: nowrap;
	}
	:global(html[data-touch]) .tab-name {
		min-height: 40px;
	}
	.ttl {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.idx {
		color: var(--accent-ink);
		font-weight: 700;
	}
	.dot {
		flex: 0 0 auto;
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--accent);
		animation: pulse 1s ease-in-out infinite;
	}
	.tab-x {
		display: grid;
		place-items: center;
		min-width: 24px;
		min-height: 30px;
		color: var(--text-faint);
	}
	:global(html[data-touch]) .tab-x {
		min-width: 36px;
		min-height: 40px;
	}
	.tab-x:hover {
		color: var(--text-strong);
	}
	.icon {
		flex: 0 0 auto;
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		border-radius: 8px;
		color: var(--text-muted);
		transition:
			background var(--dur-fast) ease,
			transform var(--dur-fast) ease;
	}
	:global(html[data-touch]) .icon {
		width: 44px;
		height: 44px;
	}
	.icon.small {
		width: 28px;
		height: 28px;
	}
	.icon:hover,
	.icon.on {
		background: var(--bg-hover);
		color: var(--text-strong);
	}
	.icon:active {
		transform: scale(var(--press-icon));
	}

	/* --- history: popover (wide) / full-height sheet (phone) ---------------- */
	.history {
		position: absolute;
		top: 44px;
		right: 8px;
		z-index: 12;
		width: min(340px, calc(100% - 16px));
		max-height: 60%;
		display: flex;
		flex-direction: column;
		border-radius: 12px;
		background: var(--bg-editor);
		box-shadow:
			0 0 0 1px var(--bg-active),
			var(--shadow-history);
	}
	:global(html[data-touch]) .history {
		top: 52px;
	}
	.history.sheet {
		inset: 0;
		width: auto;
		max-height: none;
		border-radius: 0;
		box-shadow: none;
	}
	.hist-head {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 6px 6px 14px;
		box-shadow: inset 0 -1px 0 var(--bg-hover);
	}
	.hist-head strong {
		flex: 1;
		font-size: 13px;
		color: var(--text-strong);
	}
	.hist-list {
		overflow-y: auto;
		padding: 6px;
		font-family: var(--font-mono);
		font-size: 11.5px;
	}
	.hist-row {
		display: flex;
		align-items: center;
		gap: 4px;
		min-height: 34px;
	}
	:global(html[data-touch]) .hist-row {
		min-height: 48px;
	}
	.hist-open {
		flex: 1;
		min-width: 0;
		align-self: stretch;
		text-align: start;
		padding: 0 8px;
		border-radius: 7px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.hist-open:hover,
	.hist-open:active {
		background: var(--bg-hover);
	}
	.device {
		display: inline-block;
		margin-inline-end: 5px;
		vertical-align: -1px;
		color: var(--text-muted);
	}
	.device :global(.icon) {
		display: inline-block;
	}
	.confirm {
		flex: 1;
		padding: 0 8px;
		font-family: var(--font-ui);
		color: var(--text);
	}
	.pad {
		padding: 10px;
		font-family: var(--font-ui);
	}

	/* --- context summary ----------------------------------------------------- */
	/* On a short pane the details give way (and scroll) before a question card does. */
	.context {
		flex: 0 4 auto;
		display: flex;
		flex-direction: column;
		min-height: 33px;
		box-shadow: inset 0 -1px 0 var(--bg-active);
		font-size: 11.5px;
	}
	:global(html[data-touch]) .context {
		min-height: 43px;
	}
	.ctx-sum {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		gap: 6px;
		width: 100%;
		min-height: 32px;
		padding: 0 10px;
		text-align: start;
		color: var(--text-muted);
	}
	:global(html[data-touch]) .ctx-sum {
		min-height: 42px;
		font-size: 12.5px;
	}
	.ctx-sum:hover {
		background: var(--bg-hover);
	}
	.prov {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--text);
		font-weight: 500;
	}
	.local {
		flex: 0 0 auto;
		width: 6px;
		height: 6px;
		margin-inline-end: -2px;
		border-radius: 50%;
		background: var(--ok);
	}
	.pill {
		flex: 0 0 auto;
		display: inline-flex;
		align-items: center;
		gap: 3px;
		padding: 1px 7px;
		border-radius: 999px;
		background: var(--bg-hover);
		white-space: nowrap;
	}
	.pill.accent {
		background: var(--accent-soft);
		font-family: var(--font-mono);
	}
	.tokens {
		margin-inline-start: auto;
		flex: 0 0 auto;
		color: var(--text-faint);
		font-family: var(--font-mono);
		font-size: 10.5px;
	}
	.chat-cost {
		flex: 0 0 auto;
		color: var(--text-muted);
		font-family: var(--font-mono);
		font-size: 10.5px;
		font-weight: 600;
	}
	.usage {
		margin-top: 6px;
		font-family: var(--font-mono);
		font-size: 10.5px;
		color: var(--text-faint);
	}
	.chev {
		flex: 0 0 auto;
		display: grid;
		color: var(--text-faint);
		transition: transform var(--dur-pane) var(--ease-out);
	}
	.chev.open {
		transform: rotate(90deg);
	}
	.ctx-more {
		min-height: 0;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 4px 10px 10px;
	}
	.ctx-row {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
	}
	.search-params {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 4px 8px;
		margin: -2px 0 2px 62px;
		padding: 7px 8px;
		border-radius: 8px;
		background: var(--bg-list);
		font-family: var(--font-mono);
		font-size: 10.5px;
	}
	.search-params div {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: 5px;
		min-width: 0;
	}
	.search-params .wide {
		grid-column: 1 / -1;
	}
	.search-params dt {
		color: var(--text-faint);
	}
	.search-params dd {
		margin: 0;
		color: var(--text-muted);
		overflow-wrap: anywhere;
	}
	:global(html[data-touch]) .search-params {
		margin-inline-start: 0;
	}
	.k {
		flex: 0 0 54px;
		color: var(--text-faint);
	}
	.chips {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
	}
	.provider {
		flex: 1;
		min-width: 0;
		max-width: 280px;
		min-height: 28px;
		padding: 0 6px;
		border-radius: 7px;
		border: 1px solid var(--bg-active);
		background: var(--bg-list);
		color: var(--text);
		font: inherit;
	}
	:global(html[data-touch]) .provider {
		min-height: 40px;
		font-size: 14px;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-height: 24px;
		padding: 0 9px;
		border-radius: 999px;
		background: var(--bg-hover);
		color: var(--text);
		max-width: 200px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	:global(html[data-touch]) .chip {
		min-height: 34px;
	}
	.chip.off {
		color: var(--text-faint);
	}
	.chip.dir,
	.chip.tag {
		font-weight: 500;
	}
	.chip.skill {
		background: var(--accent-soft);
		font-weight: 500;
	}
	.chip button {
		display: grid;
		place-items: center;
		align-self: stretch;
		color: var(--text-faint);
		padding: 0 2px;
	}
	.privacy {
		margin: 0;
		color: var(--text-muted);
		line-height: 1.45;
	}
	.link {
		color: var(--accent-ink);
		font-weight: 600;
		font-size: inherit;
		padding: 0;
	}

	/* --- transcript -------------------------------------------------------- */
	.transcript-wrap {
		position: relative;
		flex: 1;
		min-height: 0;
		display: flex;
		/* Squeezed to nothing by a tall question card: no padding or Latest button peeking over it. */
		overflow: hidden;
	}
	.transcript {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 14px 14px 10px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.pre {
		white-space: pre-wrap;
	}
	.msg {
		overflow-wrap: anywhere;
		line-height: 1.55;
		font-family: var(--font-editor);
	}
	.msg.you {
		align-self: flex-end;
		max-width: 88%;
		padding: 8px 12px;
		border-radius: 14px 14px 4px 14px;
		background: var(--accent-soft);
		color: var(--text-strong);
		font-size: 14px;
		user-select: text;
	}
	:global(html[data-touch]) .msg.you {
		font-size: 15.5px;
	}
	.msg.ai {
		padding: 0 2px;
	}
	.caret {
		display: inline-block;
		width: 7px;
		height: 1em;
		margin-inline-start: 1px;
		vertical-align: text-bottom;
		background: var(--accent);
		animation: blink 1s steps(1) infinite;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		margin-top: 6px;
		opacity: 0;
		transition: opacity var(--dur-fast) ease;
	}
	.msg.ai:hover .acts,
	.msg.ai:focus-within .acts,
	.acts.show,
	:global(html[data-hover='none']) .acts {
		opacity: 1;
	}
	.acts button {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-height: 26px;
		padding: 0 9px;
		border-radius: 7px;
		box-shadow: inset 0 0 0 1px var(--bg-active);
		color: var(--text-muted);
		font-size: 11.5px;
		transition:
			background var(--dur-fast) ease,
			transform var(--dur-fast) ease;
	}
	:global(html[data-touch]) .acts button {
		min-height: 40px;
		padding: 0 14px;
		font-size: 13px;
	}
	.acts button:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--text-strong);
	}
	.acts button:active:not(:disabled) {
		transform: scale(var(--press));
	}
	.acts button:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}
	.acts button.primary {
		background: var(--accent-soft);
		box-shadow: none;
		color: var(--accent-ink);
		font-weight: 600;
	}
	.note {
		font-size: 12px;
		color: var(--text-muted);
	}
	.note.stopped {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.note.stopped > span {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.note.err {
		padding: 10px 12px;
		border-radius: 10px;
		background: var(--danger-soft);
		color: var(--text);
	}
	.err-head {
		display: flex;
		align-items: center;
		gap: 6px;
		color: var(--danger);
		font-size: 13px;
	}
	.err-text {
		margin: 4px 0 0;
		font-size: 12px;
		color: var(--text-muted);
		overflow-wrap: anywhere;
		max-height: 120px;
		overflow-y: auto;
	}
	.err-hint {
		margin: 6px 0 0;
		font-size: 12.5px;
		color: var(--text);
	}
	.err-acts {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 10px;
	}
	.chip-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		min-height: 30px;
		padding: 0 12px;
		border-radius: 8px;
		background: var(--bg-editor);
		box-shadow: inset 0 0 0 1px var(--bg-active);
		font-family: var(--font-ui);
		font-size: 12.5px;
		font-weight: 600;
		color: var(--text);
		transition: transform var(--dur-fast) ease;
	}
	:global(html[data-touch]) .chip-btn {
		min-height: 44px;
		padding: 0 16px;
		font-size: 14px;
	}
	.chip-btn:active:not(:disabled) {
		transform: scale(var(--press));
	}
	.chip-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	@media (hover: hover) {
		.chip-btn:hover:not(:disabled) {
			box-shadow: inset 0 0 0 1px var(--rule);
		}
		.btn:hover,
		.send:hover:not(:disabled),
		.dock-foot .primary:hover:not(:disabled) {
			filter: brightness(1.08);
		}
		.jump:hover {
			opacity: 0.9;
		}
	}
	.chip-btn.danger {
		color: var(--danger);
	}
	.jump {
		position: absolute;
		bottom: 10px;
		left: 50%;
		transform: translateX(-50%);
		display: inline-flex;
		align-items: center;
		gap: 5px;
		min-height: 30px;
		padding: 0 12px;
		border-radius: 999px;
		background: var(--text-strong);
		color: var(--bg-editor);
		font-size: 12px;
		font-weight: 600;
		box-shadow: var(--shadow-jump);
	}
	:global(html[data-touch]) .jump {
		min-height: 40px;
		padding: 0 16px;
	}
	.offline {
		flex: 0 0 auto;
		padding: 7px 12px;
		background: var(--danger-soft);
		color: var(--text);
		font-size: 12px;
	}

	.welcome {
		margin: auto 0;
		text-align: center;
		color: var(--text-muted);
	}
	.welcome p {
		margin: 0 0 12px;
	}
	.lead {
		color: var(--text);
		font-size: 14px;
	}
	.skills {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
		gap: 6px;
		text-align: start;
	}
	.skill-btn {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 8px 10px;
		border-radius: 9px;
		box-shadow: inset 0 0 0 1px var(--bg-active);
		transition:
			background var(--dur-fast) ease,
			transform var(--dur-fast) ease;
	}
	:global(html[data-touch]) .skill-btn {
		min-height: 56px;
	}
	.skill-btn:hover {
		background: var(--bg-hover);
	}
	.skill-btn:active {
		transform: scale(var(--press-wide));
	}
	.skill-btn span {
		font-family: var(--font-mono);
		color: var(--accent-ink);
		font-size: 12px;
	}
	.skill-btn small {
		color: var(--text-muted);
		font-size: 11px;
	}
	.btn {
		min-height: var(--btn-h);
		padding: 0 14px;
		border-radius: var(--btn-radius);
		background: var(--accent);
		color: var(--on-accent);
		font-weight: 600;
	}
	:global(html[data-touch]) .btn {
		min-height: var(--tap);
	}
	kbd {
		padding: 0 4px;
		border-radius: 4px;
		background: var(--code-bg);
		font-family: var(--font-mono);
		font-size: 11px;
	}
	.muted {
		color: var(--text-muted);
	}
	.stat {
		font-family: var(--font-mono);
		font-size: 11.5px;
	}
	.stat.add {
		color: var(--add-fg);
	}
	.stat.del {
		color: var(--del-fg);
	}

	/* --- docked approval card (full width, controls always visible) --------- */
	.dock {
		flex: 0 1 auto;
		min-height: 0;
		display: flex;
		flex-direction: column;
		max-height: min(70%, 560px);
		padding: 12px 14px calc(12px + env(safe-area-inset-bottom, 0px));
		background: var(--bg-editor);
		box-shadow:
			0 -1px 0 var(--bg-active),
			var(--shadow-dock);
	}
	.dock-head {
		display: flex;
		align-items: baseline;
		gap: 8px;
	}
	.dock-title {
		flex: 1;
		font-size: 15px;
		font-weight: 650;
		color: var(--text-strong);
	}
	.what {
		margin: 4px 0 10px;
		font-size: 12.5px;
		color: var(--text-muted);
		overflow-wrap: anywhere;
	}
	.what strong {
		color: var(--text);
	}
	.change-list {
		flex: 1 1 auto;
		min-height: 0;
		overflow-y: auto;
		margin: 0;
		padding: 0 0 0 18px;
		font-size: 12.5px;
		line-height: 1.55;
		color: var(--text);
	}
	.change-list li::marker {
		color: var(--text-faint);
	}
	.dock-body {
		flex: 1 1 auto;
		min-height: 0;
		overflow-y: auto;
	}
	.dock-foot {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-top: 12px;
	}
	.spacer {
		flex: 1;
	}
	.dock-foot button {
		min-height: var(--btn-h);
		padding: 0 16px;
		border-radius: var(--btn-radius);
		font-size: 13px;
		font-weight: 600;
		transition: transform var(--dur-fast) ease;
	}
	:global(html[data-touch]) .dock-foot button {
		min-height: var(--tap);
		font-size: 15px;
	}
	.dock-foot button:active {
		transform: scale(var(--press));
	}
	.ghost {
		color: var(--text-muted);
	}
	.ghost:hover {
		background: var(--bg-hover);
		color: var(--text);
	}
	.dock-foot .primary {
		background: var(--accent);
		color: var(--on-accent);
	}

	/* --- prompt ------------------------------------------------------------ */
	.prompt {
		--row: 30px;
		--line: 18px;
		flex: 0 0 auto;
		position: relative;
		display: flex;
		align-items: flex-end;
		gap: 8px;
		padding: 8px 10px calc(8px + env(safe-area-inset-bottom, 0px));
		box-shadow: inset 0 1px 0 var(--bg-active);
		transition: box-shadow var(--dur-fast) ease;
	}
	.prompt:focus-within {
		box-shadow: inset 0 2px 0 var(--accent-soft);
	}
	:global(html[data-touch]) .prompt {
		--row: 44px;
		--line: 24px;
	}
	.ps1 {
		flex: 0 0 auto;
		display: grid;
		place-items: center;
		height: var(--row);
		color: var(--accent-ink);
	}
	/* One line of text, padded to exactly one row: (row − line) / 2 above and below. */
	textarea {
		flex: 1;
		min-width: 0;
		box-sizing: border-box;
		min-height: var(--row);
		resize: none;
		border: none;
		outline: none;
		background: none;
		color: var(--text-strong);
		font-family: var(--font-mono);
		font-size: 12.5px;
		line-height: var(--line);
		padding: calc((var(--row) - var(--line)) / 2) 0;
		max-height: 180px;
	}
	/* ≥16px on touch: no zoom-on-focus, readable while drafting. */
	:global(html[data-touch]) textarea {
		font-size: 16px;
		font-family: var(--font-editor);
	}
	textarea::placeholder {
		color: var(--text-faint);
	}
	.send {
		flex: 0 0 auto;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		min-width: var(--row);
		height: var(--row);
		padding: 0 7px;
		border-radius: 8px;
		background: var(--accent);
		color: var(--on-accent);
		font-size: 12.5px;
		font-weight: 600;
		transition:
			opacity var(--dur-fast) ease,
			transform var(--dur-fast) ease;
	}
	:global(html[data-touch]) .send {
		border-radius: 12px;
	}
	.send:active:not(:disabled) {
		transform: scale(var(--press-icon));
	}
	.send:disabled {
		opacity: 0.35;
		cursor: not-allowed;
	}
	.send.stop {
		background: var(--text-strong);
		color: var(--bg-editor);
		padding: 0 12px;
	}
	.suggest {
		position: absolute;
		left: 8px;
		right: 8px;
		bottom: calc(100% + 4px);
		max-height: 240px;
		overflow-y: auto;
		margin: 0;
		padding: 4px;
		list-style: none;
		border-radius: 10px;
		background: var(--bg-editor);
		box-shadow:
			var(--shadow-pane),
			0 0 0 1px var(--bg-active);
		z-index: 5;
	}
	.suggest button {
		display: flex;
		width: 100%;
		gap: 8px;
		align-items: baseline;
		padding: 5px 8px;
		border-radius: 6px;
		text-align: start;
	}
	:global(html[data-touch]) .suggest button {
		min-height: 44px;
		align-items: center;
	}
	.suggest button.on {
		background: var(--accent-soft);
	}
	.suggest span {
		font-family: var(--font-mono);
		font-size: 12px;
		white-space: nowrap;
	}
	.suggest small {
		color: var(--text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.toast {
		position: absolute;
		left: 50%;
		bottom: 72px;
		transform: translateX(-50%);
		max-width: 90%;
		padding: 7px 13px;
		border-radius: 9px;
		background: var(--text-strong);
		color: var(--bg-editor);
		font-size: 12px;
		pointer-events: none;
		z-index: 20;
	}

	@keyframes blink {
		50% {
			opacity: 0;
		}
	}
	@keyframes pulse {
		50% {
			opacity: 0.3;
		}
	}
</style>
