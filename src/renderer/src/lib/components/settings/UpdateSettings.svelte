<script lang="ts">
	import { getAppState } from '../../stores/app.svelte';
	import Toggle from '../Toggle.svelte';
	import { updates } from '../../updates.svelte';

	const app = getAppState();
	const s = $derived(app.settings);
	/** This build has an updates folder, so say where new versions come from. */
	const UPDATES: boolean = !!import.meta.env.VITE_FR5A_UPDATE_URL;
</script>

<div class="st">
	{#if updates.can}
		{@const { found, checking } = updates}
		<section class="group" aria-label="Updates">
			<h3>Updates</h3>
			<div class="row">
				<div class="label" role="status">
					<span class="name">
						{found ? `fr5a ${found.version} is ready` : `fr5a ${__APP_VERSION__}`}
					</span>
					{#if updates.progress || updates.problem || checking || updates.checked}
						<span class="desc"
							>{updates.progress ||
								(checking
									? 'Looking for a new version…'
									: updates.problem ||
										(found ? found.notes || `You have ${__APP_VERSION__}.` : 'Up to date.'))}</span
						>
					{/if}
				</div>
				<button
					class="btn"
					disabled={checking || updates.done !== null}
					onclick={() => void (found ? updates.install() : updates.check())}
					>{found ? 'Update' : 'Check now'}</button
				>
			</div>
			<div class="row">
				<div class="label">
					<span class="name">Look for updates by itself</span>
					<span class="desc">Nothing is installed until you press Update.</span>
				</div>
				<Toggle
					on={s.checkUpdates}
					label="Look for updates by itself"
					onflip={() => app.updateSettings({ checkUpdates: !s.checkUpdates })}
				/>
			</div>
		</section>
	{:else if UPDATES}
		<section class="group" aria-label="Updates">
			<h3>Updates</h3>
			<p class="prose">
				fr5a {__APP_VERSION__}. New versions come from where you installed fr5a.
			</p>
		</section>
	{/if}
</div>
