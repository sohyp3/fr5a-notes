<script lang="ts">
	import { getAppState } from '../../stores/app.svelte';
	import { SHORTCUTS, VIM_SHORTCUTS as vimShortcuts, shortcutOn } from '../../shortcuts';

	const app = getAppState();
	const s = $derived(app.settings);
	const shortcuts = $derived(SHORTCUTS.filter((sc) => shortcutOn(sc, s)));
</script>

<div class="st">
	<section class="group">
		<h3>Everywhere</h3>
		{#each shortcuts as sc (sc.desc)}
			<div class="sc-row">
				<span class="sc-desc">{sc.desc}</span>
				<span class="keys">
					{#each sc.keys as k, i (i)}
						{#if i > 0}<span class="plus">+</span>{/if}
						<kbd>{k}</kbd>
					{/each}
				</span>
			</div>
		{/each}
	</section>
	{#if s.vim}
		<section class="group">
			<h3>Vim motions</h3>
			{#each vimShortcuts as sc (sc.desc)}
				<div class="sc-row">
					<span class="sc-desc">{sc.desc}</span>
					<span class="keys">
						{#each sc.keys as k, i (i)}<kbd>{k}</kbd>{/each}
					</span>
				</div>
			{/each}
		</section>
	{/if}
	<p class="note">
		<strong>Mod</strong> is <kbd>⌘</kbd> on macOS and <kbd>Ctrl</kbd> on Linux / Windows.
		<kbd>Mod</kbd> + <kbd>/</kbd> shows this list anywhere.
	</p>
</div>
