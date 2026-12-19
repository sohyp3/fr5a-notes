<script lang="ts">
	import { getAppState } from '../../stores/app.svelte';
	import Toggle from '../Toggle.svelte';

	const app = getAppState();
	const s = $derived(app.settings);
</script>

<div class="st">
	<section class="group">
		<h3>Note links &amp; graph</h3>
		<p class="prose">
			A link to a note is plain Markdown, <code>[text](folder/note.md)</code>. Insert → Link types
			it and suggests notes as you fill in the path. A tap follows a link in view mode, Mod+click
			while editing.
		</p>
		<div class="row">
			<div class="label">
				<span class="name">Note links &amp; graph</span>
				<span class="desc"
					>Note suggestions inside <code>[text](</code>, following links, and the automatic graph of
					links and tags</span
				>
			</div>
			<Toggle
				on={s.linkedNotes}
				label="Note links & graph"
				onflip={() => app.updateSettings({ linkedNotes: !s.linkedNotes })}
			/>
		</div>
	</section>
	<section class="group">
		<h3>Mind maps</h3>
		<div class="row">
			<div class="label">
				<span class="name">Mind maps</span>
				<span class="desc"
					>Canvases of ideas, notes and tags you arrange yourself, saved as JSON Canvas files in <code
						>.fr5a/maps</code
					>. Their text isn’t encrypted, even when encryption is on.</span
				>
			</div>
			<Toggle
				on={s.mindMaps}
				label="Mind maps"
				onflip={() => app.updateSettings({ mindMaps: !s.mindMaps })}
			/>
		</div>
		{#if s.mindMaps || s.linkedNotes}
			<div class="row">
				<div class="label">
					<span class="name">{s.mindMaps ? 'Your maps' : 'The graph'}</span>
					<span class="desc">Mod+G opens {s.mindMaps ? 'the last one' : 'it'}</span>
				</div>
				<button class="btn" onclick={() => app.openGraph()}
					>{s.mindMaps ? 'Open mind maps' : 'Open the graph'}</button
				>
			</div>
		{/if}
	</section>
</div>
