<script lang="ts">
	import FolderOpen from '@lucide/svelte/icons/folder-open';
	import { untrack } from 'svelte';
	import type { ExtensionHost } from '../host';
	import type { MoneyStore } from '../store.svelte';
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
				<span class="toggle-title">Keep out of all AI chats</span>
				<span class="toggle-sub">On this device, no AI (local ones too) sees this book</span>
			</span>
		</label>
		{#if !store.encryptionReady}
			<p class="hint">
				Encryption isn't set up on this device yet. Turning either on first asks you to set it up.
			</p>
		{/if}
	</section>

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
