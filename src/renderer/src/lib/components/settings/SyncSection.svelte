<script lang="ts">
	import { isMobile, platform } from '../../platform';
	import { getAppState } from '../../stores/app.svelte';
	import GitSetup from '../GitSetup.svelte';

	const app = getAppState();
	const changed = $derived(app.changes?.length ?? 0);
</script>

{#if platform.syncSetup}<GitSetup />{/if}
<section class="st group">
	<div class="row">
		<div class="label">
			<span class="name">Changed since the last sync</span>
			<span class="desc"
				>{app.changes === null
					? 'Nothing synced from here yet'
					: `${changed} ${changed === 1 ? 'note' : 'notes'}`}</span
			>
		</div>
		<button class="btn" onclick={() => app.showChanges()}>Review…</button>
	</div>
	{#if !isMobile}
		<p class="prose">
			Sync runs the system <code>git</code> in your notes folder: your edits are committed, merged with
			the remote, then sent (never force-pushed). It uses your git credentials, unless you saved a token
			here.
		</p>
	{/if}
</section>
