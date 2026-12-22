<script lang="ts">
	import { getAppState } from '../../stores/app.svelte';
	import { untrack } from 'svelte';
	import { platform } from '../../platform';
	import { runStorageMigration, scanStorage, type StorageScan } from '../../storage';

	const app = getAppState();
	const s = $derived(app.settings);
	/** Phones and the browser keep the notes where only fr5a gets at them: no folder to choose. */
	const ownFolder = !['android', 'ios', 'web'].includes(platform.platform);
	const visibleHiddenFolders = $derived(s.hiddenFolders.filter((f) => !app.ownedParent(f)));

	// Storage: the opt-in move of old images / saved chats into `.fr5a/`.
	let storageTick = $state(0);
	let migrating = $state(false);
	const storageScan = $derived.by(() => {
		void storageTick;
		return untrack(() => scanStorage(app).catch(() => null));
	});
	const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
	function storageLabel(scan: StorageScan): string {
		// Images wait while encrypted notes can't be read (their links couldn't follow).
		const parts = [
			scan.assets.length && !scan.locked ? plural(scan.assets.length, 'image') : '',
			scan.chats.length ? plural(scan.chats.length, 'saved chat') : ''
		].filter(Boolean);
		return parts.length ? `Move ${parts.join(' and ')} into .fr5a` : 'Images wait for an unlock';
	}
	async function migrate(scan: StorageScan): Promise<void> {
		migrating = true;
		try {
			const res = await runStorageMigration(app, scan);
			const left = res.skipped.length
				? ` · ${plural(res.skipped.length, 'note')} left as they were (couldn’t be read)`
				: '';
			app.notify(
				'ok',
				`Moved ${plural(res.moved, 'file')}, updated ${plural(res.rewritten, 'note')}${left}`
			);
		} catch (err) {
			app.notify('error', `Couldn’t move the files: ${err instanceof Error ? err.message : err}`);
		} finally {
			migrating = false;
			storageTick++;
		}
	}
</script>

<div class="st">
	{#if ownFolder}
		<section class="group">
			<h3>Notes folder</h3>
			<div class="row">
				<div class="label">
					<span class="name">Where your notes are</span>
					<span class="desc path" title={app.workspace ?? ''}>{app.workspace ?? 'Not set'}</span>
				</div>
				<button class="btn" onclick={() => app.pickWorkspace()}>Change…</button>
			</div>
		</section>
	{/if}
	{#if visibleHiddenFolders.length}
		<section class="group">
			<h3>Hidden folders</h3>
			<p class="prose">
				Kept out of the sidebar, All Notes, tags and search. They stay on disk and keep syncing.
			</p>
			{#each visibleHiddenFolders as f (f)}
				<div class="row">
					<div class="label">
						<span class="name">{f.split('/').pop()}</span>
						{#if f.includes('/')}<span class="desc path">{f}</span>{/if}
					</div>
					<div class="row-actions">
						<button class="btn" onclick={() => app.openHiddenFolder(f)}>Open</button>
						<button class="btn" onclick={() => app.setFolderListed(f, true)}>Show</button>
					</div>
				</div>
			{/each}
		</section>
	{:else}
		<section class="group">
			<h3>Hidden folders</h3>
			<p class="prose">
				None. Hide a folder from its menu in the sidebar, and you can open or show it here.
			</p>
		</section>
	{/if}
	{#await storageScan then scan}
		{#if scan && (scan.assets.length || scan.chats.length)}
			<section class="group" aria-label="Storage">
				<h3>Storage</h3>
				<p class="prose">
					Images and saved AI chats now live in the hidden <code>.fr5a</code> folder, which syncs
					with your notes. Older ones are still in <code>assets/</code> and
					<code>{scan.chatsDir}/</code>. Links in your notes are updated and their dates stay as
					they are.
				</p>
				<div class="row wrap">
					<div class="label">
						<span class="name">{storageLabel(scan)}</span>
						{#if scan.locked && scan.assets.length}<span class="desc"
								>{plural(scan.locked, 'encrypted note')} can’t be read now: enter your passphrase to move
								the {plural(scan.assets.length, 'image')} too.</span
							>{/if}
					</div>
					<button
						class="btn"
						disabled={migrating || (!!scan.locked && !scan.chats.length)}
						onclick={() => migrate(scan)}>{migrating ? 'Moving…' : 'Move'}</button
					>
				</div>
			</section>
		{/if}
	{/await}
</div>
