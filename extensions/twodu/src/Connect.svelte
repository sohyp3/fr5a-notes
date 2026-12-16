<script lang="ts">
	import { DEFAULT_URL, UPDATE_HOST } from './client';
	import type { TwoduStore } from './store.svelte';

	let { store }: { store: TwoduStore } = $props();
	let url = $state(DEFAULT_URL);
	let key = $state('');
	let working = $state(false);
	let problem = $state<string | null>(null);
	const supported = $derived(!!store.host.http && !!store.host.secrets);

	async function submit(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		if (working || !key.trim()) return;
		working = true;
		problem = null;
		try {
			await store.connect(url, key);
			key = '';
		} catch (err) {
			problem = err instanceof Error ? err.message : String(err);
		} finally {
			working = false;
		}
	}
</script>

<h2>Connect 2du</h2>
{#if !supported}
	<p role="alert">{UPDATE_HOST}</p>
{:else}
	<p class="muted">
		In 2du, open Settings → Agents & keys, create a “Read & write” key and paste it here. It stays
		in this device’s secure storage.
	</p>
	<form onsubmit={submit}>
		<label>
			Address
			<input bind:value={url} autocapitalize="off" autocomplete="off" spellcheck="false" required />
		</label>
		<label>
			Key
			<input type="password" bind:value={key} autocomplete="off" required />
		</label>
		{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
		<button class="btn primary" disabled={working || !key.trim()}>
			{working ? 'Connecting…' : 'Connect'}
		</button>
	</form>
{/if}

<style>
	h2 {
		margin: 8px 0 0;
		color: var(--text-strong);
		font-size: 20px;
	}
	.problem {
		margin: 0;
		color: var(--danger);
	}
</style>
