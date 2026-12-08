<script lang="ts">
	import { untrack } from 'svelte';
	import type { ExtensionHost } from '../host';
	import type { AccountData, AccountKind } from '../ledger/ops';
	import { accountData, refCount, type Account } from '../ledger/state';
	import type { MoneyStore } from '../store.svelte';
	import { CURRENCIES, currencyCode } from './currencies';
	import { openingFromInput, openingInput } from './manage';

	let {
		store,
		host,
		account,
		onDone
	}: {
		store: MoneyStore;
		host: ExtensionHost;
		/** The account to edit, or `null` to add a new one. */
		account: Account | null;
		/** Called after save (with the account id) or delete (`null`). */
		onDone: (id: string | null) => void;
	} = $props();

	const initial = untrack(() => account);
	const startCurrency = untrack(() => initial?.currency ?? store.currency);

	let name = $state(initial?.name ?? '');
	let kind = $state<AccountKind>(initial?.kind ?? 'asset');
	let currencyText = $state(startCurrency);
	let openingText = $state(
		initial ? openingInput(initial.kind, initial.opening, initial.currency) : ''
	);
	let error = $state<string | null>(null);

	/** Live copy from the ledger, so archive state and usage follow other edits. */
	const current = $derived(initial ? (store.ledger.accounts.get(initial.id) ?? null) : null);
	const uses = $derived(current ? refCount(store.ledger, current.id) : 0);
	const listId = $derived(`money-currencies-${initial?.id ?? 'new'}`);

	function save(event: SubmitEvent): void {
		event.preventDefault();
		const cleanName = name.trim();
		if (!cleanName) {
			error = 'Name the account';
			return;
		}
		const currency = current && uses > 0 ? current.currency : currencyCode(currencyText);
		if (!currency) {
			error = 'Currency must be a 3-letter code, like USD';
			return;
		}
		const opening = openingFromInput(kind, openingText, currency);
		if (opening === null) {
			error = kind === 'liability' ? 'Enter how much you owe' : 'Enter an opening balance';
			return;
		}
		error = null;
		const fields = { name: cleanName, kind, currency, opening };
		if (current) {
			const data: AccountData = { ...accountData(current), ...fields };
			store.editAccount(current.id, data);
			host.ui.notify('ok', 'Saved');
			onDone(current.id);
		} else {
			const id = store.addAccount(fields);
			host.ui.notify('ok', `Added ${cleanName}`);
			onDone(id);
		}
	}

	function toggleArchived(): void {
		if (!current) return;
		const archiving = !current.archived;
		const data = accountData(current);
		if (archiving) data.archived = true;
		else delete data.archived;
		store.editAccount(current.id, data);
		host.ui.notify('ok', archiving ? 'Archived' : 'Restored');
	}

	async function remove(): Promise<void> {
		if (!current || uses > 0) return;
		const ok = await host.ui.confirm({
			title: `Delete “${current.name}”?`,
			message: 'No transactions use this account.',
			confirm: 'Delete',
			danger: true
		});
		if (!ok) return;
		store.removeAccount(current.id);
		host.ui.notify('ok', 'Deleted');
		onDone(null);
	}
</script>

<form class="edit-form" onsubmit={save} aria-label={initial ? 'Edit account' : 'New account'}>
	<label class="field">
		<span class="field-label">Name</span>
		<input type="text" bind:value={name} placeholder="Checking" autocomplete="off" />
	</label>

	<div class="field-row">
		<label class="field">
			<span class="field-label">Kind</span>
			<select bind:value={kind}>
				<option value="asset">Asset</option>
				<option value="liability">Credit card</option>
			</select>
		</label>

		<label class="field">
			<span class="field-label">Currency</span>
			<input
				type="text"
				bind:value={currencyText}
				list={listId}
				maxlength="3"
				autocomplete="off"
				autocapitalize="characters"
				spellcheck="false"
				disabled={Boolean(current && uses > 0)}
			/>
			<datalist id={listId}>
				{#each CURRENCIES as code (code)}
					<option value={code}></option>
				{/each}
			</datalist>
		</label>
	</div>

	<label class="field">
		<span class="field-label">{kind === 'liability' ? 'Currently owe' : 'Opening balance'}</span>
		<input
			type="text"
			inputmode="decimal"
			bind:value={openingText}
			placeholder="0.00"
			autocomplete="off"
		/>
	</label>
	{#if kind === 'liability'}
		<p class="hint">Saved as a negative balance: what you owe.</p>
	{/if}

	{#if error}
		<p class="error" role="alert">{error}</p>
	{/if}

	<div class="actions">
		{#if current}
			<button type="button" class="btn secondary" onclick={toggleArchived}>
				{current.archived ? 'Unarchive' : 'Archive'}
			</button>
			{#if uses === 0}
				<button type="button" class="btn danger" onclick={() => void remove()}>Delete</button>
			{/if}
		{/if}
		<span class="spacer"></span>
		<button type="submit" class="btn primary">{current ? 'Save' : 'Add account'}</button>
	</div>

	{#if current && uses > 0}
		<p class="hint">
			Used by {uses}
			{uses === 1 ? 'entry' : 'entries'}, so its currency can't change and it can't be deleted.
			Archive it to hide it from pickers and totals; its history stays.
		</p>
	{:else if current?.archived}
		<p class="hint">Archived: hidden from pickers and totals.</p>
	{/if}
</form>
