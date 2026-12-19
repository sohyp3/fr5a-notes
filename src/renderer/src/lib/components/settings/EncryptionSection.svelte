<script lang="ts">
	import { getAppState } from '../../stores/app.svelte';
	import Toggle from '../Toggle.svelte';

	const app = getAppState();
	const s = $derived(app.settings);
</script>

<section class="st group">
	<div class="row">
		<div class="label">
			<span class="name">Encrypt notes</span>
			<span class="desc"
				>Keep chosen notes encrypted with your PGP key: only devices that have the key can read
				them, and git syncs the encrypted text.</span
			>
		</div>
		<Toggle
			on={s.encryption}
			label="Encrypt notes"
			onflip={() => app.updateSettings({ encryption: !s.encryption })}
		/>
	</div>
</section>
<!-- Off = no crypto code or key loaded (EncryptionSettings + OpenPGP are lazy chunks). -->
{#if s.encryption}
	{#await import('../EncryptionSettings.svelte') then m}
		<m.default />
	{/await}
{/if}
