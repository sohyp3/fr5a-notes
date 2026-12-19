<script lang="ts">
	import { getAppState } from '../../stores/app.svelte';
	import Toggle from '../Toggle.svelte';

	/** `part`: which of the AI's settings (AiSettings.svelte). */
	let { part = 'models' }: { part?: 'models' | 'search' | 'more' } = $props();

	const app = getAppState();
	const s = $derived(app.settings);
</script>

{#if part === 'models'}
	<section class="st group">
		<h3>Your own AI key</h3>
		<div class="row">
			<div class="label">
				<span class="name">Use your own AI key</span>
				<span class="desc">Chat, skills and fact-checking with any provider (Mod+J)</span>
			</div>
			<Toggle
				on={s.ai}
				label="Use your own AI key"
				onflip={() => app.updateSettings({ ai: !s.ai })}
			/>
		</div>
	</section>
{/if}
<!-- AI off = no harness code loaded at all (AiSettings is a lazy chunk). -->
{#if s.ai}
	{#await import('../harness/AiSettings.svelte') then m}
		<m.default {part} />
	{/await}
{/if}
