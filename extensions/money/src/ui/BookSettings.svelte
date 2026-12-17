<script lang="ts">
	import FolderOpen from '@lucide/svelte/icons/folder-open';
	import { untrack } from 'svelte';
	import type { ExtensionHost } from '../host';
	import type { MoneyStore } from '../store.svelte';
	import type { WidgetMode } from '../widget';
	import { CURRENCIES, currencyCode } from './currencies';

	let { store, host, onImport }: { store: MoneyStore; host: ExtensionHost; onImport: () => void } =
		$props();

	const s = untrack(() => store);

	let busy = $state(false);
	let labelText = $state(s.deviceLabel);
	let rootText = $state(s.root);

	const currencies = $derived(
		(CURRENCIES as readonly string[]).includes(store.currency)
			? CURRENCIES
			: [store.currency, ...CURRENCIES]
	);

	function setCurrency(event: Event): void {
		const code = currencyCode((event.currentTarget as HTMLSelectElement).value);
		if (!code || code === store.currency) return;
		store.editBook({ currency: code });
		host.ui.notify('ok', `Default currency: ${code}`);
	}

	/** Run a privacy change, then put the checkbox back to what the host actually did. */
	async function privacy(event: Event, kind: 'encrypt' | 'hide'): Promise<void> {
		const box = event.currentTarget as HTMLInputElement;
		const book = store.activeBook;
		if (!book || busy) return;
		busy = true;
		try {
			if (kind === 'encrypt') await store.setEncrypted(book, box.checked);
			else await store.setHiddenFromAi(book, box.checked);
		} finally {
			busy = false;
			box.checked =
				kind === 'encrypt' ? store.activePrivacy.encrypted : store.activePrivacy.hiddenFromAi;
		}
	}

	// Home-screen widget (only where the host has one: Android).
	const widgetMode = $derived<WidgetMode>(
		store.widget?.book && store.widget.book === store.activeBook
			? store.widget.showBalances
				? 'balances'
				: 'add'
			: 'off'
	);
	const widgetBook = $derived(store.widget?.book);
	const starred = $derived(store.widget?.accounts ?? []);
	const balancesLocked = $derived(
		widgetMode === 'balances' && store.activePrivacy.encrypted && !store.widget?.plainBalances
	);

	async function confirmPlainBalances(): Promise<boolean> {
		return host.ui.confirm({
			title: 'Show balances on the home screen?',
			message: 'Balances will be stored unencrypted for the widget.',
			confirm: 'Show balances'
		});
	}

	async function setWidgetMode(event: Event): Promise<void> {
		const select = event.currentTarget as HTMLSelectElement;
		const mode = select.value as WidgetMode;
		const book = store.activeBook;
		if (!book) return;
		if (mode === 'off') {
			store.setWidget(undefined);
			return;
		}
		const same = store.widget?.book === book;
		let plain = same && store.widget?.plainBalances === true;
		if (mode === 'balances' && store.activePrivacy.encrypted && !plain) {
			plain = await confirmPlainBalances();
			if (!plain) {
				select.value = widgetMode;
				return;
			}
		}
		store.setWidget({
			book,
			showBalances: mode === 'balances',
			accounts: same ? store.widget?.accounts : undefined,
			plainBalances: plain || undefined
		});
	}

	async function allowPlainBalances(): Promise<void> {
		if (!store.widget?.book) return;
		if (!(await confirmPlainBalances())) return;
		store.setWidget({ ...store.widget, plainBalances: true });
	}

	function starAccount(id: string, on: boolean): void {
		const next = starred.filter((a) => a !== id);
		if (on) next.push(id);
		store.setWidget({ ...store.widget, accounts: next.slice(0, 2) });
	}

	function saveLabel(): void {
		store.setDeviceLabel(labelText);
		labelText = store.deviceLabel;
	}

	async function saveRoot(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy) return;
		busy = true;
		try {
			await store.setRoot(rootText);
			rootText = store.root;
			host.ui.notify('ok', `Money folder: ${store.root}/`);
		} finally {
			busy = false;
		}
	}
</script>

