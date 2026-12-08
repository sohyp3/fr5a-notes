<script lang="ts">
	import { untrack } from 'svelte';
	import type { MoneyCsv } from '../csv/index';
	import {
		bankTxs,
		cleanMapping,
		columnNames,
		DATE_FORMATS,
		dataRows,
		detectDateFormats,
		guessMapping,
		importRefName,
		isOwnExport,
		planBankImport,
		planOwnImport,
		type BankMapping,
		type DateFormat,
		type ImportError
	} from '../csv/map';
	import type { ExtensionHost } from '../host';
	import { formatAmount } from '../ledger/amount';
	import type { MoneyStore } from '../store.svelte';
	import Modal from './Modal.svelte';

	let {
		store,
		host,
		file,
		onClose
	}: {
		store: MoneyStore;
		host: ExtensionHost;
		file: { name: string; text: string };
		onClose: () => void;
	} = $props();

	/** Preview rows shown; the rest are counted (and imported with the same checks). */
	const PREVIEW = 50;

	let rows = $state.raw<string[][] | null>(null);
	let loadError = $state('');
	let done = $state<number | null>(null);

	const sheet = $derived(store.layout !== 'desktop');
	const own = $derived(rows !== null && isOwnExport(rows));

	untrack(() => host)
		.load<MoneyCsv>('csv.js')
		.then((csv) => {
			rows = csv.parse(untrack(() => file.text));
		})
		.catch((err: unknown) => {
			loadError = err instanceof Error ? err.message : String(err);
		});

	// --- our own export -------------------------------------------------------------

	const ownPlan = $derived(rows && own ? planOwnImport(store.ledger, rows) : null);
	const createdAccounts = $derived(
		ownPlan?.creates.filter((c) => c.kind === 'account').map((c) => c.data.name) ?? []
	);
	const createdCategories = $derived(
		ownPlan?.creates.filter((c) => c.kind === 'category').map((c) => c.data.name) ?? []
	);

	// --- bank CSV --------------------------------------------------------------------

	const accounts = $derived(store.accounts.filter((a) => !a.archived));
	let account = $state(
		untrack(() => {
			const list = store.accounts.filter((a) => !a.archived);
			return (
				list.find((a) => a.id === store.lastFrom)?.id ??
				list.find((a) => a.kind === 'asset')?.id ??
				list[0]?.id ??
				''
			);
		})
	);
	const width = $derived(rows ? Math.max(0, ...rows.slice(0, 60).map((r) => r.length)) : 0);
	const saved = $derived(
		rows && !own && account ? cleanMapping(store.csvMapping(account), width) : null
	);
	/** The mapping in use; starts from the saved one for the account, else a guess. */
	let mapping = $derived<BankMapping | null>(rows && !own ? (saved ?? guessMapping(rows)) : null);
	/** Whether the date order is settled (saved, or picked after an ambiguous guess). */
	let datePicked = $derived(saved !== null);

	const names = $derived(rows && mapping ? columnNames(rows, mapping) : []);
	const dateFormats = $derived(
		rows && mapping
			? detectDateFormats(
					dataRows(rows, mapping)
						.slice(0, 200)
						.map((r) => r[mapping!.date] ?? '')
				)
			: []
	);
	const ambiguous = $derived(dateFormats.length > 1 && !datePicked);
	const plan = $derived(
		rows && mapping && account ? planBankImport(store.ledger, account, rows, mapping) : null
	);
	let checked = $derived(plan ? plan.rows.map((r) => r.duplicate === null) : []);
	const chosenCount = $derived(checked.filter(Boolean).length);
	const currency = $derived(
		store.ledger.accounts.get(account)?.currency ?? store.ledger.book.currency
	);

	function patch(next: Partial<BankMapping>): void {
		if (mapping) mapping = { ...mapping, ...next };
	}

	type ColKey = 'date' | 'amount' | 'debit' | 'credit' | 'note';

	function toggle(i: number): void {
		checked = checked.map((c, j) => (j === i ? !c : c));
	}

	function errorsText(errors: ImportError[]): string {
		const first = errors
			.slice(0, 3)
			.map((e) => `line ${e.line}: ${e.error}`)
			.join('; ');
		return errors.length > 3 ? `${first}; and ${errors.length - 3} more` : first;
	}

	function count(n: number): string {
		return `${n.toLocaleString()} ${n === 1 ? 'transaction' : 'transactions'}`;
	}

	function run(): void {
		try {
			if (own && ownPlan) {
				done = store.importTxs(ownPlan);
			} else if (plan && mapping) {
				const chosen = plan.rows.filter((_, i) => checked[i]);
				store.setCsvMapping(account, mapping);
				done = store.importTxs(bankTxs(store.ledger, account, plan, chosen));
			}
			if (done !== null) host.ui.notify('ok', `Imported ${count(done)}`);
		} catch (err) {
			host.ui.notify('error', err instanceof Error ? err.message : String(err));
		}
	}

	function undo(): void {
		if (store.undoLast()) host.ui.notify('ok', 'Import undone');
		onClose();
	}

	const DUP = { ledger: 'Already in the book', file: 'Repeated in the file' };

	function setFormat(event: Event): void {
		const v = (event.currentTarget as HTMLSelectElement).value as DateFormat;
		if (!v) return;
		datePicked = true;
		patch({ dateFormat: v });
	}

	function setMode(split: boolean): void {
		const m = mapping!;
		patch(
			split
				? {
						amountMode: 'split',
						debit: Math.max(0, m.debit),
						credit: m.credit >= 0 ? m.credit : Math.min(1, names.length - 1)
					}
				: { amountMode: 'signed', amount: Math.max(0, m.amount) }
		);
	}
