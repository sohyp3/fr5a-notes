<script lang="ts">
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import Undo2 from '@lucide/svelte/icons/undo-2';
	import { onDestroy, tick, untrack } from 'svelte';
	import type { ExtensionHost } from '../host';
	import { formatAmount, parseAmount, toDecimal } from '../ledger/amount';
	import type { PresetSign, TxData } from '../ledger/ops';
	import { currencyOf, txKind, usage, validateTx, type Preset, type Tx } from '../ledger/state';
	import type { MoneyStore } from '../store.svelte';
	import type { PickerItem } from './picker';
	import Picker from './Picker.svelte';

	let {
		store,
		host,
		tx = undefined,
		inSheet = false,
		onSaved,
		onDeleted,
		onCancel
	}: {
		store: MoneyStore;
		host: ExtensionHost;
		tx?: Tx;
		inSheet?: boolean;
		onSaved?: () => void;
		onDeleted?: () => void;
		onCancel?: () => void;
	} = $props();

	function localDateOffset(daysAgo = 0): string {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- ephemeral local calendar date, not reactive
		const d = new Date();
		d.setDate(d.getDate() - daysAgo);
		const y = String(d.getFullYear()).padStart(4, '0');
		const m = String(d.getMonth() + 1).padStart(2, '0');
		const day = String(d.getDate()).padStart(2, '0');
		return `${y}-${m}-${day}`;
	}

	const initialTx = untrack(() => tx);
	const initialStore = untrack(() => store);
	const editing = Boolean(initialTx);

	function defaultAccountId(): string {
		if (initialStore.lastFrom && initialStore.ledger.accounts.has(initialStore.lastFrom)) {
			const acc = initialStore.ledger.accounts.get(initialStore.lastFrom);
			if (acc && !acc.archived) return acc.id;
		}
		const firstActive = initialStore.accounts.find((a) => !a.archived);
		return firstActive?.id ?? '';
	}

	function initialSign(): PresetSign {
		if (!initialTx) return '-';
		return txKind(initialStore.ledger, initialTx) === 'income' ? '+' : '-';
	}

	function initialAmountText(): string {
		if (!initialTx) return '';
		const cur =
			currencyOf(initialStore.ledger, initialTx.from) ??
			currencyOf(initialStore.ledger, initialTx.to) ??
			initialStore.currency;
		return toDecimal(initialTx.amount, cur);
	}

	function initialToAmountText(): string {
		if (!initialTx || initialTx.toAmount === undefined) return '';
		const cur = currencyOf(initialStore.ledger, initialTx.to) ?? initialStore.currency;
		return toDecimal(initialTx.toAmount, cur);
	}

	let sign = $state<PresetSign>(initialSign());
	let amountText = $state(initialAmountText());
	let fromId = $state(initialTx ? initialTx.from : defaultAccountId());
	let toId = $state(initialTx ? initialTx.to : '');
	let toAmountText = $state(initialToAmountText());
	let dateValue = $state(initialTx ? initialTx.date : localDateOffset(0));
	let noteText = $state(initialTx?.note ?? '');

	let fromBlurInvalid = $state(false);
	let toBlurInvalid = $state(false);
	let amountError = $state<string | null>(null);
	let fromError = $state<string | null>(null);
	let toError = $state<string | null>(null);
	let toAmountError = $state<string | null>(null);
	let dateError = $state<string | null>(null);

	let undoVisible = $state(false);
	let undoTimer: ReturnType<typeof setTimeout> | null = null;

	let formEl = $state<HTMLFormElement | null>(null);
	let amountInput = $state<HTMLInputElement | null>(null);
	let toAmountInput = $state<HTMLInputElement | null>(null);
	let dateInput = $state<HTMLInputElement | null>(null);
	let noteInput = $state<HTMLInputElement | null>(null);
	let fromPicker = $state<Picker | null>(null);
	let toPicker = $state<Picker | null>(null);

	onDestroy(() => {
		if (undoTimer) clearTimeout(undoTimer);
	});

	const todayStr = $derived(localDateOffset(0));
	const yesterdayStr = $derived(localDateOffset(1));
	const isPhone = $derived(store.layout === 'phone');

	// Recomputes only when `store.ledger` changes, never per keystroke.
	const usageCounts = $derived(usage(store.ledger));

	const sortedPresets = $derived.by((): Preset[] => {
		if (editing) return [];
		return [...store.presets].sort((a, b) => {
			const diff = (usageCounts.get(b.id) ?? 0) - (usageCounts.get(a.id) ?? 0);
			if (diff !== 0) return diff;
			return a.name.localeCompare(b.name);
		});
	});

	const accountItems = $derived.by((): PickerItem[] => {
		const out: PickerItem[] = [];
		for (const acc of store.accounts) {
			if (acc.archived && acc.id !== fromId && acc.id !== toId) continue;
			out.push({
				id: acc.id,
				label: acc.name,
				group: 'account',
				meta: acc.currency,
				boost: usageCounts.get(acc.id) ?? 0
			});
		}
		return out;
	});

	const expenseCategoryItems = $derived.by((): PickerItem[] => {
		const out: PickerItem[] = [];
		for (const cat of store.categories) {
			if (cat.kind !== 'expense' && cat.id !== toId) continue;
			if (cat.archived && cat.id !== toId) continue;
			out.push({
				id: cat.id,
				label: cat.name,
				group: 'category',
				boost: usageCounts.get(cat.id) ?? 0
			});
		}
		return out;
	});

	const incomeCategoryItems = $derived.by((): PickerItem[] => {
		const out: PickerItem[] = [];
		for (const cat of store.categories) {
			if (cat.kind !== 'income' && cat.id !== fromId) continue;
			if (cat.archived && cat.id !== fromId) continue;
			out.push({
				id: cat.id,
				label: cat.name,
				group: 'category',
				boost: usageCounts.get(cat.id) ?? 0
			});
		}
		return out;
	});

	const fromItems = $derived(
		sign === '-' ? accountItems : [...incomeCategoryItems, ...accountItems]
	);
	const toItems = $derived(
		sign === '-' ? [...expenseCategoryItems, ...accountItems] : accountItems
	);

	const fromAccount = $derived(store.ledger.accounts.get(fromId) ?? null);
	const toAccount = $derived(store.ledger.accounts.get(toId) ?? null);
	const crossCurrency = $derived(
		Boolean(fromAccount && toAccount && fromAccount.currency !== toAccount.currency)
	);
	const amountCurrency = $derived(fromAccount?.currency ?? toAccount?.currency ?? store.currency);
	const toCurrency = $derived(toAccount?.currency ?? store.currency);

	function autoFocusAmount(el: HTMLInputElement): void {
		if (!editing) {
			el.focus();
		}
	}

	function clearErrors(): void {
		amountError = null;
		fromError = null;
		toError = null;
		toAmountError = null;
		dateError = null;
	}

	function setSign(next: PresetSign): void {
		if (sign === next) return;
		const prevFromIsAcc = store.ledger.accounts.has(fromId);
		const prevToIsAcc = store.ledger.accounts.has(toId);
		sign = next;
		if (next === '+') {
			// Money in: From = income/accounts, To = accounts.
			if (prevFromIsAcc && !prevToIsAcc) {
				toId = fromId;
				fromId = '';
			} else if (!prevToIsAcc) {
				toId = defaultAccountId();
			}
		} else {
			// Money out: From = accounts, To = categories/accounts.
			if (prevToIsAcc && !prevFromIsAcc) {
				fromId = toId;
				toId = '';
			} else if (!prevFromIsAcc) {
				fromId = defaultAccountId();
			}
		}
		fromError = null;
		toError = null;
		void tick().then(() => {
			fromPicker?.syncFromValue();
			toPicker?.syncFromValue();
		});
	}

	function handleAmountKeydown(event: KeyboardEvent): void {
		if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
			event.preventDefault();
			focusAfterAmount();
			return;
		}
		if (event.key === '+' || event.key === '-' || event.key === '−') {
			const el = event.currentTarget as HTMLInputElement;
			const start = el.selectionStart ?? 0;
			const end = el.selectionEnd ?? 0;
			const replacesAll = start === 0 && end === el.value.length;
			if (el.value === '' || replacesAll) {
				event.preventDefault();
				if (replacesAll) amountText = '';
				setSign(event.key === '+' ? '+' : '-');
			}
		}
	}

	function handleAmountInput(event: Event): void {
		const el = event.currentTarget as HTMLInputElement;
		const val = el.value;
		amountError = null;
		// Mobile soft-keyboard fallback when keydown reports 'Unidentified'.
		if (val === '+' || val === '-' || val === '−') {
			setSign(val === '+' ? '+' : '-');
			amountText = '';
			el.value = '';
			return;
		}
		amountText = val;
	}

	function focusAfterAmount(): void {
		if (!fromId) {
			fromPicker?.focus();
		} else if (!toId) {
			toPicker?.focus();
		} else if (crossCurrency && !toAmountText.trim()) {
			toAmountInput?.focus();
		} else {
			noteInput?.focus();
		}
	}

	function focusAfterFrom(): void {
		toPicker?.focus();
	}

	function focusAfterTo(): void {
		void tick().then(() => {
			if (crossCurrency) {
				toAmountInput?.focus();
			} else {
				noteInput?.focus();
			}
		});
	}

	function handleCreateFrom(label: string): string | null {
		if (sign === '-') {
			return store.addAccount({
				name: label,
				kind: 'asset',
				currency: store.currency,
				opening: toDecimal(0, store.currency)
			});
		}
		return store.addCategory({ name: label, kind: 'income' });
	}

	function handleCreateTo(label: string): string | null {
		if (sign === '+') {
			return store.addAccount({
				name: label,
				kind: 'asset',
				currency: store.currency,
				opening: toDecimal(0, store.currency)
			});
		}
		return store.addCategory({ name: label, kind: 'expense' });
	}

	async function applyPreset(preset: Preset): Promise<void> {
		clearErrors();
		sign = preset.sign;
		amountText = preset.amount ?? '';
		if (preset.from !== undefined) {
			fromId = preset.from;
		} else if (preset.sign === '-') {
			fromId = defaultAccountId();
		} else {
			fromId = '';
		}
		if (preset.to !== undefined) {
			toId = preset.to;
		} else if (preset.sign === '+') {
			toId = defaultAccountId();
		} else {
			toId = '';
		}
		toAmountText = '';
		noteText = preset.note ?? '';

		await tick();
		fromPicker?.syncFromValue();
		toPicker?.syncFromValue();

		// Focus the first empty field.
		if (!amountText.trim()) {
			amountInput?.focus();
		} else if (!fromId) {
			fromPicker?.focus();
		} else if (!toId) {
			toPicker?.focus();
		} else if (crossCurrency && !toAmountText.trim()) {
			toAmountInput?.focus();
		} else {
			noteInput?.focus();
		}
	}

	function handleWindowKeydown(event: KeyboardEvent): void {
		if (event.defaultPrevented || !formEl || formEl.offsetParent === null) return;
		if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
			const target = event.target as Node | null;
			if (target && !formEl.contains(target)) return;
			event.preventDefault();
			submitForm();
			return;
		}
		if (event.key === 'Escape' && (editing || inSheet)) {
			event.preventDefault();
			onCancel?.();
		}
	}

	function nameOfRef(id: string): string {
		return store.ledger.accounts.get(id)?.name ?? store.ledger.categories.get(id)?.name ?? id;
	}

	function showUndoWindow(): void {
		undoVisible = true;
		if (undoTimer) clearTimeout(undoTimer);
		undoTimer = setTimeout(() => {
			undoVisible = false;
			undoTimer = null;
		}, 5000);
	}

	function handleUndo(): void {
		if (undoTimer) {
			clearTimeout(undoTimer);
			undoTimer = null;
		}
		undoVisible = false;
		if (store.undoLast()) {
			host.ui.notify('ok', 'Undone');
		}
	}

	function submitForm(): void {
		clearErrors();

		// Resolve any uncommitted text if submitted via Mod+Enter while focused in a picker.
		const fromOk = fromPicker ? fromPicker.commitPending() : !fromBlurInvalid;
		const toOk = toPicker ? toPicker.commitPending() : !toBlurInvalid;

		const amountMinor = parseAmount(amountText, amountCurrency);
		if (amountMinor === null || amountMinor <= 0) {
			amountError = 'Amount must be greater than zero';
			amountInput?.focus();
			return;
		}

		if (!fromOk || fromBlurInvalid) {
			fromError = 'Pick a valid source';
			fromPicker?.focus();
			return;
		}

		if (!toOk || toBlurInvalid) {
			toError = 'Pick a valid destination';
			toPicker?.focus();
			return;
		}

		const toAmountMinor = crossCurrency ? parseAmount(toAmountText, toCurrency) : undefined;
		const validationError = validateTx(store.ledger, {
			date: dateValue,
			amount: amountMinor,
			from: fromId,
			to: toId,
			toAmount: crossCurrency ? toAmountMinor : undefined
		});

		if (validationError) {
			if (/date/i.test(validationError)) {
				dateError = validationError;
				dateInput?.focus();
			} else if (/destination amount/i.test(validationError)) {
				toAmountError = validationError;
				toAmountInput?.focus();
			} else if (/amount/i.test(validationError)) {
				amountError = validationError;
				amountInput?.focus();
			} else if (/source/i.test(validationError) && !/different/i.test(validationError)) {
				fromError = validationError;
				fromPicker?.focus();
			} else {
				toError = validationError;
				toPicker?.focus();
			}
			return;
		}

		const txData: TxData = {
			date: dateValue,
			amount: toDecimal(amountMinor, amountCurrency),
			from: fromId,
			to: toId
		};
		if (crossCurrency && typeof toAmountMinor === 'number') {
			txData.toAmount = toDecimal(toAmountMinor, toCurrency);
		}
		const cleanNote = noteText.trim();
		if (cleanNote) txData.note = cleanNote;
		if (initialTx?.recon) txData.recon = initialTx.recon;

		if (initialTx) {
			store.editTx(initialTx.id, txData);
			host.ui.notify('ok', 'Saved');
			onSaved?.();
			return;
		}

		store.addTx(txData);
		if (store.ledger.accounts.has(fromId)) {
			store.setLastFrom(fromId);
		}

		const formatted = formatAmount(amountMinor, amountCurrency);
		const prefix = sign === '+' ? '+' : '−';
		const labelTarget = sign === '+' ? nameOfRef(fromId) : nameOfRef(toId);
		host.ui.notify('ok', `Added ${prefix}${formatted} · ${labelTarget}`);

		// Stay open for the next transaction: keep sign / from / date, clear amount / to / note.
		amountText = '';
		toId = sign === '+' ? toId : '';
		if (sign === '+') fromId = '';
		toAmountText = '';
		noteText = '';
		clearErrors();
		showUndoWindow();

		void tick().then(() => {
			fromPicker?.syncFromValue();
			toPicker?.syncFromValue();
			amountInput?.focus();
		});
	}

	async function handleDelete(): Promise<void> {
		if (!initialTx) return;
		const confirmed = await host.ui.confirm({
			title: 'Delete transaction?',
			message: `${nameOfRef(initialTx.from)} → ${nameOfRef(initialTx.to)}`,
			confirm: 'Delete',
			danger: true
		});
		if (!confirmed) return;
		store.removeTx(initialTx.id);
		host.ui.notify('ok', 'Deleted');
		onDeleted?.();
	}

	function handleSubmit(event: SubmitEvent): void {
		event.preventDefault();
		submitForm();
	}
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<form
	bind:this={formEl}
	class={['tx-form', { 'in-sheet': inSheet, editing }]}
	novalidate
	onsubmit={handleSubmit}
