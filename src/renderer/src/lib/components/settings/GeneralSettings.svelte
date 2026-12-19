<script lang="ts">
	import { getAppState } from '../../stores/app.svelte';
	import type { OpenIn, StartOn } from '../../stores/app.svelte';
	import { isMobile } from '../../platform';

	const app = getAppState();
	const s = $derived(app.settings);
	const OPEN_IN: { id: OpenIn; label: string }[] = [
		{ id: 'auto', label: 'Auto' },
		{ id: 'view', label: 'View' },
		{ id: 'edit', label: 'Edit' }
	];

	const START_ON: { id: StartOn; label: string }[] = [
		{ id: 'notes', label: 'Notes' },
		{ id: 'chat', label: 'Chat' }
	];
</script>

<div class="st">
	{#if app.startChoice}
		<section class="group">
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
	<section class="group">
		<h3>Notes</h3>
		<div class="row wrap">
			<div class="label">
				<span class="name">Open notes in</span>
				<span class="desc"
					>Auto: view mode on touch devices (no keyboard pops up), edit mode with a mouse. New notes
					always open for editing.</span
				>
			</div>
			<div class="segmented" role="radiogroup" aria-label="Open notes in">
				{#each OPEN_IN as o (o.id)}
					<button
						class={['seg', { on: s.openIn === o.id }]}
						role="radio"
						aria-checked={s.openIn === o.id}
						onclick={() => app.updateSettings({ openIn: o.id })}>{o.label}</button
					>
				{/each}
			</div>
		</div>
	</section>
	<section class="group">
		<h3>Library</h3>
		<div class="row">
			<div class="label">
				<span class="name">Notes folder</span>
				<span class="desc path" title={app.workspace ?? ''}>{app.workspace ?? 'Not set'}</span>
			</div>
			{#if !isMobile}
				<button class="btn" onclick={() => app.pickWorkspace()}>Change…</button>
			{/if}
		</div>
	</section>
</div>
