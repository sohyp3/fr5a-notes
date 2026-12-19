<script lang="ts">
	import { getAppState } from '../../stores/app.svelte';
	import Toggle from '../Toggle.svelte';
	import { ACCENTS } from '../../accents';
	import { AR_FONTS, EN_FONTS, UI_FONTS } from '../../fonts';

	const app = getAppState();
	const s = $derived(app.settings);
</script>

<div class="st">
	<section class="group">
		<h3>Look</h3>
		<div class="row wrap">
			<div class="label">
				<span class="name">Theme</span>
				<span class="desc">Light or dark interface</span>
			</div>
			<div class="segmented" role="radiogroup" aria-label="Theme">
				{#each ['light', 'dark'] as const as t (t)}
					<button
						class={['seg', { on: app.theme === t }]}
						role="radio"
						aria-checked={app.theme === t}
						onclick={() => app.setTheme(t)}>{t === 'light' ? 'Light' : 'Dark'}</button
					>
				{/each}
			</div>
		</div>
		<div class="row wrap">
			<div class="label">
				<span class="name">Accent color</span>
				<span class="desc">Tints the whole window</span>
			</div>
			<div class="swatches" role="radiogroup" aria-label="Accent color">
				{#each ACCENTS as a (a.id)}
					<button
						class={['swatch', { on: s.accent === a.id }]}
						role="radio"
						aria-checked={s.accent === a.id}
						aria-label={a.label}
						title={a.label}
						style:--sw={app.theme === 'dark' ? a.dark : a.light}
						onclick={() => app.updateSettings({ accent: a.id })}
					></button>
				{/each}
			</div>
		</div>
	</section>
	<section class="group">
		<h3>Motion</h3>
		<div class="row">
			<div class="label">
				<span class="name">Animations</span>
				<span class="desc">Slides, sheets and fades. Turn off on this device if they stutter</span>
			</div>
			<Toggle
				on={s.animations}
				label="Animations"
				onflip={() => app.updateSettings({ animations: !s.animations })}
			/>
		</div>
	</section>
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
			<span style="font-family:var(--font-editor)">نموذج للخط العربي — the quick brown fox</span>
		</div>
	</section>
</div>
