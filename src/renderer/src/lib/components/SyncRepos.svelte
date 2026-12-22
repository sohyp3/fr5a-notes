<script lang="ts">
	import { onMount } from 'svelte';
	import { getAppState } from '../stores/app.svelte';
	import { isMobile, platform } from '../platform';
	import { syncErrorMessage } from '../sync';
	import type { SyncRepo } from '../../../../shared/types';

	// Root + nested repos, each syncing to its own remote. Desktop also finds
	// nested repos on disk; both can add one here (clone into a new folder, or
	// turn a folder that already has notes into its own repo).
	const app = getAppState();
	const mobile = isMobile;
	let repos = $state.raw<SyncRepo[]>([]);
	let adding = $state(false);
	let folder = $state('');
	let url = $state('');
	let token = $state('');
	let working = $state(false);
	let message = $state<{ kind: 'ok' | 'error'; text: string } | null>(null);

	async function load(): Promise<void> {
		repos = (await platform.syncRepos?.()) ?? [];
	}
	onMount(load);

	async function add(): Promise<void> {
		if (!platform.syncAddRepo) return;
		working = true;
		message = null;
		const name = folder.trim().replace(/^\/+|\/+$/g, '');
		const res = await platform.syncAddRepo(name, url, token);
		token = '';
		working = false;
		if (!res.ok) message = { kind: 'error', text: syncErrorMessage(res.error) };
		else {
			message = {
				kind: 'ok',
				text:
					res.result.status === 'conflict'
						? `Connected ${name}. Its notes and the remote's overlap: resolve the conflicts to finish.`
						: `Connected ${name}. Sync to upload its notes; the root stops syncing them from its next commit.`
			};
			adding = false;
			folder = url = '';
			await app.refresh();
		}
		await load();
	}

	/** Folders that could get their own repo (not already one). */
	const candidates = $derived(app.folders.filter((f) => !repos.some((r) => r.path === f)));

	async function remove(path: string): Promise<void> {
		await platform.syncRemoveRepo?.(path);
		await load();
	}
</script>

<section class="st group">
	<h3>Folders with a repository of their own</h3>
	<p class="lead">
		A folder with its own git repo syncs to its own remote and is kept out of the root repo (added
		to <code>.gitignore</code>). Use it to send <code>private/</code> or <code>.fr5a/</code>
		(AI sessions) only to your server. A new folder is cloned into; a folder that already has notes becomes
		its own repo, and the root stops tracking it — what the root already pushed stays in its history.
		{#if !mobile}Uses your system git credentials (SSH keys, or the credential helper your notes
			repo uses).{/if}
	</p>
	{#each repos as r (r.path)}
		<div class="row">
			<div class="label">
				<span class="name">{r.path || 'All notes (root)'}</span>
				<span class="desc">{r.remote ?? 'Not connected'}</span>
			</div>
			{#if r.path && platform.syncRemoveRepo}
				<button class="btn" onclick={() => remove(r.path)}>Stop syncing</button>
			{/if}
		</div>
	{/each}
	{#if message && !adding}<p class={['msg', { error: message.kind === 'error' }]}>
			{message.text}
		</p>{/if}
	{#if platform.syncAddRepo}
		{#if adding}
			<div class="row stack">
				<label class="field">
					<span class="name">Folder</span>
					<input
						bind:value={folder}
						placeholder="private  or  .fr5a"
						autocomplete="off"
						list="repo-folders"
					/>
					<datalist id="repo-folders">
						{#each candidates as f (f)}<option value={f}></option>{/each}
					</datalist>
				</label>
				<label class="field">
					<span class="name">{mobile ? 'HTTPS clone URL' : 'Clone URL (https or SSH)'}</span>
					<input
						type="url"
						inputmode="url"
						bind:value={url}
						autocomplete="off"
						placeholder="https://git.example.com/me/private.git"
					/>
				</label>
				{#if mobile}
					<label class="field">
						<span class="name">Token</span>
						<input type="password" bind:value={token} autocomplete="off" />
					</label>
				{/if}
				{#if message}<p class={['msg', { error: message.kind === 'error' }]}>{message.text}</p>{/if}
				<div class="actions">
					<button class="btn" onclick={() => (adding = false)}>Cancel</button>
					<button
						class="btn primary"
						disabled={working || !folder.trim() || !url.trim()}
						onclick={add}
					>
						{working ? 'Connecting…' : 'Connect'}
					</button>
				</div>
			</div>
		{:else}
			<div class="row">
				<button class="btn" onclick={() => (adding = true)}>Add a folder…</button>
			</div>
		{/if}
	{/if}
</section>
