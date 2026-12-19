<script lang="ts">
	import { getAppState } from '../../stores/app.svelte';
	import { platform } from '../../platform';
	import Icon from '../Icon.svelte';
	import {
		BAR_ICONS,
		BAR_LABELS,
		FORMAT_ITEMS,
		INSERT_ITEMS,
		NOTE_ITEMS,
		isInsertItem,
		type BarItem
	} from '../../noteBar';

	const app = getAppState();
	const s = $derived(app.settings);

	/** Note actions offered: the AI button only while AI is on. */
	const noteBarItems = $derived(NOTE_ITEMS.filter((id) => id !== 'ai' || app.aiPane));
	/**
	 * While editing. Touch: the formatting toolbar's buttons, then insert actions
	 * (Insert itself is that toolbar's, so not movable). Mouse: insert actions.
	 */
	const insertBarItems = $derived<BarItem[]>([
		...(app.touch ? FORMAT_ITEMS : ['insert' as const]),
		...INSERT_ITEMS.filter(
			(id) => (id !== 'image' || !!platform.saveAsset) && (id !== 'highlight' || s.highlights)
		)
	]);
	const BAR_DESC: Partial<Record<BarItem, string>> = {
		insert: 'Image, table, link and highlight without a button of their own',
		edit: 'Switch between reading and editing',
		dir: 'Left-to-right or right-to-left'
	};
</script>

{#snippet barRow(id: BarItem)}
	{@const spot = app.barSpot(id)}
	<div class="row">
		<div class="label">
			<span class="name bar-name"><Icon name={BAR_ICONS[id]} size={15} />{BAR_LABELS[id]}</span>
			{#if BAR_DESC[id]}<span class="desc">{BAR_DESC[id]}</span>{/if}
		</div>
		<div class="segmented" role="radiogroup" aria-label={BAR_LABELS[id]}>
			{#each ['bar', 'menu'] as const as to (to)}
				<button
					class={['seg', { on: spot === to }]}
					role="radio"
					aria-checked={spot === to}
					onclick={() => app.setBarSpot(id, to)}
					>{to === 'bar' ? 'Bar' : isInsertItem(id) ? 'Insert' : 'Menu'}</button
				>
			{/each}
		</div>
	</div>
{/snippet}

<div class="st">
	<section class="group">
		<h3>Note bar</h3>
		<p class="prose">
			The buttons above a note. Keep the ones you use in the bar and the rest in its ⋯ menu. Set for
			this device only, so a phone and a computer can differ. Buttons that don’t fit the bar wait in
			⋯.
		</p>
		{#each noteBarItems as id (id)}{@render barRow(id)}{/each}
	</section>
	<section class="group">
		<h3>{app.touch ? 'Formatting toolbar' : 'While editing'}</h3>
		<p class="prose">
			{#if app.touch}
				The toolbar under the note while you edit. Buttons moved out of it wait in its ⋯ menu;
				Image, Table and Highlight in Insert (+).
			{:else}
				Shown in the bar while you edit. Insert (+) holds what isn’t a button of its own.
			{/if}
		</p>
		{#each insertBarItems as id (id)}{@render barRow(id)}{/each}
	</section>
	{#if Object.keys(s.bar ?? {}).length}
		<section class="group">
			<div class="row">
				<div class="label">
					<span class="name">Default layout</span>
					<span class="desc">Put every button back where it started</span>
				</div>
				<button class="btn" onclick={() => app.updateSettings({ bar: {} })}>Reset</button>
			</div>
		</section>
	{/if}
</div>
