<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Plus from '@lucide/svelte/icons/plus';
	import Search from '@lucide/svelte/icons/search';
	import { onDestroy, untrack } from 'svelte';
	import type { ExtensionHost } from '../host';
	import {
		filterPicker,
		moveActiveIndex,
		resolveBlur,
		resolveEnter,
		type PickerItem,
		type PickerItemGroup
	} from './picker';
	import Sheet from './Sheet.svelte';

	let {
		id,
		label,
		value,
		items,
		primaryGroup,
		placeholder = 'Search…',
		phone = false,
		host,
		error = null,
		onSelect,
		onCreate,
		onAdvance,
		onInvalidChange
	}: {
		id: string;
		label: string;
		value: string;
		items: readonly PickerItem[];
		primaryGroup?: PickerItemGroup;
		placeholder?: string;
		phone?: boolean;
		host?: ExtensionHost;
		error?: string | null;
		onSelect: (id: string) => void;
		onCreate?: (label: string) => string | null;
		onAdvance?: () => void;
		onInvalidChange?: (invalid: boolean) => void;
	} = $props();

	const selectedItem = $derived(items.find((i) => i.id === value) ?? null);
	// Writable deriveds: reset cleanly whenever `value` or `selectedItem` changes from outside.
	let draft = $derived(selectedItem?.label ?? '');
	let dirty = $derived.by(() => {
		void value;
		return false;
	});
	let blurInvalid = $derived.by(() => {
		void value;
		return false;
	});

	let open = $state(false);
	let activeIndex = $state(0);
	let phoneQuery = $state('');
	let inputEl = $state<HTMLInputElement | null>(null);
	let triggerEl = $state<HTMLButtonElement | null>(null);

	const listboxId = $derived(`${id}-listbox`);
	const activeQuery = $derived(phone ? phoneQuery : dirty ? draft : '');
	const filtered = $derived(
		filterPicker(activeQuery, items, {
			primaryGroup,
			allowCreate: Boolean(onCreate)
		})
	);
	const clampedActive = $derived(
		filtered.totalRows > 0 ? Math.min(Math.max(activeIndex, 0), filtered.totalRows - 1) : -1
	);
	const activeDescendant = $derived.by(() => {
		if (!open || clampedActive < 0) return undefined;
		if (clampedActive < filtered.matches.length) return `${id}-opt-${clampedActive}`;
		if (filtered.createLabel !== null) return `${id}-opt-create`;
		return undefined;
	});
	const showGroupHeaders = $derived.by(() => {
		if (activeQuery.trim() !== '' || !primaryGroup) return false;
		let hasPrimary = false;
		let hasSecondary = false;
		for (const item of filtered.matches) {
			if (item.group === primaryGroup) hasPrimary = true;
			else hasSecondary = true;
		}
		return hasPrimary && hasSecondary;
	});
	const isInvalid = $derived(blurInvalid || Boolean(error));

	const extHost = untrack(() => host);
	const offBack = extHost?.ui.onBack(() => {
		if (!open) return false;
		closeWithoutSelect();
		return true;
	});
	onDestroy(() => {
		offBack?.();
	});

	/** Focus this picker's primary control. */
	export function focus(): void {
		if (phone) {
			triggerEl?.focus();
		} else {
			inputEl?.focus();
		}
	}

	/**
	 * Resolve any uncommitted typed text (used when submitting via shortcut like
	 * Mod+Enter before blur). Returns true when valid, false when unresolved.
	 */
	export function commitPending(): boolean {
		if (phone || !dirty) return !blurInvalid;
		return applyBlurResolution();
	}

	/** Reset any typed draft / blur-invalid state back to the currently bound `value`. */
	export function syncFromValue(): void {
		draft = selectedItem?.label ?? '';
		dirty = false;
		blurInvalid = false;
		open = false;
		phoneQuery = '';
		onInvalidChange?.(false);
	}

	function selectItem(item: PickerItem, advance = false): void {
		draft = item.label;
		dirty = false;
		blurInvalid = false;
		phoneQuery = '';
		open = false;
		activeIndex = 0;
		onInvalidChange?.(false);
		onSelect(item.id);
		if (advance) onAdvance?.();
	}

	function triggerCreate(newLabel: string, advance = false): void {
		if (!onCreate) return;
		const createdId = onCreate(newLabel);
		if (!createdId) return;
		draft = newLabel;
		dirty = false;
		blurInvalid = false;
		phoneQuery = '';
		open = false;
		activeIndex = 0;
		onInvalidChange?.(false);
		onSelect(createdId);
		if (advance) onAdvance?.();
	}

	function closeWithoutSelect(): void {
		open = false;
		phoneQuery = '';
		if (!blurInvalid) {
			draft = selectedItem?.label ?? '';
			dirty = false;
		}
	}

	function applyBlurResolution(): boolean {
		const res = resolveBlur(draft, items, value, { primaryGroup });
		open = false;
		if (res.kind === 'select') {
			draft = res.item.label;
			dirty = false;
			blurInvalid = false;
			onInvalidChange?.(false);
			onSelect(res.item.id);
			return true;
		}
		if (res.kind === 'keep') {
			draft = res.text;
			dirty = false;
			blurInvalid = false;
			onInvalidChange?.(false);
			return true;
		}
		draft = res.text;
		dirty = true;
		blurInvalid = true;
		onInvalidChange?.(true);
		return false;
	}

	function handleInputFocus(event: FocusEvent): void {
		open = true;
		activeIndex = 0;
		const el = event.currentTarget as HTMLInputElement;
		if (!dirty && el.value) {
			el.select();
		}
	}

	function handleInputChange(event: Event): void {
		const el = event.currentTarget as HTMLInputElement;
		draft = el.value;
		dirty = true;
		blurInvalid = false;
		open = true;
		activeIndex = 0;
		onInvalidChange?.(false);
	}

	function handleInputBlur(): void {
		if (!dirty) {
			open = false;
			return;
		}
		applyBlurResolution();
	}

	function handleInputKeydown(event: KeyboardEvent): void {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			if (!open) {
				open = true;
				activeIndex = 0;
			} else {
				activeIndex = moveActiveIndex(clampedActive, 1, filtered.totalRows);
			}
			return;
		}
		if (event.key === 'ArrowUp') {
			event.preventDefault();
			if (!open) {
				open = true;
				activeIndex = Math.max(0, filtered.totalRows - 1);
			} else {
				activeIndex = moveActiveIndex(clampedActive, -1, filtered.totalRows);
			}
			return;
		}
		if (event.key === 'Escape' && open) {
			event.preventDefault();
			event.stopPropagation();
			open = false;
			draft = selectedItem?.label ?? '';
			dirty = false;
			blurInvalid = false;
			onInvalidChange?.(false);
			return;
		}
		if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
			event.preventDefault();
			if (!dirty && !open) {
				onAdvance?.();
				return;
			}
			const res = resolveEnter(dirty ? draft : '', items, clampedActive, {
				primaryGroup,
				allowCreate: Boolean(onCreate)
			});
			if (res.kind === 'select') {
				selectItem(res.item, true);
			} else if (res.kind === 'create') {
				triggerCreate(res.label, true);
			} else {
				open = false;
			}
		}
	}

	function openPhoneSheet(): void {
		phoneQuery = '';
		activeIndex = 0;
		open = true;
	}

	function handlePhoneSearchKeydown(event: KeyboardEvent): void {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			activeIndex = moveActiveIndex(clampedActive, 1, filtered.totalRows);
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			activeIndex = moveActiveIndex(clampedActive, -1, filtered.totalRows);
		} else if (event.key === 'Enter') {
			event.preventDefault();
			const res = resolveEnter(phoneQuery, items, clampedActive, {
				primaryGroup,
				allowCreate: Boolean(onCreate)
			});
			if (res.kind === 'select') {
				selectItem(res.item, false);
			} else if (res.kind === 'create') {
				triggerCreate(res.label, false);
			}
		}
	}

	function focusOnMount(el: HTMLInputElement): void {
		el.focus();
	}

	function groupHeading(group: PickerItemGroup): string {
		return group === 'account' ? 'Accounts' : 'Categories';
	}
