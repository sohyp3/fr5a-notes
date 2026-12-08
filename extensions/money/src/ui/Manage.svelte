<script lang="ts">
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Plus from '@lucide/svelte/icons/plus';
	import { onDestroy, untrack } from 'svelte';
	import type { ExtensionHost } from '../host';
	import { formatAmount } from '../ledger/amount';
	import type { MoneyStore } from '../store.svelte';
	import AccountEdit from './AccountEdit.svelte';
	import BookSettings from './BookSettings.svelte';
	import CategoryEdit from './CategoryEdit.svelte';
	import { presetPreview } from './manage';
	import PresetEdit from './PresetEdit.svelte';

	type Section = 'accounts' | 'categories' | 'presets' | 'book';

	const SECTIONS: { id: Section; label: string; one: string }[] = [
		{ id: 'accounts', label: 'Accounts', one: 'account' },
		{ id: 'categories', label: 'Categories', one: 'category' },
		{ id: 'presets', label: 'Presets', one: 'preset' },
		{ id: 'book', label: 'Book', one: 'book' }
	];
	const NEW = 'new';

	let { store, host, onImport }: { store: MoneyStore; host: ExtensionHost; onImport: () => void } =
		$props();

	let section = $state<Section>('accounts');
	/** Id open in the detail pane, `NEW` for an add form, or null. Starts over per section. */
	let selected = $derived.by((): string | null => {
		void section;
		return null;
	});

	const isPhone = $derived(store.layout === 'phone');
	const current = $derived(SECTIONS.find((s) => s.id === section)!);

	const accountRef = $derived(
		section === 'accounts' && selected && selected !== NEW
			? (store.ledger.accounts.get(selected) ?? null)
			: null
	);
	const categoryRef = $derived(
		section === 'categories' && selected && selected !== NEW
			? (store.ledger.categories.get(selected) ?? null)
			: null
	);
	const presetRef = $derived(
		section === 'presets' && selected && selected !== NEW
			? (store.ledger.presets.get(selected) ?? null)
			: null
	);
	/** False when the selected entity is gone (deleted, or removed by a sync). */
	const detailOpen = $derived(selected === NEW || Boolean(accountRef || categoryRef || presetRef));
	const detailTitle = $derived(
		selected === NEW
			? `New ${current.one}`
			: (accountRef?.name ?? categoryRef?.name ?? presetRef?.name ?? '')
	);

	const categories = $derived(
		[...store.categories].sort(
			(a, b) =>
				(a.kind === b.kind ? 0 : a.kind === 'expense' ? -1 : 1) || a.name.localeCompare(b.name)
		)
	);
	const presets = $derived([...store.presets].sort((a, b) => a.name.localeCompare(b.name)));

	const extHost = untrack(() => host);
	const offBack = extHost.ui.onBack(() => {
		if (!isPhone || !detailOpen) return false;
		selected = null;
		return true;
	});
	onDestroy(() => offBack());

	function nameOf(id: string | undefined): string | undefined {
		if (!id) return undefined;
		return store.ledger.accounts.get(id)?.name ?? store.ledger.categories.get(id)?.name;
	}

	function done(id: string | null): void {
		// On a phone a save goes back to the list; on wider screens the saved item stays open.
		selected = isPhone ? null : id;
	}

	function move(id: string, delta: -1 | 1): void {
		store.moveAccount(id, delta);
	}
</script>

