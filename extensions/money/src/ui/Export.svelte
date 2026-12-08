<script lang="ts">
	import type { ExtensionHost } from '../host';
	import type { MoneyStore } from '../store.svelte';
	import { exportFileName, exportRows, toCsv } from '../csv/map';
	import { filterTxs, localDate } from './filters';
	import Modal from './Modal.svelte';

	let { store, host, onClose }: { store: MoneyStore; host: ExtensionHost; onClose: () => void } =
		$props();

	const today = localDate();
	let all = $state(false);
	let busy = $state(false);

	const filtered = $derived(filterTxs(store.ledger, store.txFilter, today));
	const txs = $derived(all ? [...store.ledger.txs.values()] : filtered);
	const sheet = $derived(store.layout !== 'desktop');

	function count(n: number): string {
		return `${n.toLocaleString()} ${n === 1 ? 'transaction' : 'transactions'}`;
	}

	async function save(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy || !store.activeBook) return;
		busy = true;
		const name = exportFileName(store.activeBook, today);
		try {
			const text = toCsv(exportRows(store.ledger, txs));
			const result = await host.files.save(name, text, 'text/csv');
			if (result === null) return;
			const native = host.platform === 'android' || host.platform === 'ios';
			host.ui.notify(
				'ok',
				result === 'downloaded'
					? `Downloaded ${name}`
					: result === 'saved-app'
						? `Saved to Android/data/…/files/fr5a/${name} (Documents needs Android 11)`
						: native
							? `Saved to Documents/fr5a/${name}`
							: `Saved ${name}`
			);
			onClose();
		} catch (err) {
			host.ui.notify('error', err instanceof Error ? err.message : String(err));
		} finally {
			busy = false;
		}
	}
</script>

<Modal {host} title="Export CSV" {sheet} {onClose}>
	<form class="stack" onsubmit={(e) => void save(e)}>
		<fieldset class="choice">
			<legend class="label">Transactions</legend>
			<label class="check">
				<input type="radio" name="scope" checked={!all} onchange={() => (all = false)} />
				<span>Current filters <small>{count(filtered.length)}</small></span>
			</label>
			<label class="check">
				<input type="radio" name="scope" checked={all} onchange={() => (all = true)} />
				<span>All <small>{count(store.ledger.txs.size)}</small></span>
			</label>
		</fieldset>
		<p class="hint">
			Columns: date, type, amount, currency, from, to, note, id, to_amount. Import this file again
			to restore or update these transactions.
		</p>
		<div class="actions">
			<button type="button" class="btn secondary" onclick={onClose}>Cancel</button>
			<button type="submit" class="btn primary" disabled={busy || txs.length === 0}>Export</button>
		</div>
	</form>
</Modal>

<style>
	.choice {
		display: flex;
		flex-direction: column;
		margin: 0;
		padding: 0;
		border: 0;
	}

	small {
		margin-left: 6px;
		font-size: 12.5px;
		color: var(--text-muted, var(--text-main));
	}
</style>
