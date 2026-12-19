<script lang="ts">
	import { getAppState } from '../../stores/app.svelte';
	import Toggle from '../Toggle.svelte';
	import { isMobile } from '../../platform';

	const app = getAppState();
	const s = $derived(app.settings);

	/** Tab limits offered (0 = no limit). */
	const MAX_TABS = [2, 3, 4, 5, 6, 8, 10, 15, 0];
</script>

<div class="st">
	<section class="group">
		<h3>Markdown</h3>
		<div class="row">
			<div class="label">
				<span class="name">Ghost Syntax</span>
				<span class="desc">Fade Markdown symbols until hover or caret</span>
			</div>
			<Toggle
				on={s.ghost}
				label="Ghost Syntax"
				onflip={() => app.updateSettings({ ghost: !s.ghost })}
			/>
		</div>
		<div class="row">
			<div class="label">
				<span class="name">Highlights</span>
				<span class="desc"
					>Tint text marked by a <code>&lt;!-- highlight --&gt;</code> comment line</span
				>
			</div>
			<Toggle
				on={s.highlights}
				label="Highlights"
				onflip={() => app.updateSettings({ highlights: !s.highlights })}
			/>
		</div>
	</section>
	<section class="group">
		<h3>Notes</h3>
		<div class="row">
			<div class="label">
				<span class="name">Tabs</span>
				<span class="desc"
					>Keep several notes open above the editor. Each note you open or create gets a tab of its
					own</span
				>
			</div>
			<Toggle on={s.tabs} label="Tabs" onflip={() => app.updateSettings({ tabs: !s.tabs })} />
		</div>
		{#if s.tabs}
			<div class="row">
				<div class="label">
					<label class="name" for="max-tabs">Tab limit</label>
					<span class="desc">With this many open, a note opens in the current tab</span>
				</div>
				<select
					id="max-tabs"
					value={s.maxTabs}
					onchange={(e) => app.updateSettings({ maxTabs: Number(e.currentTarget.value) })}
				>
					{#each MAX_TABS as n (n)}<option value={n}>{n || 'No limit'}</option>{/each}
				</select>
			</div>
		{/if}
	</section>
	<!-- No Vim on touch hosts (on-screen keyboard; the editor ignores the setting there). -->
	{#if !isMobile}
		<section class="group">
			<h3>Keyboard</h3>
			<div class="row">
				<div class="label">
					<span class="name">Vim motions</span>
					<span class="desc">Modal editing (normal · insert · visual)</span>
				</div>
				<Toggle on={s.vim} label="Vim motions" onflip={() => app.updateSettings({ vim: !s.vim })} />
			</div>
		</section>
	{/if}
</div>
