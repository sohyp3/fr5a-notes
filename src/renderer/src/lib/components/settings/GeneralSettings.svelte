<script lang="ts">
	import { getAppState } from '../../stores/app.svelte';
	import type { StartOn } from '../../stores/app.svelte';

	const app = getAppState();
	const s = $derived(app.settings);

	const START_ON: { id: StartOn; label: string }[] = [
		{ id: 'notes', label: 'Notes' },
		{ id: 'chat', label: 'Chat' }
	];
</script>

{#if app.startChoice}
	<section class="st group">
		<h3>Start</h3>
		<div class="row wrap">
			<div class="label">
				<span class="name">Open fr5a on</span>
				<span class="desc">What you see first. Your notes are there either way.</span>
			</div>
			<div class="segmented" role="radiogroup" aria-label="Open fr5a on">
				{#each START_ON as o (o.id)}
					<button
						class={['seg', { on: s.startOn === o.id }]}
						role="radio"
						aria-checked={s.startOn === o.id}
						onclick={() => app.updateSettings({ startOn: o.id })}>{o.label}</button
					>
				{/each}
			</div>
		</div>
	</section>
{/if}
