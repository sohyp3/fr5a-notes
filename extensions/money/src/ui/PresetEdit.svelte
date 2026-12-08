<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import { untrack } from 'svelte';
	import type { ExtensionHost } from '../host';
	import { parseAmount, toDecimal } from '../ledger/amount';
	import type { PresetData, PresetSign } from '../ledger/ops';
	import type { Preset } from '../ledger/state';
	import type { MoneyStore } from '../store.svelte';
	import { presetPreview } from './manage';
	import Picker from './Picker.svelte';
	import type { PickerItem } from './picker';

	let {
		store,
		host,
		preset,
		onDone
	}: {
		store: MoneyStore;
		host: ExtensionHost;
		/** The preset to edit, or `null` to add a new one. */
		preset: Preset | null;
		/** Called after save (with the preset id) or delete (`null`). */
		onDone: (id: string | null) => void;
	} = $props();

	const initial = untrack(() => preset);
	const uid = initial?.id ?? 'new';

	let name = $state(initial?.name ?? '');
	let sign = $state<PresetSign>(initial?.sign ?? '-');
	let amountText = $state(initial?.amount ?? '');
	let fromId = $state(initial?.from ?? '');
	let toId = $state(initial?.to ?? '');
	let note = $state(initial?.note ?? '');
	let error = $state<string | null>(null);

	const current = $derived(initial ? (store.ledger.presets.get(initial.id) ?? null) : null);
	const isPhone = $derived(store.layout === 'phone');

	const accountItems = $derived(
		store.accounts
			.filter((a) => !a.archived || a.id === fromId || a.id === toId)
			.map((a): PickerItem => ({ id: a.id, label: a.name, group: 'account', meta: a.currency }))
	);
	function categoryItems(kind: 'expense' | 'income', keep: string): PickerItem[] {
		return store.categories
			.filter((c) => (c.kind === kind && !c.archived) || c.id === keep)
			.map((c): PickerItem => ({ id: c.id, label: c.name, group: 'category' }));
	}
	const fromItems = $derived(
		sign === '-' ? accountItems : [...categoryItems('income', fromId), ...accountItems]
	);
	const toItems = $derived(
		sign === '-' ? [...categoryItems('expense', toId), ...accountItems] : accountItems
	);

	const amountCurrency = $derived(
		store.ledger.accounts.get(fromId)?.currency ??
			store.ledger.accounts.get(toId)?.currency ??
			store.currency
	);

	function nameOf(id: string): string | undefined {
		if (!id) return undefined;
		return store.ledger.accounts.get(id)?.name ?? store.ledger.categories.get(id)?.name;
	}

	/** Canonical amount, `''` when empty, `null` when invalid. */
	const amount = $derived.by((): string | null => {
		if (!amountText.trim()) return '';
		const minor = parseAmount(amountText, amountCurrency);
		return minor === null || minor <= 0 ? null : toDecimal(minor, amountCurrency);
	});

	const preview = $derived(
		presetPreview({
			name,
			sign,
			amount: amount || undefined,
			fromName: nameOf(fromId),
			toName: nameOf(toId)
		})
	);

	function setSign(next: PresetSign): void {
		if (next === sign) return;
		sign = next;
		// A side that no longer fits the direction (an expense category as From…) is dropped.
		if (fromId && !fromItems.some((i) => i.id === fromId)) fromId = '';
		if (toId && !toItems.some((i) => i.id === toId)) toId = '';
	}

	function setSide(key: 'from' | 'to', id: string): void {
		if (key === 'from') fromId = id;
		else toId = id;
	}

	function save(event: SubmitEvent): void {
		event.preventDefault();
		const cleanName = name.trim();
		if (!cleanName) {
			error = 'Name the preset';
			return;
		}
		if (amount === null) {
			error = 'Amount must be greater than zero, or empty';
			return;
		}
		if (fromId && toId && fromId === toId) {
			error = 'From and To must be different';
			return;
		}
		error = null;
		const data: PresetData = { name: cleanName, sign };
		if (amount) data.amount = amount;
		if (fromId) data.from = fromId;
		if (toId) data.to = toId;
		if (note.trim()) data.note = note.trim();
		if (current) {
			store.editPreset(current.id, data);
			host.ui.notify('ok', 'Saved');
			onDone(current.id);
		} else {
			const id = store.addPreset(data);
			host.ui.notify('ok', `Added ${cleanName}`);
			onDone(id);
		}
	}

	async function remove(): Promise<void> {
		if (!current) return;
		const ok = await host.ui.confirm({
			title: `Delete “${current.name}”?`,
			message: 'Transactions added with it stay.',
			confirm: 'Delete',
			danger: true
		});
		if (!ok) return;
		store.removePreset(current.id);
		host.ui.notify('ok', 'Deleted');
		onDone(null);
	}
