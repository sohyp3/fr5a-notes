<script lang="ts">
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import Lock from '@lucide/svelte/icons/lock';
	import House from '@lucide/svelte/icons/house';
	import PiggyBank from '@lucide/svelte/icons/piggy-bank';
	import List from '@lucide/svelte/icons/list';
	import Plus from '@lucide/svelte/icons/plus';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import Wallet from '@lucide/svelte/icons/wallet';
	import X from '@lucide/svelte/icons/x';
	import { onDestroy, tick, untrack } from 'svelte';
	import type { WidgetContent } from '../../../src/shared/extApi';
	import type { ExtensionHost } from './host';
	import { DEFAULT_CURRENCY } from './ledger/amount';
	import type { Tx } from './ledger/state';
	import { acquireMoney, releaseMoney } from './store.svelte';
	import Budgets from './ui/Budgets.svelte';
	import Export from './ui/Export.svelte';
	import Home from './ui/Home.svelte';
	import Import from './ui/Import.svelte';
	import Manage from './ui/Manage.svelte';
	import Sheet from './ui/Sheet.svelte';
	import Transactions from './ui/Transactions.svelte';
	import TxForm from './ui/TxForm.svelte';
	import { CURRENCIES } from './ui/currencies';
	import { WIDGET_ADD, widgetContent, widgetPusher, type WidgetRelay } from './widget';

	let { host, widget }: { host: ExtensionHost; widget?: WidgetRelay } = $props();

	const extHost = untrack(() => host);
	const store = acquireMoney(extHost);

	// --- home-screen widget (Android) ---------------------------------------

	/** The widget's content, or undefined while its book isn't the open, readable one. */
	function readWidget(): WidgetContent | undefined {
		const w = store.widget;
		if (!w?.book || w.book !== store.activeBook || store.locked || store.loading) return undefined;
		const accounts = [];
		for (const id of w.accounts ?? []) {
			const a = store.ledger.accounts.get(id);
			if (a) accounts.push({ name: a.name, balance: store.balanceOf(id), currency: a.currency });
		}
		return widgetContent({
			book: w.book,
			balances: Boolean(w.showBalances),
			locked: store.activePrivacy.encrypted && !w.plainBalances,
			totals: store.totals,
			accounts
		});
	}

	const pusher = extHost.widget ? widgetPusher(extHost.widget, readWidget) : null;
	let pushedSettings: unknown = undefined;
	$effect(() => {
		if (!pusher) return;
		const settings = store.widget;
		void [store.ledger, store.activeBook, store.activePrivacy, store.locked, store.loading];
		// A settings change shows at once; edits wait a second so a burst pushes once.
		if (settings !== pushedSettings) {
			const wasOn = Boolean((pushedSettings as typeof settings)?.book);
			pushedSettings = settings;
			if (!settings?.book) {
				if (wasOn) pusher.clear();
			} else untrack(() => pusher.now());
		} else pusher.schedule();
	});

	async function onWidgetAction(action: string): Promise<void> {
		if (action !== WIDGET_ADD) return;
		await store.whenReady();
		const book = store.widget?.book;
		if (book && book !== store.activeBook && store.books.some((b) => b.name === book))
			await store.openBook(book);
		creatingExtra = false;
		csv = null;
		editingTx = null;
		tab = 'home';
		if (isSheetLayout) sheetOpen = true;
		await tick();
		document.getElementById('money-tx-amount')?.focus();
	}

	let creatingExtra = $state(false);
	let formName = $state('Personal');
	let formCurrency = $state<string>(DEFAULT_CURRENCY);
	let formEncrypted = $state(false);
	let formHiddenFromAi = $state(false);
	let submitting = $state(false);
	let unlocking = $state(false);

	type Tab = 'home' | 'transactions' | 'budgets' | 'manage';
	const TABS: { id: Tab; label: string }[] = [
		{ id: 'home', label: 'Home' },
		{ id: 'transactions', label: 'Transactions' },
		{ id: 'budgets', label: 'Budgets' },
		{ id: 'manage', label: 'Manage' }
	];
	let tab = $state<Tab>('home');

	let sheetOpen = $state(false);
	let editingTx = $state.raw<Tx | null>(null);
	/** The open CSV dialog: export, or import of a picked file. */
	let csv = $state.raw<null | { kind: 'export' } | { kind: 'import'; name: string; text: string }>(
		null
	);

	async function startImport(): Promise<void> {
		const file = await extHost.files.pick('.csv,text/csv');
		if (file) csv = { kind: 'import', name: file.name, text: file.text };
	}

	const offBack = extHost.ui.onBack(() => {
		if (creatingExtra) {
			creatingExtra = false;
			return true;
		}
		if (editingTx || sheetOpen) {
			editingTx = null;
			sheetOpen = false;
			return true;
		}
		return false;
	});

	const relay = untrack(() => widget);
	const offWidget = relay?.listen((a) => void onWidgetAction(a));
	const launched = relay?.take();
	if (launched) void onWidgetAction(launched);

	onDestroy(() => {
		offBack();
		offWidget?.();
		pusher?.stop();
		void releaseMoney(store);
	});

	let narrowContainer = $state(false);
	function watchWidth(node: HTMLElement): () => void {
		if (typeof ResizeObserver === 'undefined') return () => {};
		const ro = new ResizeObserver(() => {
			narrowContainer = node.clientWidth > 0 && node.clientWidth < 680;
		});
		ro.observe(node);
		return () => ro.disconnect();
	}

	const effectiveEncrypted = $derived(formEncrypted || formHiddenFromAi);
	const isFirstBook = $derived(store.books.length === 0);
	const showCreateForm = $derived(store.ready && (isFirstBook || creatingExtra));
	const isSheetLayout = $derived(
		store.layout === 'phone' || store.layout === 'tablet' || narrowContainer
	);
	const isPhone = $derived(store.layout === 'phone');

	function switchTab(next: Tab): void {
		if (next === tab) return;
		editingTx = null;
		sheetOpen = false;
		tab = next;
	}

	function openNewBookForm(): void {
		store.error = null;
		editingTx = null;
		sheetOpen = false;
		formName = '';
		formCurrency = store.currency || DEFAULT_CURRENCY;
		formEncrypted = false;
		formHiddenFromAi = false;
		creatingExtra = true;
	}

	function closeNewBookForm(): void {
		store.error = null;
		creatingExtra = false;
	}

	function onHiddenFromAiChange(checked: boolean): void {
		formHiddenFromAi = checked;
		if (checked) formEncrypted = true;
	}

	async function handleCreateBook(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (submitting) return;
		submitting = true;
		try {
			const created = await store.createBook(formName, {
				currency: formCurrency,
				encrypted: effectiveEncrypted,
				hiddenFromAi: formHiddenFromAi
			});
			if (created) {
				creatingExtra = false;
				formName = 'Personal';
				formCurrency = DEFAULT_CURRENCY;
				formEncrypted = false;
				formHiddenFromAi = false;
			}
		} finally {
			submitting = false;
		}
	}

	async function handleSwitchBook(event: Event): Promise<void> {
		const target = event.currentTarget as HTMLSelectElement;
		if (target.value) {
			editingTx = null;
			sheetOpen = false;
			await store.openBook(target.value);
		}
	}

	async function handleUnlock(): Promise<void> {
		if (unlocking) return;
		unlocking = true;
		try {
			await store.unlock();
		} finally {
			unlocking = false;
		}
	}

	function openAddSheet(): void {
		editingTx = null;
		sheetOpen = true;
	}

	function handleEditTx(tx: Tx): void {
		editingTx = tx;
		if (isSheetLayout) {
			sheetOpen = true;
		}
	}

	function closeEntry(): void {
		editingTx = null;
		sheetOpen = false;
	}