<div class={['manage', { phone: isPhone }]}>
	<div class="sections" role="group" aria-label="Manage sections">
		{#each SECTIONS as s (s.id)}
			<button
				type="button"
				class={['seg', { on: section === s.id }]}
				aria-pressed={section === s.id}
				onclick={() => (section = s.id)}
			>
				{s.label}
			</button>
		{/each}
	</div>

	{#if section === 'book'}
		<BookSettings {store} {host} {onImport} />
	{:else}
		<div class={['split', { 'show-detail': isPhone && detailOpen }]}>
			{#if !isPhone || !detailOpen}
				<section class="list-pane" aria-label={current.label}>
					<button type="button" class="btn secondary add" onclick={() => (selected = NEW)}>
						<Plus size={16} strokeWidth={1.9} />
						<span>New {current.one}</span>
					</button>

					{#if section === 'accounts'}
						<ul class="rows">
							{#each store.accounts as acc, i (acc.id)}
								<li class={['row', { active: acc.id === selected, archived: acc.archived }]}>
									<button type="button" class="row-main" onclick={() => (selected = acc.id)}>
										<span class="row-text">
											<span class="row-name">{acc.name}</span>
											<span class="row-meta">
												{acc.kind === 'liability' ? 'Credit card' : 'Asset'} · {acc.currency}
												{#if acc.archived}· Archived{/if}
											</span>
										</span>
										<span class="row-amount"
											>{formatAmount(store.balanceOf(acc.id), acc.currency)}</span
										>
									</button>
									<button
										type="button"
										class="icon-btn"
										aria-label={`Move ${acc.name} up`}
										disabled={i === 0}
										onclick={() => move(acc.id, -1)}
									>
										<ArrowUp size={16} strokeWidth={1.9} />
									</button>
									<button
										type="button"
										class="icon-btn"
										aria-label={`Move ${acc.name} down`}
										disabled={i === store.accounts.length - 1}
										onclick={() => move(acc.id, 1)}
									>
										<ArrowDown size={16} strokeWidth={1.9} />
									</button>
								</li>
							{/each}
						</ul>
					{:else if section === 'categories'}
						<ul class="rows">
							{#each categories as cat (cat.id)}
								<li class={['row', { active: cat.id === selected, archived: cat.archived }]}>
									<button type="button" class="row-main" onclick={() => (selected = cat.id)}>
										<span class="row-text">
											<span class="row-name">{cat.name}</span>
											<span class="row-meta">
												{cat.kind === 'income' ? 'Income' : 'Expense'}
												{#if cat.archived}· Archived{/if}
											</span>
										</span>
										<ChevronRight size={16} strokeWidth={1.8} />
									</button>
								</li>
							{/each}
						</ul>
					{:else}
						{#if presets.length === 0}
							<p class="hint">
								Presets fill the add form in one tap, like "Coffee −3.50 Cash → Eating out".
							</p>
						{/if}
						<ul class="rows">
							{#each presets as p (p.id)}
								<li class={['row', { active: p.id === selected }]}>
									<button type="button" class="row-main" onclick={() => (selected = p.id)}>
										<span class="row-text">
											<span class="row-name">{p.name}</span>
											<span class="row-meta">
												{presetPreview({
													...p,
													fromName: nameOf(p.from),
													toName: nameOf(p.to)
												})}
											</span>
										</span>
										<ChevronRight size={16} strokeWidth={1.8} />
									</button>
								</li>
							{/each}
						</ul>
					{/if}
				</section>
			{/if}

			{#if !isPhone || detailOpen}
				<section class="detail-pane" aria-label={detailOpen ? detailTitle : 'Details'}>
					{#if detailOpen}
						<div class="detail-head">
							{#if isPhone}
								<button
									type="button"
									class="icon-btn"
									aria-label="Back"
									onclick={() => (selected = null)}
								>
									<ArrowLeft size={18} strokeWidth={1.9} />
								</button>
							{/if}
							<h2 class="detail-title">{detailTitle}</h2>
						</div>
						{#key `${section}:${selected}`}
							{#if section === 'accounts'}
								<AccountEdit {store} {host} account={accountRef} onDone={done} />
							{:else if section === 'categories'}
								<CategoryEdit {store} {host} category={categoryRef} onDone={done} />
							{:else}
								<PresetEdit {store} {host} preset={presetRef} onDone={done} />
							{/if}
						{/key}
					{:else}
						<p class="hint empty">Pick one to edit, or add a new {current.one}.</p>
					{/if}
				</section>
			{/if}
		</div>
	{/if}
</div>

<style>
	.manage {
		display: flex;
		flex-direction: column;
		gap: 14px;
		min-width: 0;
	}

	.sections {
		display: flex;
		padding: 3px;
		gap: 3px;
		border-radius: var(--btn-radius, 9px);
		background: var(--bg-secondary);
		align-self: flex-start;
		max-width: 100%;
		overflow-x: auto;
	}

	.phone .sections {
		align-self: stretch;
	}

	.phone .sections .seg {
		flex: 1;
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
		white-space: nowrap;
		transition: background-color var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.seg.on {
		background: var(--bg-primary);
		color: var(--text-strong, var(--text-main));
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
	}

	.split {
		display: grid;
		grid-template-columns: minmax(220px, 320px) minmax(0, 1fr);
		gap: 14px;
		align-items: start;
	}

	.phone .split {
		grid-template-columns: minmax(0, 1fr);
	}

	.list-pane,
	.detail-pane {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 12px;
		border-radius: var(--dialog-radius, 14px);
		background: var(--bg-secondary);
		min-width: 0;
	}

	.add {
		align-self: flex-start;
	}

	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.row {
		display: flex;
		align-items: center;
		gap: 2px;
		border-radius: var(--btn-radius, 9px);
	}

	.row.active {
		background: var(--bg-primary);
	}

	.row.archived .row-name {
		color: var(--text-muted, var(--text-main));
	}

	.row-main {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 10px;
		font: inherit;
		text-align: left;
		color: inherit;
		background: transparent;
		border: 0;
		border-radius: var(--btn-radius, 9px);
		padding: 8px 10px;
		min-height: var(--btn-h, 36px);
		cursor: pointer;
		transition:
			background-color var(--dur-fast, 120ms) var(--ease-out, ease),
			transform var(--dur-fast, 120ms) var(--ease-out, ease);
	}

	.row-text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.row-name {
		font-size: 14px;
		font-weight: 600;
		color: var(--text-strong, var(--text-main));
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.row-meta {
		font-size: 12px;
		color: var(--text-muted, var(--text-main));
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.row-amount {
		font-size: 13.5px;
		font-variant-numeric: tabular-nums;
		color: var(--text-main);
		white-space: nowrap;
	}

	.detail-head {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}

	.detail-title {
		margin: 0;
		font-size: 16px;
		font-weight: 700;
		color: var(--text-strong, var(--text-main));
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.empty {
		padding: 24px 4px;
		text-align: center;
	}

	@media (hover: hover) {
		.row-main:hover,
		.seg:not(.on):hover {
			background: var(--bg-hover, rgba(0, 0, 0, 0.05));
		}
	}

	.row-main:active {
		transform: scale(var(--press-wide, 0.99));
	}

	.row-main:focus-visible,
	.seg:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 1px;
	}

	:global(html[data-touch]) .row-main,
	:global(html[data-touch]) .seg {
		min-height: var(--tap, 44px);
	}

	/* Shared by the editors (AccountEdit, CategoryEdit, PresetEdit, BookSettings). */
	.manage :global(.edit-form) {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.manage :global(.field) {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}

	.manage :global(.field-row) {
		display: flex;
		gap: 10px;
		flex-wrap: wrap;
	}

	.manage :global(.field-row > .field) {
		flex: 1 1 140px;
	}

	.manage :global(.field-label) {
		font-size: 12.5px;
		font-weight: 600;
		color: var(--text-muted, var(--text-main));
	}

	.manage :global(input[type='text']),
	.manage :global(select) {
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

	.manage :global(input[aria-invalid='true']) {
		border-color: var(--danger, #c23b2b);
	}

	.manage :global(input[type='text']:focus-visible),
	.manage :global(select:focus-visible) {
		outline: 2px solid var(--focus-ring);
		outline-offset: 0;
	}

	.manage :global(.hint) {
		margin: 0;
		font-size: 12.5px;
		line-height: 1.45;
		color: var(--text-muted, var(--text-main));
	}

	.manage :global(.error) {
		margin: 0;
		font-size: 13px;
		color: var(--danger, #c23b2b);
	}

	.manage :global(.actions) {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}

	.manage :global(.spacer) {
		flex: 1;
	}

	.manage :global(.toggle-row) {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		cursor: pointer;
	}

	.manage :global(.toggle-row input[type='checkbox']) {
		margin: 2px 0 0;
		width: 18px;
		height: 18px;
		accent-color: var(--accent);
		flex-shrink: 0;
	}

	.manage :global(.toggle-text) {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.manage :global(.toggle-title) {
		font-size: 14px;
		font-weight: 600;
		color: var(--text-strong, var(--text-main));
	}

	.manage :global(.toggle-sub) {
		font-size: 12.5px;
		color: var(--text-muted, var(--text-main));
	}

	.manage :global(.btn) {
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

	.manage :global(.btn.primary) {
		background: var(--accent);
		color: var(--on-accent, #ffffff);
	}

	.manage :global(.btn.secondary) {
		background: transparent;
		color: var(--text-main);
		border-color: var(--table-line, rgba(128, 128, 128, 0.35));
	}

	.manage :global(.btn.danger) {
		background: transparent;
		color: var(--danger, #c23b2b);
		border-color: var(--table-line, rgba(128, 128, 128, 0.35));
	}

	.manage :global(.icon-btn) {
		width: var(--btn-h, 36px);
		height: var(--btn-h, 36px);
		flex-shrink: 0;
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
		.manage :global(.btn.primary:hover:not(:disabled)) {
			filter: brightness(0.95);
		}
		.manage :global(.btn.secondary:hover:not(:disabled)),
		.manage :global(.btn.danger:hover:not(:disabled)),
		.manage :global(.icon-btn:hover:not(:disabled)) {
			background: var(--bg-hover, rgba(0, 0, 0, 0.05));
		}
	}

	.manage :global(.btn:active:not(:disabled)) {
		transform: scale(var(--press, 0.97));
	}

	.manage :global(.icon-btn:active:not(:disabled)) {
		transform: scale(var(--press-icon, 0.94));
	}

	.manage :global(.btn:focus-visible),
	.manage :global(.icon-btn:focus-visible) {
		outline: 2px solid var(--focus-ring);
		outline-offset: 2px;
	}

	.manage :global(.btn:disabled),
	.manage :global(.icon-btn:disabled) {
		opacity: 0.45;
		cursor: not-allowed;
	}

	:global(html[data-touch]) .manage :global(input[type='text']),
	:global(html[data-touch]) .manage :global(select),
	:global(html[data-touch]) .manage :global(.btn) {
		min-height: var(--tap, 44px);
	}

	:global(html[data-touch]) .manage :global(.icon-btn) {
		width: var(--tap, 44px);
		height: var(--tap, 44px);
	}

	:global(html[data-touch]) .manage :global(.toggle-row) {
		min-height: var(--tap, 44px);
		align-items: center;
	}
</style>