</script>

{#snippet side(key: 'from' | 'to', label: string, items: PickerItem[], value: string)}
	<div class="picker-line">
		<div class="picker-grow">
			<Picker
				id={`money-preset-${uid}-${key}`}
				{label}
				{value}
				{items}
				primaryGroup={(key === 'from') === (sign === '-') ? 'account' : 'category'}
				placeholder="Ask each time"
				phone={isPhone}
				{host}
				onSelect={(id) => setSide(key, id)}
			/>
		</div>
		{#if value}
			<button
				type="button"
				class="icon-btn clear"
				aria-label={`Clear ${label}`}
				onclick={() => setSide(key, '')}
			>
				<X size={16} strokeWidth={1.9} />
			</button>
		{/if}
	</div>
{/snippet}

<form class="edit-form" onsubmit={save} aria-label={initial ? 'Edit preset' : 'New preset'}>
	<p class="preview" aria-label="Preview">{preview}</p>

	<label class="field">
		<span class="field-label">Name</span>
		<input type="text" bind:value={name} placeholder="Coffee" autocomplete="off" />
	</label>

	<div class="field-row">
		<div class="segmented" role="group" aria-label="Direction">
			<button
				type="button"
				class={['seg', { on: sign === '-' }]}
				aria-pressed={sign === '-'}
				onclick={() => setSign('-')}
			>
				Money out
			</button>
			<button
				type="button"
				class={['seg', { on: sign === '+' }]}
				aria-pressed={sign === '+'}
				onclick={() => setSign('+')}
			>
				Money in
			</button>
		</div>

		<label class="field">
			<span class="field-label">Amount (optional)</span>
			<input
				type="text"
				inputmode="decimal"
				bind:value={amountText}
				placeholder="Ask each time"
				autocomplete="off"
				aria-invalid={amount === null || undefined}
			/>
		</label>
	</div>

	{@render side('from', 'From', fromItems, fromId)}
	{@render side('to', 'To', toItems, toId)}

	<label class="field">
		<span class="field-label">Note (optional)</span>
		<input type="text" bind:value={note} placeholder="Morning coffee" autocomplete="off" />
	</label>

	{#if error}
		<p class="error" role="alert">{error}</p>
	{/if}

	<div class="actions">
		{#if current}
			<button type="button" class="btn danger" onclick={() => void remove()}>Delete</button>
		{/if}
		<span class="spacer"></span>
		<button type="submit" class="btn primary">{current ? 'Save' : 'Add preset'}</button>
	</div>
</form>

<style>
	.preview {
		margin: 0;
		padding: 10px 12px;
		border-radius: var(--btn-radius, 9px);
		background: var(--bg-primary);
		font-size: 14px;
		font-weight: 600;
		color: var(--text-strong, var(--text-main));
		overflow-wrap: anywhere;
	}

	.segmented {
		align-self: end;
		display: inline-flex;
		padding: 3px;
		gap: 3px;
		border-radius: var(--btn-radius, 9px);
		background: var(--bg-primary);
	}

	.seg {
		font: inherit;
		font-size: 13px;
		font-weight: 600;
		min-height: calc(var(--btn-h, 36px) - 6px);
		padding: 0 12px;
		border: 0;
		border-radius: calc(var(--btn-radius, 9px) - 2px);
		background: transparent;
		color: var(--text-muted, var(--text-main));
		cursor: pointer;
		transition: background-color var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.seg.on {
		background: var(--bg-secondary);
		color: var(--text-strong, var(--text-main));
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
	}

	.seg:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 1px;
	}

	.picker-line {
		display: flex;
		align-items: flex-end;
		gap: 6px;
	}

	.picker-grow {
		flex: 1;
		min-width: 0;
	}

	:global(html[data-touch]) .seg {
		min-height: calc(var(--tap, 44px) - 6px);
	}
</style>