</script>

<div class="picker">
	<label class="picker-label" for={id}>{label}</label>

	{#if phone}
		<button
			bind:this={triggerEl}
			{id}
			type="button"
			class={['picker-trigger', { invalid: isInvalid, empty: !selectedItem }]}
			role="combobox"
			aria-expanded={open}
			aria-haspopup="listbox"
			aria-controls={listboxId}
			aria-invalid={isInvalid || undefined}
			onclick={openPhoneSheet}
		>
			<span class="trigger-text">{selectedItem ? selectedItem.label : placeholder}</span>
			<ChevronDown size={16} strokeWidth={1.9} />
		</button>

		<Sheet {open} title={label} elevated={true} onClose={closeWithoutSelect}>
			<div class="phone-picker">
				<div class="search-wrap">
					<Search size={16} strokeWidth={1.9} />
					<input
						type="search"
						class="search-input"
						aria-label="Search {label}"
						{placeholder}
						autocomplete="off"
						bind:value={phoneQuery}
						oninput={() => {
							activeIndex = 0;
						}}
						onkeydown={handlePhoneSearchKeydown}
						{@attach focusOnMount}
					/>
				</div>

				<ul
					id={listboxId}
					class="option-list sheet-list"
					role="listbox"
					aria-label="{label} options"
				>
					{#each filtered.matches as item, i (item.id)}
						{#if showGroupHeaders && (i === 0 || filtered.matches[i - 1].group !== item.group)}
							<li class="group-heading" role="presentation">{groupHeading(item.group)}</li>
						{/if}
						<li
							id={`${id}-opt-${i}`}
							role="option"
							aria-selected={item.id === value}
							class={['option-row', { active: i === clampedActive, selected: item.id === value }]}
						>
							<button type="button" class="option-btn" onclick={() => selectItem(item, false)}>
								<span class="option-main">
									<span class="option-label">{item.label}</span>
									{#if item.meta}
										<span class="option-meta">{item.meta}</span>
									{/if}
								</span>
								{#if item.id === value}
									<Check size={16} strokeWidth={2} />
								{/if}
							</button>
						</li>
					{/each}

					{#if filtered.createLabel !== null}
						<li
							id={`${id}-opt-create`}
							role="option"
							aria-selected="false"
							class={[
								'option-row',
								'create-row',
								{ active: filtered.matches.length === clampedActive }
							]}
						>
							<button
								type="button"
								class="option-btn"
								onclick={() => triggerCreate(filtered.createLabel!, false)}
							>
								<span class="option-main">
									<Plus size={15} strokeWidth={2} />
									<span class="option-label">Create '{filtered.createLabel}'</span>
								</span>
							</button>
						</li>
					{/if}
				</ul>
			</div>
		</Sheet>
	{:else}
		<div class="combo-wrap">
			<input
				bind:this={inputEl}
				{id}
				type="text"
				class={['combo-input', { invalid: isInvalid }]}
				role="combobox"
				aria-autocomplete="list"
				aria-expanded={open}
				aria-controls={listboxId}
				aria-activedescendant={activeDescendant}
				aria-invalid={isInvalid || undefined}
				{placeholder}
				autocomplete="off"
				value={draft}
				onfocus={handleInputFocus}
				oninput={handleInputChange}
				onblur={handleInputBlur}
				onkeydown={handleInputKeydown}
			/>

			{#if open && filtered.totalRows > 0}
				<ul id={listboxId} class="option-list dropdown" role="listbox" aria-label="{label} options">
					{#each filtered.matches as item, i (item.id)}
						{#if showGroupHeaders && (i === 0 || filtered.matches[i - 1].group !== item.group)}
							<li class="group-heading" role="presentation">{groupHeading(item.group)}</li>
						{/if}
						<li
							id={`${id}-opt-${i}`}
							role="option"
							aria-selected={item.id === value}
							class={['option-row', { active: i === clampedActive, selected: item.id === value }]}
						>
							<button
								type="button"
								tabindex="-1"
								class="option-btn"
								onpointerdown={(e) => e.preventDefault()}
								onpointerenter={() => {
									activeIndex = i;
								}}
								onclick={() => selectItem(item, false)}
							>
								<span class="option-main">
									<span class="option-label">{item.label}</span>
									{#if item.meta}
										<span class="option-meta">{item.meta}</span>
									{/if}
								</span>
								{#if item.id === value}
									<Check size={15} strokeWidth={2} />
								{/if}
							</button>
						</li>
					{/each}

					{#if filtered.createLabel !== null}
						<li
							id={`${id}-opt-create`}
							role="option"
							aria-selected="false"
							class={[
								'option-row',
								'create-row',
								{ active: filtered.matches.length === clampedActive }
							]}
						>
							<button
								type="button"
								tabindex="-1"
								class="option-btn"
								onpointerdown={(e) => e.preventDefault()}
								onpointerenter={() => {
									activeIndex = filtered.matches.length;
								}}
								onclick={() => triggerCreate(filtered.createLabel!, false)}
							>
								<span class="option-main">
									<Plus size={15} strokeWidth={2} />
									<span class="option-label">Create '{filtered.createLabel}'</span>
								</span>
							</button>
						</li>
					{/if}
				</ul>
			{/if}
		</div>
	{/if}

	{#if error}
		<p class="field-error" role="alert">{error}</p>
	{:else if blurInvalid}
		<p class="field-error" role="alert">Pick a match or create it</p>
	{/if}
</div>

<style>
	.picker {
		display: flex;
		flex-direction: column;
		gap: 5px;
		min-width: 0;
	}

	.picker-label {
		font-size: 12px;
		font-weight: 600;
		color: var(--text-muted, var(--text-main));
	}

	.combo-wrap {
		position: relative;
		min-width: 0;
	}

	.combo-input,
	.picker-trigger {
		width: 100%;
		font: inherit;
		font-size: 14.5px;
		color: var(--text-strong, var(--text-main));
		background: var(--bg-primary);
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.25));
		border-radius: var(--btn-radius, 9px);
		min-height: var(--btn-h, 36px);
		padding: 0 11px;
		box-sizing: border-box;
		transition:
			border-color var(--dur-fast, 120ms) var(--ease-out, ease),
			background-color var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.picker-trigger {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		text-align: left;
		cursor: pointer;
	}

	.picker-trigger.empty .trigger-text {
		color: var(--text-faint, var(--text-muted, var(--text-main)));
	}

	.trigger-text {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.combo-input:focus-visible,
	.picker-trigger:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 0;
	}

	.combo-input.invalid,
	.picker-trigger.invalid {
		border-color: var(--danger, #d4433a);
	}

	.option-list {
		list-style: none;
		margin: 0;
		padding: 4px;
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.option-list.dropdown {
		position: absolute;
		top: calc(100% + 4px);
		left: 0;
		right: 0;
		z-index: 25;
		max-height: 240px;
		overflow-y: auto;
		overscroll-behavior: contain;
		background: var(--bg-elevated, var(--bg-secondary));
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.22));
		border-radius: var(--dialog-radius, 14px);
		box-shadow: var(--shadow-pane, 0 6px 20px rgba(0, 0, 0, 0.12));
	}

	.group-heading {
		padding: 6px 10px 3px;
		font-size: 11px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--text-faint, var(--text-muted, var(--text-main)));
	}

	.option-row {
		margin: 0;
	}

	.option-btn {
		width: 100%;
		min-height: var(--btn-h-dense, 32px);
		padding: 6px 10px;
		border: 0;
		border-radius: var(--btn-radius, 9px);
		background: transparent;
		color: var(--text-strong, var(--text-main));
		font: inherit;
		font-size: 14px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		text-align: left;
		cursor: pointer;
	}

	.option-row.active .option-btn {
		background: var(--bg-selected, var(--bg-hover, rgba(0, 0, 0, 0.07)));
	}

	.option-row.selected .option-btn {
		color: var(--accent-ink, var(--accent));
		font-weight: 600;
	}

	.option-row.create-row .option-btn {
		color: var(--accent-ink, var(--accent));
		font-weight: 600;
	}

	.option-main {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}

	.option-label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.option-meta {
		font-size: 11.5px;
		color: var(--text-muted, var(--text-main));
		flex-shrink: 0;
	}

	.phone-picker {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.search-wrap {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 0 12px;
		min-height: var(--tap, 44px);
		border-radius: var(--btn-radius, 9px);
		background: var(--bg-primary);
		border: 1px solid var(--table-line, rgba(128, 128, 128, 0.25));
		color: var(--text-muted, var(--text-main));
	}

	.search-input {
		flex: 1;
		min-width: 0;
		border: 0;
		background: transparent;
		color: var(--text-strong, var(--text-main));
		font: inherit;
		font-size: 15px;
		min-height: var(--tap, 44px);
		outline: none;
	}

	.sheet-list .option-btn {
		min-height: var(--tap, 44px);
		font-size: 15px;
		padding: 8px 12px;
	}

	.field-error {
		margin: 0;
		font-size: 12px;
		color: var(--danger, #d4433a);
	}

	:global(html[data-touch]) .combo-input,
	:global(html[data-touch]) .picker-trigger {
		min-height: var(--tap, 44px);
	}
</style>