<div class="book-settings">
	<section class="group" aria-label="This book">
		<h3 class="group-title">This book</h3>
		<div class="folder-line">
			<FolderOpen size={16} strokeWidth={1.8} />
			<span class="folder-path">{store.activeFolder}/</span>
		</div>
		<p class="hint">To rename or delete a book, change its folder in your notes folder.</p>

		<label class="field">
			<span class="field-label">Default currency</span>
			<select value={store.currency} onchange={setCurrency}>
				{#each currencies as code (code)}
					<option value={code}>{code}</option>
				{/each}
			</select>
		</label>

		<label class="toggle-row">
			<input
				type="checkbox"
				checked={store.activePrivacy.encrypted}
				disabled={busy || store.activePrivacy.hiddenFromAi}
				onchange={(e) => void privacy(e, 'encrypt')}
			/>
			<span class="toggle-text">
				<span class="toggle-title">Encrypt this book</span>
				<span class="toggle-sub">Save and sync its logs as ciphertext</span>
			</span>
		</label>

		<label class="toggle-row">
			<input
				type="checkbox"
				checked={store.activePrivacy.hiddenFromAi}
				disabled={busy}
				onchange={(e) => void privacy(e, 'hide')}
			/>
			<span class="toggle-text">
				<span class="toggle-title">Hide from AI</span>
				<span class="toggle-sub">Keep this book out of cloud AI</span>
			</span>
		</label>
		<p class="hint">Hiding from AI also encrypts the book. Local AI models can still read it.</p>

		<label class="toggle-row">
			<input
				type="checkbox"
				checked={store.activeBook ? store.isAiBlocked(store.activeBook) : false}
				disabled={busy || !store.activeBook}
				onchange={(e) => {
					if (store.activeBook) void store.setAiBlocked(store.activeBook, e.currentTarget.checked);
				}}
			/>
			<span class="toggle-text">
				<span class="toggle-title">Keep out of this device's AI chats</span>
				<span class="toggle-sub"
					>Local models included. An AI with its own copy of your notes still sees it: hide the book
					from cloud AI for that</span
				>
			</span>
		</label>
		{#if !store.encryptionReady}
			<p class="hint">
				Encryption isn't set up on this device yet. Turning either on first asks you to set it up.
			</p>
		{/if}
	</section>

	{#if host.widget}
		<section class="group" aria-label="Home-screen widget">
			<h3 class="group-title">Home-screen widget</h3>
			<label class="field">
				<span class="field-label">Widget</span>
				<select value={widgetMode} onchange={(e) => void setWidgetMode(e)}>
					<option value="off">Off</option>
					<option value="add">Quick add</option>
					<option value="balances">Quick add + balances</option>
				</select>
			</label>
			{#if balancesLocked}
				<p class="hint">This book is encrypted, so the widget hides balances until you allow it.</p>
				<button
					type="button"
					class="btn secondary import-btn"
					onclick={() => void allowPlainBalances()}
				>
					Show balances on home screen
				</button>
			{/if}
			{#if widgetMode === 'balances'}
				<p class="hint">Also show (up to 2):</p>
				{#each store.accounts.filter((a) => !a.archived) as acc (acc.id)}
					<label class="toggle-row">
						<input
							type="checkbox"
							checked={starred.includes(acc.id)}
							disabled={!starred.includes(acc.id) && starred.length >= 2}
							onchange={(e) => starAccount(acc.id, e.currentTarget.checked)}
						/>
						<span class="toggle-title">{acc.name}</span>
					</label>
				{/each}
			{:else if widgetBook && widgetBook !== store.activeBook}
				<p class="hint">It shows {widgetBook}. Turning it on here moves it to this book.</p>
			{/if}
		</section>
	{/if}

	<section class="group" aria-label="Import">
		<h3 class="group-title">Import</h3>
		<button type="button" class="btn secondary import-btn" onclick={onImport}> Import CSV… </button>
		<p class="hint">
			A bank export (you map its columns) or a Money export (updates transactions by id).
		</p>
	</section>

	<section class="group" aria-label="This device">
		<h3 class="group-title">This device</h3>
		<label class="field">
			<span class="field-label">Device label</span>
			<input
				type="text"
				bind:value={labelText}
				autocomplete="off"
				onchange={saveLabel}
				onkeydown={(e) => {
					if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
				}}
			/>
		</label>
		<p class="hint">Names this device's log in each book.</p>

		<form class="root-form" onsubmit={(e) => void saveRoot(e)}>
			<label class="field">
				<span class="field-label">Money folder</span>
				<input type="text" bind:value={rootText} autocomplete="off" spellcheck="false" />
			</label>
			<button
				type="submit"
				class="btn secondary"
				disabled={busy || rootText.trim() === store.root || !rootText.trim()}
			>
				Change
			</button>
		</form>
		<p class="hint">Each book is a subfolder of it. Changing it looks for books there instead.</p>
	</section>
</div>

<style>
	.book-settings {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.group {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 14px;
		border-radius: var(--dialog-radius, 14px);
		background: var(--bg-secondary);
	}

	.group-title {
		margin: 0;
		font-size: 12.5px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--text-muted, var(--text-main));
	}

	.folder-line {
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--text-muted, var(--text-main));
	}

	.folder-path {
		font-family: var(--font-mono, ui-monospace, monospace);
		font-size: 13px;
		color: var(--text-strong, var(--text-main));
		overflow-wrap: anywhere;
	}

	.root-form {
		display: flex;
		align-items: flex-end;
		gap: 8px;
	}

	.import-btn {
		align-self: flex-start;
	}

	.root-form .field {
		flex: 1;
		min-width: 0;
	}
</style>