>
	{#if sortedPresets.length > 0}
		<div class="presets-row" role="group" aria-label="Presets">
			{#each sortedPresets as preset (preset.id)}
				<button type="button" class="preset-chip" onclick={() => void applyPreset(preset)}>
					<span class="preset-name">{preset.name}</span>
					{#if preset.amount}
						<span class="preset-amt">{preset.sign === '+' ? '+' : '−'}{preset.amount}</span>
					{/if}
				</button>
			{/each}
		</div>
	{/if}

	<div class="amount-block">
		<div class="amount-row">
			<div class="sign-toggle" role="group" aria-label="Direction">
				<button
					type="button"
					class={['sign-btn', 'out', { active: sign === '-' }]}
					aria-label="Money out"
					aria-pressed={sign === '-'}
					onclick={() => setSign('-')}
				>
					<Minus size={16} strokeWidth={2.2} />
				</button>
				<button
					type="button"
					class={['sign-btn', 'in', { active: sign === '+' }]}
					aria-label="Money in"
					aria-pressed={sign === '+'}
					onclick={() => setSign('+')}
				>
					<Plus size={16} strokeWidth={2.2} />
				</button>
			</div>

			<div class={['amount-input-wrap', { invalid: Boolean(amountError) }]}>
				<input
					bind:this={amountInput}
					id="money-tx-amount"
					type="text"
					inputmode="decimal"
					class="amount-input"
					aria-label="Amount"
					aria-invalid={Boolean(amountError) || undefined}
					placeholder="0.00"
					autocomplete="off"
					value={amountText}
					onkeydown={handleAmountKeydown}
					oninput={handleAmountInput}
					{@attach autoFocusAmount}
				/>
				<span class="currency-tag" aria-label="Currency">{amountCurrency}</span>
			</div>
		</div>

		{#if amountError}
			<p class="field-error" role="alert">{amountError}</p>
		{/if}
	</div>

	<div class="pickers-row">
		<div class="picker-col">
			<Picker
				bind:this={fromPicker}
				id="money-tx-from"
				label="From"
				value={fromId}
				items={fromItems}
				primaryGroup={sign === '+' ? 'category' : 'account'}
				placeholder={sign === '-' ? 'Account' : 'Income or account'}
				phone={isPhone}
				{host}
				error={fromError}
				onSelect={(id) => {
					fromId = id;
					fromError = null;
				}}
				onCreate={handleCreateFrom}
				onAdvance={focusAfterFrom}
				onInvalidChange={(inv) => {
					fromBlurInvalid = inv;
					if (!inv) fromError = null;
				}}
			/>
		</div>

		<span class="flow-arrow" aria-hidden="true">
			<ArrowRight size={16} strokeWidth={1.9} />
		</span>

		<div class="picker-col">
			<Picker
				bind:this={toPicker}
				id="money-tx-to"
				label="To"
				value={toId}
				items={toItems}
				primaryGroup={sign === '-' ? 'category' : 'account'}
				placeholder={sign === '-' ? 'Category or account' : 'Account'}
				phone={isPhone}
				{host}
				error={toError}
				onSelect={(id) => {
					toId = id;
					toError = null;
				}}
				onCreate={handleCreateTo}
				onAdvance={focusAfterTo}
				onInvalidChange={(inv) => {
					toBlurInvalid = inv;
					if (!inv) toError = null;
				}}
			/>
		</div>
	</div>

	{#if crossCurrency}
		<div class="field">
			<label class="field-label" for="money-tx-to-amount">To amount ({toCurrency})</label>
			<div class={['amount-input-wrap', 'compact', { invalid: Boolean(toAmountError) }]}>
				<input
					bind:this={toAmountInput}
					id="money-tx-to-amount"
					type="text"
					inputmode="decimal"
					class="amount-input compact"
					aria-invalid={Boolean(toAmountError) || undefined}
					placeholder="0.00"
					autocomplete="off"
					bind:value={toAmountText}
					oninput={() => {
						toAmountError = null;
					}}
					onkeydown={(e) => {
						if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
							e.preventDefault();
							noteInput?.focus();
						}
					}}
				/>
				<span class="currency-tag">{toCurrency}</span>
			</div>
			{#if toAmountError}
				<p class="field-error" role="alert">{toAmountError}</p>
			{/if}
		</div>
	{/if}

	<div class="meta-row">
		<div class="date-group">
			<span class="field-label">Date</span>
			<div class="date-controls">
				<button
					type="button"
					class={['chip', { active: dateValue === todayStr }]}
					aria-pressed={dateValue === todayStr}
					onclick={() => {
						dateValue = todayStr;
						dateError = null;
					}}
				>
					Today
				</button>
				<button
					type="button"
					class={['chip', { active: dateValue === yesterdayStr }]}
					aria-pressed={dateValue === yesterdayStr}
					onclick={() => {
						dateValue = yesterdayStr;
						dateError = null;
					}}
				>
					Yesterday
				</button>
				<input
					bind:this={dateInput}
					type="date"
					class={['date-input', { invalid: Boolean(dateError) }]}
					aria-label="Date"
					aria-invalid={Boolean(dateError) || undefined}
					bind:value={dateValue}
					oninput={() => {
						dateError = null;
					}}
					onkeydown={(e) => {
						if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
							e.preventDefault();
							noteInput?.focus();
						}
					}}
				/>
			</div>
			{#if dateError}
				<p class="field-error" role="alert">{dateError}</p>
			{/if}
		</div>

		<label class="field note-field">
			<span class="field-label">Note</span>
			<input
				bind:this={noteInput}
				id="money-tx-note"
				type="text"
				class="text-input"
				placeholder="Optional note"
				autocomplete="off"
				bind:value={noteText}
				onkeydown={(e) => {
					if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
						e.preventDefault();
						submitForm();
					}
				}}
			/>
		</label>
	</div>

	<div class="form-footer">
		{#if editing}
			<button type="button" class="btn danger" onclick={() => void handleDelete()}>
				<Trash2 size={15} strokeWidth={1.9} />
				<span>Delete</span>
			</button>
			<div class="footer-right">
				<button type="button" class="btn secondary" onclick={() => onCancel?.()}>Cancel</button>
				<button type="submit" class={['btn', 'primary', { sheet: inSheet }]}>Save</button>
			</div>
		{:else}
			<div class="footer-left">
				{#if undoVisible && store.canUndo}
					<button type="button" class="btn secondary" onclick={handleUndo}>
						<Undo2 size={15} strokeWidth={1.9} />
						<span>Undo</span>
					</button>
				{/if}
			</div>
			<button type="submit" class={['btn', 'primary', { sheet: inSheet }]}>Add</button>
		{/if}
	</div>
</form>

<style>
	.tx-form {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.presets-row {
		display: flex;
		gap: 6px;
		overflow-x: auto;
		padding-bottom: 2px;
		scrollbar-width: none;
	}

	.presets-row::-webkit-scrollbar {
		display: none;
	}

	.preset-chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: var(--btn-h-dense, 32px);
		padding: 0 11px;
		border-radius: 999px;
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.25));
		background: var(--bg-primary);
		color: var(--text-strong, var(--text-main));
		font: inherit;
		font-size: 13px;
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
		flex-shrink: 0;
		transition:
			background-color var(--dur-fast, 120ms) var(--ease-out, ease),
			transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.preset-amt {
		font-size: 12px;
		color: var(--text-muted, var(--text-main));
		font-variant-numeric: tabular-nums;
	}

	.amount-block {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.amount-row {
		display: flex;
		align-items: stretch;
		gap: 8px;
	}

	.sign-toggle {
		display: inline-flex;
		padding: 2px;
		border-radius: var(--btn-radius, 9px);
		background: var(--bg-primary);
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.25));
		flex-shrink: 0;
	}

	.sign-btn {
		width: 34px;
		min-height: var(--btn-h-dense, 32px);
		display: grid;
		place-items: center;
		border: 0;
		border-radius: calc(var(--btn-radius, 9px) - 2px);
		background: transparent;
		color: var(--text-muted, var(--text-main));
		cursor: pointer;
		transition:
			background-color var(--dur-fast, 120ms) var(--ease-out, ease),
			color var(--dur-fast, 120ms) var(--ease-out, ease),
			transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.sign-btn.out.active {
		background: var(--del-bg, rgba(192, 69, 59, 0.12));
		color: var(--del-fg, var(--danger, #c23b2b));
	}

	.sign-btn.in.active {
		background: var(--add-bg, rgba(47, 143, 78, 0.12));
		color: var(--add-fg, var(--ok, #2f8f4e));
	}

	.amount-input-wrap {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 0 12px;
		border-radius: var(--btn-radius, 9px);
		background: var(--bg-primary);
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.25));
	}

	.amount-input-wrap:focus-within {
		outline: 2px solid var(--focus-ring);
		outline-offset: 0;
	}

	.amount-input-wrap.invalid {
		border-color: var(--danger, #d4433a);
	}

	.amount-input {
		flex: 1;
		min-width: 0;
		border: 0;
		background: transparent;
		color: var(--text-strong, var(--text-main));
		font: inherit;
		font-size: 20px;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		min-height: 40px;
		padding: 0;
		outline: none;
	}

	.amount-input.compact {
		font-size: 15px;
		font-weight: 600;
		min-height: var(--btn-h, 36px);
	}

	.currency-tag {
		font-size: 12.5px;
		font-weight: 700;
		color: var(--text-muted, var(--text-main));
		min-width: 32px;
		text-align: right;
		flex-shrink: 0;
	}

	.pickers-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
		align-items: start;
		gap: 8px;
	}

	.picker-col {
		min-width: 0;
	}

	.flow-arrow {
		margin-top: 29px;
		color: var(--text-faint, var(--text-muted, var(--text-main)));
		display: grid;
		place-items: center;
	}

	.meta-row {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: 10px;
		align-items: start;
	}

	.date-group,
	.field {
		display: flex;
		flex-direction: column;
		gap: 5px;
		min-width: 0;
	}

	.field-label {
		font-size: 12px;
		font-weight: 600;
		color: var(--text-muted, var(--text-main));
	}

	.date-controls {
		display: flex;
		align-items: center;
		gap: 5px;
		flex-wrap: wrap;
	}

	.chip {
		font: inherit;
		font-size: 12.5px;
		font-weight: 600;
		min-height: var(--btn-h, 36px);
		padding: 0 10px;
		border-radius: var(--btn-radius, 9px);
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.25));
		background: var(--bg-primary);
		color: var(--text-muted, var(--text-main));
		cursor: pointer;
		transition:
			background-color var(--dur-fast, 120ms) var(--ease-out, ease),
			color var(--dur-fast, 120ms) var(--ease-out, ease),
			transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.chip.active {
		background: var(--accent-soft, var(--bg-selected));
		color: var(--accent-ink, var(--accent));
		border-color: transparent;
	}

	.date-input,
	.text-input {
		font: inherit;
		font-size: 14px;
		color: var(--text-strong, var(--text-main));
		background: var(--bg-primary);
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.25));
		border-radius: var(--btn-radius, 9px);
		min-height: var(--btn-h, 36px);
		padding: 0 10px;
		box-sizing: border-box;
		min-width: 0;
	}

	.text-input {
		width: 100%;
	}

	.date-input.invalid {
		border-color: var(--danger, #d4433a);
	}

	.date-input:focus-visible,
	.text-input:focus-visible,
	.chip:focus-visible,
	.sign-btn:focus-visible,
	.preset-chip:focus-visible,
	.btn:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 0;
	}

	.field-error {
		margin: 0;
		font-size: 12px;
		color: var(--danger, #d4433a);
	}

	.form-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding-top: 2px;
	}

	.footer-left,
	.footer-right {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.btn {
		font: inherit;
		font-size: 14px;
		font-weight: 600;
		min-height: var(--btn-h, 36px);
		padding: 0 16px;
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

	.btn.primary {
		background: var(--accent);
		color: var(--on-accent, #ffffff);
	}

	.btn.primary.sheet {
		min-height: var(--btn-h-sheet, 50px);
		flex: 1;
		font-size: 15px;
	}

	.btn.secondary {
		background: transparent;
		color: var(--text-main);
		border-color: var(--table-line, rgba(128, 128, 128, 0.35));
	}

	.btn.danger {
		background: var(--danger-soft, rgba(212, 67, 58, 0.12));
		color: var(--danger, #d4433a);
	}

	.in-sheet .form-footer {
		gap: 10px;
	}

	.in-sheet .footer-right {
		flex: 1;
	}

	@media (hover: hover) {
		.btn.primary:hover {
			filter: brightness(0.96);
		}
		.btn.secondary:hover,
		.preset-chip:hover,
		.chip:hover {
			background: var(--bg-hover, rgba(0, 0, 0, 0.05));
		}
		.btn.danger:hover {
			filter: brightness(0.95);
		}
	}

	.btn:active,
	.preset-chip:active,
	.chip:active,
	.sign-btn:active {
		transform: scale(var(--press, 0.97));
	}

	@media (max-width: 620px) {
		.pickers-row {
			grid-template-columns: minmax(0, 1fr);
			gap: 8px;
		}
		.flow-arrow {
			display: none;
		}
		.meta-row {
			grid-template-columns: minmax(0, 1fr);
		}
	}

	:global(html[data-touch]) .preset-chip,
	:global(html[data-touch]) .sign-btn,
	:global(html[data-touch]) .chip,
	:global(html[data-touch]) .date-input,
	:global(html[data-touch]) .text-input,
	:global(html[data-touch]) .btn:not(.sheet) {
		min-height: var(--tap, 44px);
	}

	:global(html[data-touch]) .sign-btn {
		width: var(--tap, 44px);
	}
</style>
