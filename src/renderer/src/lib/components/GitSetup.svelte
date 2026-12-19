<script lang="ts">
	import { onMount } from 'svelte';
	import { getAppState } from '../stores/app.svelte';
	import { platform } from '../platform';
	import { isDesktop } from '../platform/desktop';
	import { syncErrorMessage } from '../sync';
	import EmptyState from './EmptyState.svelte';
	import Toggle from './Toggle.svelte';
	import mascotSynced from '$lib/assets/fr5a-synced.png';

	// Where the notes sync to: any git address, connected here with a token (or, on a computer,
	// by git itself), and whether they do it by themselves.
	const app = getAppState();
	const remote = $derived(app.syncStatus?.remote ?? null);
	const hasToken = $derived(app.syncStatus?.hasToken ?? false);
	let loaded = $state(false);
	/** The form is open over a remote that works: another address, or a new token. */
	let changing = $state(false);
	let url = $state('');
	let token = $state('');
	let working = $state(false);
	let message = $state<{ kind: 'ok' | 'error'; text: string } | null>(null);

	const moves = $derived(changing && url.trim() !== remote);
	/** An empty token field keeps the saved one. Another address never gets it. */
	const keepsToken = $derived(hasToken && !moves);

	onMount(async () => {
		await app.loadSyncStatus();
		loaded = true;
	});

	const status = $derived.by(() => {
		if (app.syncing) return 'Syncing…';
		if (app.syncProblem) return app.syncProblem;
		if (app.syncWaits) return 'Some changes aren’t sent yet.';
		if (app.lastSync === null) return 'Nothing to send.';
		const at = new Date(app.lastSync).toLocaleTimeString([], {
			hour: 'numeric',
			minute: '2-digit'
		});
		return `Up to date, last synced at ${at}.`;
	});

	function change(): void {
		url = remote ?? '';
		message = null;
		changing = true;
	}

	async function connect(): Promise<void> {
		if (!platform.syncSetup) return;
		working = true;
		message = null;
		const res = await platform.syncSetup(url, token, changing);
		token = '';
		working = false;
		await app.loadSyncStatus();
		if (!res.ok) {
			message = { kind: 'error', text: syncErrorMessage(res.error) };
			return;
		}
		changing = false;
		// Connected here, so fr5a looks after it.
		app.setSyncsItself(true);
		message =
			res.result.status === 'conflict'
				? { kind: 'error', text: 'Connected, but some notes conflict. Resolve them to finish.' }
				: { kind: 'ok', text: 'Connected and up to date.' };
	}

	async function forget(): Promise<void> {
		await platform.syncForgetToken?.();
		await app.loadSyncStatus();
	}
</script>

<section class="group">
	<h2>Git sync</h2>
	<div class="row">
		<div class="label">
			<span class="name">Address</span>
			<!-- Without a login someone put in the URL. -->
			<span class="desc">
				{remote?.replace(/^(https?:\/\/)[^/]*@/, '$1') ?? 'Not connected'}
			</span>
		</div>
		{#if remote && !changing}
			<button class="btn" onclick={change}>Change…</button>
		{/if}
	</div>
	{#if remote && !changing}
		<div class="row">
			<div class="label">
				<span class="name">Status</span>
				<span class={['desc', { error: app.syncProblem }]}>{status}</span>
			</div>
			<button class="btn" onclick={() => app.sync()} disabled={app.syncing === 'shown'}>
				Sync now
			</button>
		</div>
		<div class="row">
			<div class="label">
				<span class="name">Sync automatically</span>
				<span class="desc">
					Shortly after you stop typing, every few minutes, and when you leave the app
				</span>
			</div>
			<Toggle
				on={app.syncsItself}
				label="Sync automatically"
				onflip={() => app.setSyncsItself(!app.syncsItself)}
			/>
		</div>
	{/if}
	{#if hasToken && !changing}
		<div class="row">
			<div class="label">
				<span class="name">Access token</span>
				<span class="desc">Saved in secure storage</span>
			</div>
			<button class="btn" onclick={forget} disabled={working}>Forget token</button>
		</div>
	{/if}
	{#if loaded && (!remote || changing)}
		<div class="row stack">
			<label class="field">
				<span class="name">HTTPS clone URL</span>
				<input
					type="url"
					inputmode="url"
					autocomplete="off"
					spellcheck="false"
					placeholder="https://github.com/you/notes.git"
					bind:value={url}
				/>
			</label>
			<label class="field">
				<span class="name">Access token</span>
				{#if isDesktop() && !keepsToken}
					<span class="desc">Leave it empty to use this computer’s own git login.</span>
				{/if}
				<input
					type="password"
					autocomplete="off"
					placeholder={keepsToken ? 'Saved in secure storage' : 'ghp_…'}
					bind:value={token}
				/>
			</label>
			{#if moves}
				<p class="msg">
					Your notes and their history move to the new address. The old one keeps its copy.
				</p>
			{/if}
			{#if message?.kind === 'error'}<p class="msg error" role="alert">{message.text}</p>{/if}
			<div class="actions">
				{#if changing}
					<button class="btn" onclick={() => (changing = false)} disabled={working}>Cancel</button>
				{/if}
				<button class="btn primary" onclick={connect} disabled={working || !url.trim()}>
					{working ? 'Connecting…' : 'Connect'}
				</button>
			</div>
		</div>
	{:else if message?.kind === 'ok'}
		<EmptyState small src={mascotSynced} title={message.text} />
	{:else if message}
		<p class="msg error" role="alert">{message.text}</p>
	{/if}
</section>

<style>
	.group {
		margin-bottom: 30px;
	}
	.group h2 {
		font-size: 13px;
		font-weight: 600;
		color: var(--text-muted);
		margin: 0 0 6px;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 12px 2px;
		box-shadow: inset 0 -1px 0 var(--bg-hover);
	}
	.row.stack {
		flex-direction: column;
		align-items: stretch;
		gap: 12px;
		box-shadow: none;
	}
	.label,
	.field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}
	.name {
		font-size: 14px;
		color: var(--text-strong);
	}
	.desc {
		font-size: 12.5px;
		color: var(--text-muted);
		overflow-wrap: anywhere;
	}
	input {
		font: inherit;
		font-size: 14px;
		padding: 9px 11px;
		border-radius: 8px;
		border: 1px solid var(--bg-hover);
		background: var(--bg-secondary);
		color: var(--text-main);
	}
	input:focus {
		outline: 2px solid var(--focus-ring);
		outline-offset: -1px;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
	.btn {
		padding: 0 14px;
		border-radius: var(--btn-radius);
		background: var(--bg-hover);
		color: var(--text-main);
		font-size: 13.5px;
		font-weight: 500;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: var(--btn-h-dense);
		transition:
			background var(--dur-fast) ease,
			filter var(--dur-fast) ease,
			transform var(--dur-fast) ease;
	}
	:global(html[data-touch]) .btn {
		min-height: var(--tap);
	}
	@media (hover: hover) {
		.btn:hover:not(:disabled) {
			background: var(--bg-active);
		}
		.btn.primary:hover:not(:disabled) {
			background: var(--accent);
			filter: brightness(1.08);
		}
	}
	.btn:active:not(:disabled) {
		transform: scale(var(--press));
	}
	.btn.primary {
		background: var(--accent);
		color: var(--on-accent);
	}
	.btn:disabled {
		opacity: 0.5;
	}
	.msg {
		margin: 0;
		font-size: 13px;
		color: var(--text-muted);
	}
	.error,
	.msg.error {
		color: var(--danger);
	}
</style>