</script>

{#snippet colSelect(label: string, key: ColKey, none = false)}
	<label class="field">
		<span class="label">{label}</span>
		<select
			value={mapping![key]}
			onchange={(e) => patch({ [key]: Number((e.currentTarget as HTMLSelectElement).value) })}
		>
			{#if none}<option value={-1}>None</option>{/if}
			{#each names as n, i (i)}<option value={i}>{n}</option>{/each}
		</select>
	</label>
{/snippet}

<Modal {host} title="Import CSV" {sheet} wide={!own && done === null} {onClose}>
	<p class="hint">{file.name}</p>

	{#if done !== null}
		<p class="result" role="status">Imported {count(done)}.</p>
		<div class="actions">
			{#if done > 0}
				<button type="button" class="btn" onclick={undo}>Undo import</button>
			{/if}
			<button type="button" class="btn primary" onclick={onClose}>Done</button>
		</div>
	{:else if loadError}
		<p class="error" role="alert">The file could not be read: {loadError}</p>
	{:else if rows === null}
		<p class="hint" aria-busy="true">Reading…</p>
	{:else if rows.length === 0}
		<p class="error" role="alert">This file has no rows.</p>
	{:else if ownPlan}
		<p class="hint">A Money export: rows update transactions with the same id.</p>
		<p class="result">
			{count(ownPlan.txs.length - ownPlan.updates)} new · {ownPlan.updates} updated · {ownPlan.unchanged}
			unchanged
		</p>
		{#if ownPlan.creates.length}
			<div class="creates" role="note" aria-label="Will create">
				<p>These names aren't in this book yet and will be created:</p>
				{#if createdAccounts.length}<p>Accounts: {createdAccounts.join(', ')}</p>{/if}
				{#if createdCategories.length}<p>Categories: {createdCategories.join(', ')}</p>{/if}
			</div>
		{/if}
		{#if ownPlan.errors.length}
			<p class="error">Skipped {ownPlan.errors.length}: {errorsText(ownPlan.errors)}</p>
		{/if}
		{@render actions(ownPlan.txs.length, false)}
	{:else if mapping}
		{#if accounts.length === 0}
			<p class="error" role="alert">Add an account first.</p>
		{:else}
			<div class="fields">
				<label class="field">
					<span class="label">Into account</span>
					<select bind:value={account}>
						{#each accounts as a (a.id)}
							<option value={a.id}>{a.name} · {a.currency}</option>
						{/each}
					</select>
				</label>
				<label class="field">
					<span class="label">Skip first rows</span>
					<input
						type="number"
						min="0"
						value={mapping.skip}
						onchange={(e) =>
							patch({
								skip: Math.max(0, Math.floor(+(e.currentTarget as HTMLInputElement).value || 0))
							})}
					/>
				</label>
				<label class="check">
					<input
						type="checkbox"
						checked={mapping.header}
						onchange={(e) => patch({ header: (e.currentTarget as HTMLInputElement).checked })}
					/>
					<span>First row names the columns</span>
				</label>
				{@render colSelect('Date column', 'date')}
				<label class="field">
					<span class="label">Date format</span>
					<select value={ambiguous ? '' : mapping.dateFormat} onchange={setFormat}>
						{#if ambiguous}<option value="" disabled>Pick the date order…</option>{/if}
						{#each DATE_FORMATS as f (f)}<option value={f}>{f}</option>{/each}
					</select>
				</label>
				{#if ambiguous}
					<p class="error wide">
						These dates read both as {dateFormats.join(' and ')}. Which is it?
					</p>
				{/if}
				<div class="wide mode" role="radiogroup" aria-label="Amount">
					<label class="check">
						<input
							type="radio"
							name="amount-mode"
							checked={mapping.amountMode === 'signed'}
							onchange={() => setMode(false)}
						/>
						<span>One amount column (minus = money out)</span>
					</label>
					<label class="check">
						<input
							type="radio"
							name="amount-mode"
							checked={mapping.amountMode === 'split'}
							onchange={() => setMode(true)}
						/>
						<span>Debit / credit columns</span>
					</label>
				</div>
				{#if mapping.amountMode === 'signed'}
					{@render colSelect('Amount column', 'amount')}
				{:else}
					{@render colSelect('Debit (money out)', 'debit')}
					{@render colSelect('Credit (money in)', 'credit')}
				{/if}
				{@render colSelect('Description (note)', 'note', true)}
			</div>

			{#if plan}
				{#if plan.errors.length}
					<p class="error">Skipped {plan.errors.length}: {errorsText(plan.errors)}</p>
				{/if}
				<ul class="preview" aria-label="Preview">
					{#each plan.rows.slice(0, PREVIEW) as r, i (r.line)}
						<li>
							<label class={['prow', { off: !checked[i] }]}>
								<input
									type="checkbox"
									checked={checked[i]}
									aria-label={`Import line ${r.line}`}
									onchange={() => toggle(i)}
								/>
								<span class="hint">{r.date}</span>
								<span class="pnote">
									<span class="ellipsis">{r.note || '—'}</span>
									<span class="hint small">
										{importRefName(store.ledger, plan.creates, r.ref)}
										{#if r.duplicate}<b>· {DUP[r.duplicate]}</b>{/if}
									</span>
								</span>
								<b class={{ in: r.amount > 0 }}
									>{formatAmount(r.amount, currency, { sign: true })}</b
								>
							</label>
						</li>
					{/each}
				</ul>
				{#if plan.rows.length > PREVIEW}
					<p class="hint">and {(plan.rows.length - PREVIEW).toLocaleString()} more rows</p>
				{/if}
			{/if}
			{@render actions(chosenCount, ambiguous)}
		{/if}
	{/if}
</Modal>

{#snippet actions(n: number, blocked: boolean)}
	<div class="actions">
		<button type="button" class="btn" onclick={onClose}>Cancel</button>
		<button type="button" class="btn primary" disabled={blocked || n === 0} onclick={run}>
			Import {n.toLocaleString()}
		</button>
	</div>
{/snippet}

<style>
	.result {
		margin: 0;
		font-size: 14.5px;
		font-weight: 600;
	}

	.creates {
		padding: 10px 12px;
		border-radius: var(--btn-radius, 9px);
		background: var(--bg-primary);
		font-size: 13px;
	}

	.creates p {
		margin: 2px 0;
	}

	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
		gap: 10px 12px;
		align-items: end;
	}

	.field,
	.pnote {
		display: flex;
		flex-direction: column;
		gap: 5px;
		min-width: 0;
	}

	.wide {
		grid-column: 1 / -1;
	}

	.mode {
		display: flex;
		flex-wrap: wrap;
		column-gap: 16px;
	}

	.preview {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.prow {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 44px;
		border-bottom: 1px solid var(--table-line, rgba(128, 128, 128, 0.2));
		font-variant-numeric: tabular-nums;
		cursor: pointer;
	}

	.off {
		opacity: 0.6;
	}

	.pnote {
		flex: 1;
		gap: 0;
	}

	.ellipsis {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.small {
		font-size: 12px;
	}

	.in {
		color: var(--add-fg, var(--ok, #23703c));
	}
</style>