</script>

<svelte:window onfocus={() => store.refreshToday()} />

<main
	class={['money', { 'sheet-layout': isSheetLayout }]}
	data-ext={extHost.extId}
	data-layout={store.layout}
	{@attach watchWidth}
>
	{#if !store.ready}
		<div class="center-shell">
			<section class="card" aria-busy="true">
				<div class="badge" aria-hidden="true">
					<Wallet size={22} strokeWidth={1.75} />
				</div>
				<h1 class="card-title">Money</h1>
				<p class="muted">Loading books…</p>
			</section>
		</div>
	{:else if showCreateForm}
		<div class="center-shell">
			<section class="card form-card" aria-labelledby="money-create-heading">
				<div class="card-head">
					<div class="badge" aria-hidden="true">
						<Wallet size={22} strokeWidth={1.75} />
					</div>
					{#if !isFirstBook}
						<button
							type="button"
							class="icon-btn"
							aria-label="Cancel"
							onclick={closeNewBookForm}
							disabled={submitting}
						>
							<X size={18} strokeWidth={1.75} />
						</button>
					{/if}
				</div>

				<h1 id="money-create-heading" class="card-title">
					{isFirstBook ? 'Create your first book' : 'New book'}
				</h1>
				<p class="muted">
					Books keep accounts and transactions in synced Markdown logs under {store.root}/.
				</p>

				<form class="book-form" onsubmit={handleCreateBook}>
					<label class="field">
						<span class="field-label">Book name</span>
						<input
							type="text"
							name="name"
							bind:value={formName}
							placeholder="Personal"
							autocomplete="off"
							disabled={submitting}
							required
						/>
					</label>

					<label class="field">
						<span class="field-label">Currency</span>
						<select name="currency" bind:value={formCurrency} disabled={submitting}>
							{#each CURRENCIES as code (code)}
								<option value={code}>{code}</option>
							{/each}
						</select>
					</label>

					<fieldset class="privacy-group">
						<legend class="field-label">Privacy</legend>

						<label class="toggle-row">
							<input
								type="checkbox"
								checked={effectiveEncrypted}
								disabled={submitting || formHiddenFromAi}
								onchange={(e) => {
									formEncrypted = (e.currentTarget as HTMLInputElement).checked;
								}}
							/>
							<span class="toggle-text">
								<span class="toggle-title">Encrypt book</span>
								<span class="toggle-sub">Save and sync logs as ciphertext</span>
							</span>
						</label>

						<label class="toggle-row">
							<input
								type="checkbox"
								checked={formHiddenFromAi}
								disabled={submitting}
								onchange={(e) => {
									onHiddenFromAiChange((e.currentTarget as HTMLInputElement).checked);
								}}
							/>
							<span class="toggle-text">
								<span class="toggle-title">Hide from AI</span>
								<span class="toggle-sub">Keep this book out of cloud AI context</span>
							</span>
						</label>

						<p class="privacy-note">Hiding from AI also encrypts the book.</p>
					</fieldset>

					{#if store.error}
						<p class="error" role="alert">{store.error}</p>
					{/if}

					<div class="form-actions">
						{#if !isFirstBook}
							<button
								type="button"
								class="btn secondary"
								onclick={closeNewBookForm}
								disabled={submitting}
							>
								Cancel
							</button>
						{/if}
						<button type="submit" class="btn primary" disabled={submitting || !formName.trim()}>
							{submitting ? 'Creating…' : 'Create book'}
						</button>
					</div>
				</form>
			</section>
		</div>
	{:else}
		<div class={['book-shell', { fill: tab === 'transactions' && !store.locked }]}>
			<header class="book-header">
				<div class="book-title-row">
					<span class="header-icon" aria-hidden="true">
						<Wallet size={19} strokeWidth={1.75} />
					</span>

					{#if store.books.length > 1}
						<select
							class="book-switcher"
							aria-label="Book"
							value={store.activeBook ?? ''}
							onchange={handleSwitchBook}
						>
							{#each store.books as book (book.name)}
								<option value={book.name}>{book.name}</option>
							{/each}
						</select>
					{:else}
						<h1 class="book-name">{store.activeBook}</h1>
					{/if}

					{#if store.activePrivacy.encrypted}
						<span class="pill" title="Encrypted">
							<Lock size={13} strokeWidth={1.9} />
							<span>Encrypted</span>
						</span>
					{/if}
					{#if store.activePrivacy.hiddenFromAi}
						<span class="pill" title="Hidden from AI">
							<EyeOff size={13} strokeWidth={1.9} />
							<span>Hidden from AI</span>
						</span>
					{/if}
				</div>

				{#if !isPhone && !store.locked}
					{@render nav('top')}
				{/if}

				<button type="button" class="btn secondary dense" onclick={openNewBookForm}>
					<Plus size={16} strokeWidth={1.9} />
					<span>New book</span>
				</button>
			</header>

			{#if store.locked}
				<div class="center-shell inner">
					<section class="card locked-card" aria-labelledby="money-locked-heading">
						<div class="badge" aria-hidden="true">
							<Lock size={22} strokeWidth={1.75} />
						</div>
						<h2 id="money-locked-heading" class="card-title">This book is encrypted</h2>
						<p class="muted">Unlock your vault to view accounts and transactions.</p>
						<button
							type="button"
							class="btn primary"
							onclick={() => void handleUnlock()}
							disabled={unlocking}
						>
							{unlocking ? 'Unlocking…' : 'Unlock'}
						</button>
					</section>
				</div>
			{:else if tab === 'budgets'}
				<Budgets {store} host={extHost} onShowTransactions={() => switchTab('transactions')} />
			{:else if tab === 'manage'}
				<Manage {store} host={extHost} onImport={() => void startImport()} />
			{:else if tab === 'transactions'}
				<Transactions
					{store}
					host={extHost}
					onEditTx={handleEditTx}
					onExport={() => (csv = { kind: 'export' })}
					onImport={() => void startImport()}
				/>
				{#if isSheetLayout}
					{@render entrySheet()}
				{/if}
			{:else if isSheetLayout}
				<Home
					{store}
					host={extHost}
					editingId={editingTx?.id ?? null}
					isSheetLayout={true}
					onEditTx={handleEditTx}
				/>

				<button
					type="button"
					class={['fab', { 'above-tabs': isPhone }]}
					aria-label="Add transaction"
					onclick={openAddSheet}
				>
					<Plus size={24} strokeWidth={2.2} />
				</button>

				{@render entrySheet()}
			{:else}
				<Home
					{store}
					host={extHost}
					editingId={editingTx?.id ?? null}
					isSheetLayout={false}
					onEditTx={handleEditTx}
				>
					{#snippet entry()}
						<section
							class={['entry-card', { editing: Boolean(editingTx) }]}
							aria-label={editingTx ? 'Edit transaction' : 'Add transaction'}
						>
							{#if editingTx}
								<div class="entry-head">
									<h2 class="entry-title">Edit transaction</h2>
								</div>
							{/if}
							{#key `${store.activeBook ?? ''}:${store.bookVersion}:${editingTx?.id ?? 'new'}`}
								<TxForm
									{store}
									host={extHost}
									tx={editingTx ?? undefined}
									inSheet={false}
									onSaved={closeEntry}
									onDeleted={closeEntry}
									onCancel={closeEntry}
								/>
							{/key}
						</section>
					{/snippet}
				</Home>
			{/if}

			{#if isPhone && !store.locked}
				{@render nav('bottom')}
			{/if}
			{#if csv?.kind === 'export' && !store.locked}
				<Export {store} host={extHost} onClose={() => (csv = null)} />
			{:else if csv?.kind === 'import' && !store.locked}
				<Import {store} host={extHost} file={csv} onClose={() => (csv = null)} />
			{/if}
		</div>
	{/if}
</main>

{#snippet entrySheet()}
	<Sheet
		open={sheetOpen}
		title={editingTx ? 'Edit transaction' : 'Add transaction'}
		onClose={closeEntry}
	>
		{#key `${store.activeBook ?? ''}:${store.bookVersion}:${editingTx?.id ?? 'new'}`}
			<TxForm
				{store}
				host={extHost}
				tx={editingTx ?? undefined}
				inSheet={true}
				onSaved={closeEntry}
				onDeleted={closeEntry}
				onCancel={closeEntry}
			/>
		{/key}
	</Sheet>
{/snippet}

{#snippet nav(where: 'top' | 'bottom')}
	<nav class={['tabs', where]} aria-label="Money sections">
		{#each TABS as t (t.id)}
			<button
				type="button"
				class={['tab', { on: tab === t.id }]}
				aria-current={tab === t.id ? 'page' : undefined}
				onclick={() => switchTab(t.id)}
			>
				{#if where === 'bottom'}
					{#if t.id === 'home'}
						<House size={20} strokeWidth={1.8} />
					{:else if t.id === 'transactions'}
						<List size={20} strokeWidth={1.8} />
					{:else if t.id === 'budgets'}
						<PiggyBank size={20} strokeWidth={1.8} />
					{:else}
						<SlidersHorizontal size={20} strokeWidth={1.8} />
					{/if}
				{/if}
				<span>{t.label}</span>
			</button>
		{/each}
	</nav>
{/snippet}

<style>
	.money {
		flex: 1;
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
		padding: 16px 16px calc(24px + env(safe-area-inset-bottom, 0px));
		background: var(--bg-primary);
		color: var(--text-main);
		font-family: var(--font-ui, system-ui, sans-serif);
		box-sizing: border-box;
	}

	.money.sheet-layout {
		padding-bottom: calc(88px + env(safe-area-inset-bottom, 0px));
	}

	.money[data-layout='phone'] {
		padding-bottom: calc(144px + env(safe-area-inset-bottom, 0px));
	}

	.tabs.top {
		display: flex;
		padding: 3px;
		gap: 3px;
		border-radius: var(--btn-radius, 9px);
		background: var(--bg-secondary);
		margin-left: auto;
	}

	.tabs.top .tab {
		font: inherit;
		font-size: 13px;
		font-weight: 600;
		min-height: calc(var(--btn-h-dense, 32px) - 6px);
		padding: 0 14px;
		border: 0;
		border-radius: calc(var(--btn-radius, 9px) - 2px);
		background: transparent;
		color: var(--text-muted, var(--text-main));
		cursor: pointer;
		transition: background-color var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.tabs.top .tab.on {
		background: var(--bg-primary);
		color: var(--text-strong, var(--text-main));
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
	}

	.tabs.bottom {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 15;
		display: flex;
		padding: 4px 8px env(safe-area-inset-bottom, 0px);
		background: var(--bg-secondary);
		border-top: 1px solid var(--table-line, rgba(128, 128, 128, 0.2));
	}

	.tabs.bottom .tab {
		flex: 1;
		font: inherit;
		font-size: 11.5px;
		font-weight: 600;
		min-height: max(52px, var(--tap, 44px));
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 2px;
		border: 0;
		background: transparent;
		color: var(--text-muted, var(--text-main));
		cursor: pointer;
		transition: transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.tabs.bottom .tab.on {
		color: var(--accent-ink, var(--accent));
	}

	.tab:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 1px;
	}

	.tabs.bottom .tab:active {
		transform: scale(var(--press-icon, 0.94));
	}

	@media (hover: hover) {
		.tabs.top .tab:not(.on):hover {
			background: var(--bg-hover, rgba(0, 0, 0, 0.05));
		}
	}

	:global(html[data-touch]) .tabs.top .tab {
		min-height: calc(var(--tap, 44px) - 6px);
	}

	.fab.above-tabs {
		bottom: calc(18px + 60px + env(safe-area-inset-bottom, 0px));
	}

	.center-shell {
		flex: 1;
		display: grid;
		place-items: center;
		padding: 12px 0;
	}

	.center-shell.inner {
		padding-top: 32px;
	}

	.card {
		width: min(440px, 100%);
		padding: 24px;
		border-radius: var(--dialog-radius, 14px);
		background: var(--bg-secondary);
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: 10px;
		box-sizing: border-box;
	}

	.form-card {
		align-items: stretch;
		text-align: left;
		gap: 12px;
	}

	.locked-card {
		padding: 28px 24px;
		gap: 12px;
	}

	.card-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.badge {
		width: 44px;
		height: 44px;
		display: grid;
		place-items: center;
		border-radius: 12px;
		background: var(--accent-soft, var(--bg-primary));
		color: var(--accent-ink, var(--accent));
		flex-shrink: 0;
	}

	.card-title {
		margin: 0;
		font-size: 20px;
		font-weight: 700;
		color: var(--text-strong, var(--text-main));
	}

	.muted {
		margin: 0;
		font-size: 13.5px;
		line-height: 1.45;
		color: var(--text-muted, var(--text-main));
	}

	.book-form {
		display: flex;
		flex-direction: column;
		gap: 14px;
		margin-top: 4px;
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.field-label {
		font-size: 12.5px;
		font-weight: 600;
		color: var(--text-muted, var(--text-main));
	}

	input[type='text'],
	select {
		font: inherit;
		font-size: 14.5px;
		color: var(--text-strong, var(--text-main));
		background: var(--bg-primary);
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.3));
		border-radius: var(--btn-radius, 9px);
		min-height: var(--btn-h, 36px);
		padding: 0 12px;
		box-sizing: border-box;
		width: 100%;
	}

	input[type='text']:focus-visible,
	select:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 0;
	}

	.privacy-group {
		margin: 0;
		padding: 12px;
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.25));
		border-radius: var(--btn-radius, 9px);
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.privacy-group legend {
		padding: 0 4px;
	}

	.toggle-row {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		cursor: pointer;
	}

	.toggle-row input[type='checkbox'] {
		margin: 2px 0 0;
		width: 18px;
		height: 18px;
		accent-color: var(--accent);
		flex-shrink: 0;
	}

	.toggle-text {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.toggle-title {
		font-size: 14px;
		font-weight: 600;
		color: var(--text-strong, var(--text-main));
	}

	.toggle-sub {
		font-size: 12.5px;
		color: var(--text-muted, var(--text-main));
	}

	.privacy-note {
		margin: 0;
		font-size: 12.5px;
		color: var(--text-faint, var(--text-muted, var(--text-main)));
	}

	.error {
		margin: 0;
		font-size: 13px;
		color: var(--danger, #c23b2b);
	}

	.form-actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
		margin-top: 4px;
	}

	.btn {
		font: inherit;
		font-size: 14px;
		font-weight: 600;
		min-height: var(--btn-h, 36px);
		padding: 0 14px;
		border-radius: var(--btn-radius, 9px);
		border: 1px solid transparent;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		cursor: pointer;
		transition:
			background-color var(--dur-fast, 120ms) var(--ease-out, ease),
			transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.btn.dense {
		min-height: var(--btn-h-dense, 32px);
		padding: 0 11px;
		font-size: 13px;
	}

	.btn.primary {
		background: var(--accent);
		color: var(--on-accent, #ffffff);
	}

	.btn.secondary {
		background: transparent;
		color: var(--text-main);
		border-color: var(--table-line, rgba(128, 128, 128, 0.35));
	}

	.icon-btn {
		width: var(--btn-h, 36px);
		height: var(--btn-h, 36px);
		display: grid;
		place-items: center;
		background: transparent;
		color: var(--text-muted, var(--text-main));
		border: 0;
		border-radius: var(--btn-radius, 9px);
		cursor: pointer;
		transition:
			background-color var(--dur-fast, 120ms) var(--ease-out, ease),
			transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	@media (hover: hover) {
		.btn.primary:hover:not(:disabled),
		.fab:hover {
			filter: brightness(0.95);
		}
		.btn.secondary:hover:not(:disabled),
		.icon-btn:hover:not(:disabled) {
			background: var(--bg-hover, rgba(0, 0, 0, 0.05));
		}
	}

	.btn:active:not(:disabled) {
		transform: scale(var(--press, 0.97));
	}

	.icon-btn:active:not(:disabled),
	.fab:active {
		transform: scale(var(--press-icon, 0.94));
	}

	.btn:focus-visible,
	.icon-btn:focus-visible,
	.fab:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 2px;
	}

	.btn:disabled,
	.icon-btn:disabled {
		opacity: 0.55;
		cursor: not-allowed;
	}

	.book-shell {
		width: min(920px, 100%);
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: 14px;
		flex: 1;
	}

	/* Transactions fill the view; the grid / list scroll inside it. */
	.book-shell.fill {
		width: min(1280px, 100%);
		min-height: 0;
	}

	.book-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
	}

	.book-title-row {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
		min-width: 0;
	}

	.header-icon {
		width: 34px;
		height: 34px;
		border-radius: 9px;
		display: grid;
		place-items: center;
		background: var(--accent-soft, var(--bg-secondary));
		color: var(--accent-ink, var(--accent));
		flex-shrink: 0;
	}

	.book-name {
		margin: 0;
		font-size: 20px;
		font-weight: 700;
		color: var(--text-strong, var(--text-main));
	}

	.book-switcher {
		width: auto;
		min-width: 150px;
		font-weight: 600;
		background: var(--bg-secondary);
	}

	.pill {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-size: 12px;
		font-weight: 600;
		padding: 3px 9px;
		border-radius: 999px;
		background: var(--bg-secondary);
		color: var(--text-muted, var(--text-main));
	}

	.entry-card {
		background: var(--bg-secondary);
		border-radius: var(--dialog-radius, 14px);
		padding: 16px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.entry-card.editing {
		outline: 2px solid var(--accent-soft, var(--accent));
	}

	.entry-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.entry-title {
		margin: 0;
		font-size: 13px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--accent-ink, var(--accent));
	}

	.fab {
		position: fixed;
		right: 18px;
		bottom: calc(18px + env(safe-area-inset-bottom, 0px));
		z-index: 20;
		width: max(54px, var(--tap, 44px));
		height: max(54px, var(--tap, 44px));
		border: 0;
		border-radius: 999px;
		background: var(--accent);
		color: var(--on-accent, #ffffff);
		box-shadow: var(--shadow-pane, 0 4px 16px rgba(0, 0, 0, 0.2));
		display: grid;
		place-items: center;
		cursor: pointer;
		transition:
			filter var(--dur-fast, 120ms) var(--ease-out, ease),
			transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	:global(html[data-touch]) input[type='text'],
	:global(html[data-touch]) select,
	:global(html[data-touch]) .btn,
	:global(html[data-touch]) .icon-btn {
		min-height: var(--tap, 44px);
	}

	:global(html[data-touch]) .icon-btn {
		width: var(--tap, 44px);
	}

	:global(html[data-touch]) .toggle-row {
		min-height: var(--tap, 44px);
		align-items: center;
	}
</style>
