<script lang="ts">
	import { getAppState } from '../../stores/app.svelte';
	import { AR_FONTS, EN_FONTS, UI_FONTS } from '../../fonts';

	const app = getAppState();
	const s = $derived(app.settings);
</script>

<div class="st">
	<section class="group">
		<h3>Fonts</h3>
		<div class="row wrap">
			<label class="label" for="ui-font">
				<span class="name">Interface</span>
				<span class="desc">Sidebar, lists and controls</span>
			</label>
			<select
				id="ui-font"
				value={s.uiFont}
				onchange={(e) => app.updateSettings({ uiFont: e.currentTarget.value })}
			>
				{#each UI_FONTS as f (f.id)}<option value={f.id}>{f.label}</option>{/each}
			</select>
		</div>
		<div class="row wrap">
			<label class="label" for="en-font">
				<span class="name">English</span>
				<span class="desc">Latin text in notes</span>
			</label>
			<select
				id="en-font"
				value={s.enFont}
				onchange={(e) => app.updateSettings({ enFont: e.currentTarget.value })}
			>
				{#each EN_FONTS as f (f.id)}<option value={f.id}>{f.label}</option>{/each}
			</select>
		</div>
		<div class="row wrap">
			<label class="label" for="ar-font">
				<span class="name">Arabic</span>
				<span class="desc">Arabic text in notes</span>
			</label>
			<select
				id="ar-font"
				value={s.arFont}
				onchange={(e) => app.updateSettings({ arFont: e.currentTarget.value })}
			>
				{#each AR_FONTS as f (f.id)}<option value={f.id}>{f.label}</option>{/each}
			</select>
		</div>
		<div class="preview" dir="rtl">
			<span style="font-family:var(--font-editor)">نموذج للخط العربي / the quick brown fox</span>
		</div>
	</section>
</div>
