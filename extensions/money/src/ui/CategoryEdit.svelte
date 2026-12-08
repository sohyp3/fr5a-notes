<script lang="ts">
	import { untrack } from 'svelte';
	import type { ExtensionHost } from '../host';
	import type { CategoryData, CategoryKind } from '../ledger/ops';
	import { refCount, type Category } from '../ledger/state';
	import type { MoneyStore } from '../store.svelte';

	let {
		store,
		host,
		category,
		onDone
	}: {
		store: MoneyStore;
		host: ExtensionHost;
		/** The category to edit, or `null` to add a new one. */
		category: Category | null;
		/** Called after save (with the category id) or delete (`null`). */
		onDone: (id: string | null) => void;
	} = $props();

	const initial = untrack(() => category);

	let name = $state(initial?.name ?? '');
	let kind = $state<CategoryKind>(initial?.kind ?? 'expense');
	let error = $state<string | null>(null);

	const current = $derived(initial ? (store.ledger.categories.get(initial.id) ?? null) : null);
	const uses = $derived(current ? refCount(store.ledger, current.id) : 0);

	function dataOf(c: Category): CategoryData {
		const data: CategoryData = { name: c.name, kind: c.kind };
		if (c.archived) data.archived = true;
		return data;
	}

	function save(event: SubmitEvent): void {
		event.preventDefault();
		const cleanName = name.trim();
		if (!cleanName) {
			error = 'Name the category';
			return;
		}
		error = null;
		if (current) {
			store.editCategory(current.id, { ...dataOf(current), name: cleanName, kind });
			host.ui.notify('ok', 'Saved');
			onDone(current.id);
		} else {
			const id = store.addCategory({ name: cleanName, kind });
			host.ui.notify('ok', `Added ${cleanName}`);
			onDone(id);
		}
	}

	function toggleArchived(): void {
		if (!current) return;
		const archiving = !current.archived;
		const data = dataOf(current);
		if (archiving) data.archived = true;
		else delete data.archived;
		store.editCategory(current.id, data);
		host.ui.notify('ok', archiving ? 'Archived' : 'Restored');
	}

	async function remove(): Promise<void> {
		if (!current || uses > 0) return;
		const ok = await host.ui.confirm({
			title: `Delete “${current.name}”?`,
			message: 'No transactions use this category.',
			confirm: 'Delete',
			danger: true
		});
		if (!ok) return;
		store.removeCategory(current.id);
		host.ui.notify('ok', 'Deleted');
		onDone(null);
	}
</script>

<form class="edit-form" onsubmit={save} aria-label={initial ? 'Edit category' : 'New category'}>
	<label class="field">
		<span class="field-label">Name</span>
		<input type="text" bind:value={name} placeholder="Groceries" autocomplete="off" />
	</label>

	<label class="field">
		<span class="field-label">Kind</span>
		<select bind:value={kind}>
			<option value="expense">Expense</option>
			<option value="income">Income</option>
		</select>
	</label>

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
		<button type="submit" class="btn primary">{current ? 'Save' : 'Add category'}</button>
	</div>

	{#if current && uses > 0}
		<p class="hint">
			Used by {uses}
			{uses === 1 ? 'transaction' : 'transactions'}, so it can't be deleted. Archive it to hide it
			from pickers; its history stays.
		</p>
	{:else if current?.archived}
		<p class="hint">Archived: hidden from pickers.</p>
	{/if}
</form>
