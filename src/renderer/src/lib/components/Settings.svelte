<script lang="ts">
	import { untrack } from 'svelte';
	import { fade, fly } from 'svelte/transition';
	import { getAppState, type AdvancedSettingsSection, type OpenIn } from '../stores/app.svelte';
	import { isMobile, platform } from '../platform';
	import GitSetup from './GitSetup.svelte';
	import SyncRepos from './SyncRepos.svelte';
	import Icon from './Icon.svelte';
	import SettingsNav from './SettingsNav.svelte';
	import { UI_FONTS, EN_FONTS, AR_FONTS } from '../fonts';
	import { ACCENTS } from '../accents';
	import { SHORTCUTS, VIM_SHORTCUTS as vimShortcuts, shortcutOn } from '../shortcuts';
	import { ms } from '../motion';
	import Mounted from '../extensions/Mounted.svelte';
	import { updates } from '../updates.svelte';
	import { runStorageMigration, scanStorage, type StorageScan } from '../storage';
	import {
		BAR_ICONS,
		BAR_LABELS,
		FORMAT_ITEMS,
		INSERT_ITEMS,
		NOTE_ITEMS,
		isInsertItem,
		type BarItem
	} from '../noteBar';

	/** Its own list of sections; false when the app's sidebar lists them. */
	let { nav = true }: { nav?: boolean } = $props();

	const app = getAppState();
	/** This build has an updates folder, so say where new versions come from. */
	const UPDATES: boolean = !!import.meta.env.VITE_FR5A_UPDATE_URL;
	const s = $derived(app.settings);
	const phone = $derived(app.layout === 'phone');

	const ADVANCED_SECTIONS: { id: AdvancedSettingsSection; label: string }[] = [
		{ id: 'ai', label: 'AI & BYOK' },
		{ id: 'sync', label: 'Git sync' },
		{ id: 'encryption', label: 'Encryption' }
	];

	const shortcuts = $derived(SHORTCUTS.filter((sc) => shortcutOn(sc, s)));
	const visibleHiddenFolders = $derived(s.hiddenFolders.filter((f) => !app.ownedParent(f)));

	const section = $derived(
		app.settingsEntries.find((x) => x.id === app.settingsSection) ??
			app.settingsEntries.find((x) => x.id === 'general')!
	);
	// Phones: a list of sections first, then one section at a time.
	const showIndex = $derived(phone && !app.settingsDrill);

	const OPEN_IN: { id: OpenIn; label: string }[] = [
		{ id: 'auto', label: 'Auto' },
		{ id: 'view', label: 'View' },
		{ id: 'edit', label: 'Edit' }
	];

	/** Tab limits offered (0 = no limit). */
	const MAX_TABS = [2, 3, 4, 5, 6, 8, 10, 15, 0];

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
	// Storage: the opt-in move of old images / saved chats into `.fr5a/` (only scanned while General shows).
	let storageTick = $state(0);
	let migrating = $state(false);
	const storageScan = $derived.by(() => {
		void storageTick;
		if (section.id !== 'general' || showIndex) return null;
		return untrack(() => scanStorage(app).catch(() => null));
	});
	const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
	function storageLabel(scan: StorageScan): string {
		// Images wait while encrypted notes can't be read (their links couldn't follow).
		const parts = [
			scan.assets.length && !scan.locked ? plural(scan.assets.length, 'image') : '',
			scan.chats.length ? plural(scan.chats.length, 'saved chat') : ''
		].filter(Boolean);
		return parts.length ? `Move ${parts.join(' and ')} into .fr5a` : 'Images wait for an unlock';
	}
	async function migrate(scan: StorageScan): Promise<void> {
		migrating = true;
		try {
			const res = await runStorageMigration(app, scan);
			const left = res.skipped.length
				? ` · ${plural(res.skipped.length, 'note')} left as they were (couldn’t be read)`
				: '';
			app.notify(
				'ok',
				`Moved ${plural(res.moved, 'file')}, updated ${plural(res.rewritten, 'note')}${left}`
			);
		} catch (err) {
			app.notify('error', `Couldn’t move the files: ${err instanceof Error ? err.message : err}`);
		} finally {
			migrating = false;
			storageTick++;
		}
	}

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

{#snippet toggle(on: boolean, label: string, flip: () => void)}
	<button
		class={['toggle', { on }]}
		role="switch"
		aria-checked={on}
		aria-label={label}
		onclick={flip}
	>
		<span class="knob"></span>
	</button>
{/snippet}

<div class={['settings', { phone }]}>
	<header class="head">
		{#if phone && app.settingsDrill}
			<button
				class="icon-btn"
				aria-label="All settings"
				onclick={() => (app.settingsDrill = false)}
			>
				<Icon name="back" size={18} />
			</button>
		{/if}
		<h1>{(phone && app.settingsDrill) || !nav ? section.label : 'Settings'}</h1>
		<button
			class="icon-btn close"
			aria-label="Close settings"
			onclick={() => app.setView('editor')}
		>
			<Icon name="close" size={18} />
		</button>
	</header>

	<div class="frame">
		{#if (nav && !phone) || showIndex}
			<!-- Phones: Back to the index slides it in from the left (a section
			     arrives from the right). Not on first open: the overlay moves then. -->
			<div
				class={['sections', { index: showIndex }]}
				in:fly={{ x: phone ? -24 : 0, opacity: 0, duration: phone ? ms.pane : 0 }}
			>
				<SettingsNav index={showIndex} />
			</div>
		{/if}

		{#if !showIndex}
			{#key app.settingsSection}
				<div
					class="pane-body"
					in:fly={{ x: phone ? 24 : 0, y: phone ? 0 : 6, duration: phone ? ms.pane : ms.pop }}
					out:fade={{ duration: 0 }}
				>
					{#if !phone && nav}<h2 class="section-title">{section.label}</h2>{/if}

					{#if section.id === 'general'}
						<section class="group">
							<h3>Library</h3>
							<div class="row">
								<div class="label">
									<span class="name">Notes folder</span>
									<span class="desc path" title={app.workspace ?? ''}
										>{app.workspace ?? 'Not set'}</span
									>
								</div>
								{#if !isMobile}
									<button class="btn" onclick={() => app.pickWorkspace()}>Change…</button>
								{/if}
							</div>
						</section>
						<section class="group">
							<h3>Notes</h3>
							<div class="row wrap">
								<div class="label">
									<span class="name">Open notes in</span>
									<span class="desc"
										>Auto: view mode on touch devices (no keyboard pops up), edit mode with a mouse.
										New notes always open for editing.</span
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
															(found
																? found.notes || `You have ${__APP_VERSION__}.`
																: 'Up to date.'))}</span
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
									{@render toggle(s.checkUpdates, 'Look for updates by itself', () =>
										app.updateSettings({ checkUpdates: !s.checkUpdates })
									)}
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
						{#if visibleHiddenFolders.length}
							<section class="group">
								<h3>Hidden folders</h3>
								<p class="prose">
									Kept out of the sidebar, All Notes, tags and search. They stay on disk and keep
									syncing.
								</p>
								{#each visibleHiddenFolders as f (f)}
									<div class="row">
										<div class="label">
											<span class="name">{f.split('/').pop()}</span>
											{#if f.includes('/')}<span class="desc path">{f}</span>{/if}
										</div>
										<div class="row-actions">
											<button class="btn" onclick={() => app.openHiddenFolder(f)}>Open</button>
											<button class="btn" onclick={() => app.setFolderListed(f, true)}>Show</button>
										</div>
									</div>
								{/each}
							</section>
						{/if}
						{#await storageScan then scan}
							{#if scan && (scan.assets.length || scan.chats.length)}
								<section class="group" aria-label="Storage">
									<h3>Storage</h3>
									<p class="prose">
										Images and saved AI chats now live in the hidden <code>.fr5a</code> folder,
										which syncs with your notes. Older ones are still in <code>assets/</code> and
										<code>{scan.chatsDir}/</code>. Links in your notes are updated and their dates
										stay as they are.
									</p>
									<div class="row wrap">
										<div class="label">
											<span class="name">{storageLabel(scan)}</span>
											{#if scan.locked && scan.assets.length}<span class="desc"
													>{plural(scan.locked, 'encrypted note')} can’t be read now: unlock them to move
													the {plural(scan.assets.length, 'image')} too.</span
												>{/if}
										</div>
										<button
											class="btn"
											disabled={migrating || (!!scan.locked && !scan.chats.length)}
											onclick={() => migrate(scan)}>{migrating ? 'Moving…' : 'Move'}</button
										>
									</div>
								</section>
							{/if}
						{/await}
					{:else if section.id === 'appearance'}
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
									<span class="desc"
										>Slides, sheets and fades. Turn off on this device if they stutter</span
									>
								</div>
								{@render toggle(s.animations, 'Animations', () =>
									app.updateSettings({ animations: !s.animations })
								)}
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
								<span style="font-family:var(--font-editor)"
									>نموذج للخط العربي — the quick brown fox</span
								>
							</div>
						</section>
					{:else if section.id === 'editor'}
						<section class="group">
							<h3>Markdown</h3>
							<div class="row">
								<div class="label">
									<span class="name">Ghost Syntax</span>
									<span class="desc">Fade Markdown symbols until hover or caret</span>
								</div>
								{@render toggle(s.ghost, 'Ghost Syntax', () =>
									app.updateSettings({ ghost: !s.ghost })
								)}
							</div>
							<div class="row">
								<div class="label">
									<span class="name">Highlights</span>
									<span class="desc"
										>Tint text marked by a <code>&lt;!-- highlight --&gt;</code> comment line</span
									>
								</div>
								{@render toggle(s.highlights, 'Highlights', () =>
									app.updateSettings({ highlights: !s.highlights })
								)}
							</div>
						</section>
						<section class="group">
							<h3>Notes</h3>
							<div class="row">
								<div class="label">
									<span class="name">Tabs</span>
									<span class="desc"
										>Keep several notes open above the editor. Each note you open or create gets a
										tab of its own</span
									>
								</div>
								{@render toggle(s.tabs, 'Tabs', () => app.updateSettings({ tabs: !s.tabs }))}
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
									{@render toggle(s.vim, 'Vim motions', () => app.updateSettings({ vim: !s.vim }))}
								</div>
							</section>
						{/if}
					{:else if section.id === 'linkedNotes'}
						<section class="group">
							<h3>Note links &amp; graph</h3>
							<p class="prose">
								A link to a note is plain Markdown, <code>[text](folder/note.md)</code>. Insert →
								Link types it and suggests notes as you fill in the path. A tap follows a link in
								view mode, Mod+click while editing.
							</p>
							<div class="row">
								<div class="label">
									<span class="name">Note links &amp; graph</span>
									<span class="desc"
										>Note suggestions inside <code>[text](</code>, following links, and the
										automatic graph of links and tags</span
									>
								</div>
								{@render toggle(s.linkedNotes, 'Note links & graph', () =>
									app.updateSettings({ linkedNotes: !s.linkedNotes })
								)}
							</div>
						</section>
						<section class="group">
							<h3>Mind maps</h3>
							<div class="row">
								<div class="label">
									<span class="name">Mind maps</span>
									<span class="desc"
										>Canvases of ideas, notes and tags you arrange yourself, saved as JSON Canvas
										files in <code>.fr5a/maps</code>. Their text isn’t encrypted, even when
										encryption is on.</span
									>
								</div>
								{@render toggle(s.mindMaps, 'Mind maps', () =>
									app.updateSettings({ mindMaps: !s.mindMaps })
								)}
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
					{:else if section.id === 'toolbar'}
						<section class="group">
							<h3>Note bar</h3>
							<p class="prose">
								The buttons above a note. Keep the ones you use in the bar and the rest in its ⋯
								menu. Set for this device only, so a phone and a computer can differ. Buttons that
								don’t fit the bar wait in ⋯.
							</p>
							{#each noteBarItems as id (id)}{@render barRow(id)}{/each}
						</section>
						<section class="group">
							<h3>{app.touch ? 'Formatting toolbar' : 'While editing'}</h3>
							<p class="prose">
								{#if app.touch}
									The toolbar under the note while you edit. Buttons moved out of it wait in its ⋯
									menu; Image, Table and Highlight in Insert (+).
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
					{:else if section.id === 'extensions'}
						{#await import('./ExtensionsSettings.svelte') then m}
							<m.default />
						{/await}
					{:else if section.id === 'advanced'}
						<div class="advanced-tabs" role="tablist" aria-label="Advanced settings">
							{#each ADVANCED_SECTIONS as item (item.id)}
								<button
									class={['advanced-tab', { on: app.settingsAdvancedSection === item.id }]}
									role="tab"
									aria-selected={app.settingsAdvancedSection === item.id}
									aria-label={item.id === 'ai' ? 'AI assistant' : item.label}
									onclick={() => (app.settingsAdvancedSection = item.id)}>{item.label}</button
								>
							{/each}
						</div>

						{#if app.settingsAdvancedSection === 'ai'}
							<!-- AI off = no harness code loaded at all (AiSettings is a lazy chunk). -->
							<section class="group">
								<div class="row">
									<div class="label">
										<span class="name">Enable AI harness</span>
										<span class="desc"
											>Bring your own provider key for chat, skills and fact-checking (Mod+J)</span
										>
									</div>
									{@render toggle(s.ai, 'Enable AI harness', () =>
										app.updateSettings({ ai: !s.ai })
									)}
								</div>
							</section>
							{#if s.ai}
								{#await import('./harness/AiSettings.svelte') then m}
									<m.default />
								{/await}
							{/if}
						{:else if app.settingsAdvancedSection === 'sync'}
							{#if platform.syncSetup}<GitSetup />{/if}
							{#if platform.syncRepos}<SyncRepos />{/if}
							{#if !isMobile}
								<section class="group">
									<h3>How sync works</h3>
									<p class="prose">
										Sync runs the system <code>git</code> in your notes folder: your edits are committed,
										merged with the remote, then sent (never force-pushed). It uses your git credentials,
										unless you saved a token here.
									</p>
								</section>
							{/if}
							<section class="group">
								<h3>Changes</h3>
								<div class="row">
									<div class="label">
										<span class="name">Changed since the last sync</span>
										<span class="desc"
											>{app.changes === null
												? 'Not a git repository'
												: `${app.changes.length} ${app.changes.length === 1 ? 'note' : 'notes'}`}</span
										>
									</div>
									<button class="btn" onclick={() => app.showChanges()}>Review…</button>
								</div>
							</section>
						{:else}
							<!-- Off = no crypto code or key loaded (EncryptionSettings + OpenPGP are lazy chunks). -->
							<section class="group">
								<div class="row">
									<div class="label">
										<span class="name">Encrypt notes</span>
										<span class="desc"
											>Keep chosen notes encrypted with your PGP key: only devices that have the key
											can read them, and git syncs the encrypted text.</span
										>
									</div>
									{@render toggle(s.encryption, 'Encrypt notes', () =>
										app.updateSettings({ encryption: !s.encryption })
									)}
								</div>
							</section>
							{#if s.encryption}
								{#await import('./EncryptionSettings.svelte') then m}
									<m.default />
								{/await}
							{/if}
						{/if}
					{:else if section.id === 'shortcuts'}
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
					{:else if section.component || section.mount}
						<svelte:boundary>
							{#if section.component}
								<section.component />
							{:else if section.mount}
								<Mounted mount={section.mount} />
							{/if}
							{#snippet failed(error, reset)}
								<p class="prose" role="alert">
									This section could not open: {error instanceof Error
										? error.message
										: 'Unknown error'}
								</p>
								<button class="btn" onclick={reset}>Try again</button>
							{/snippet}
						</svelte:boundary>
					{/if}
				</div>
			{/key}
		{/if}
	</div>
</div>

<style>
	.settings {
		flex: 1;
		min-width: 0;
		height: 100%;
		display: flex;
		flex-direction: column;
		background: var(--bg-editor);
		border-radius: 12px;
		box-shadow: var(--shadow-pane);
		overflow: hidden;
	}
	.settings.phone {
		border-radius: 0;
		box-shadow: none;
	}
	.head {
		position: sticky;
		top: 0;
		z-index: 2;
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 16px 16px 8px 32px;
		background: var(--bg-editor);
	}
	.phone .head {
		padding: 6px 6px 6px 10px;
	}
	.head h1 {
		flex: 1;
		margin: 0;
		font-size: 20px;
		font-weight: 650;
		letter-spacing: -0.012em;
		color: var(--text-strong);
	}
	.phone .head h1 {
		font-size: 18px;
		padding-inline-start: 6px;
	}
	.icon-btn {
		display: grid;
		place-items: center;
		width: var(--btn-h);
		height: var(--btn-h);
		border-radius: var(--btn-radius);
		color: var(--text-muted);
		transition: background var(--dur-fast) ease;
	}
	:global(html[data-touch]) .icon-btn {
		width: 44px;
		height: 44px;
	}
	.icon-btn:hover,
	.icon-btn:active {
		background: var(--bg-hover);
		color: var(--text);
	}
	.frame {
		flex: 1;
		min-height: 0;
		display: flex;
	}

	/* --- sections, beside the one that shows -------------------------------- */
	.sections {
		flex: 0 0 216px;
		min-height: 0;
		box-shadow: inset -1px 0 0 var(--bg-hover);
	}
	.sections.index {
		flex: 1;
		min-width: 0;
		box-shadow: none;
	}

	/* --- section body ------------------------------------------------------ */
	.pane-body {
		flex: 1;
		min-width: 0;
		overflow-y: auto;
		padding: 18px 32px 48px;
	}
	.phone .pane-body {
		padding: 8px 16px calc(32px + env(safe-area-inset-bottom, 0px));
	}
	.pane-body > :global(*) {
		max-width: 640px;
	}
	.section-title {
		margin: 4px 0 18px;
		font-size: 17px;
		font-weight: 700;
		color: var(--text-strong);
	}
	.advanced-tabs {
		display: flex;
		gap: 3px;
		margin: 0 0 24px;
		padding: 3px;
		width: fit-content;
		max-width: 100%;
		border-radius: 10px;
		background: var(--bg-hover);
		overflow-x: auto;
	}
	.advanced-tab {
		flex: 0 0 auto;
		min-height: 30px;
		padding: 0 13px;
		border-radius: 7px;
		font-size: 13px;
		font-weight: 500;
		color: var(--text-muted);
		transition:
			background var(--dur-fast) ease,
			color var(--dur-fast) ease;
	}
	.advanced-tab:hover {
		color: var(--text);
	}
	.advanced-tab.on {
		background: var(--bg-editor);
		color: var(--text-strong);
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
	}
	.advanced-tab:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 1px;
	}
	:global(html[data-touch]) .advanced-tab {
		min-height: 40px;
		padding: 0 16px;
	}
	.group {
		margin-bottom: 26px;
	}
	.group h3,
	.pane-body :global(.group h2) {
		font-size: 13px;
		font-weight: 600;
		color: var(--text-muted);
		margin: 0 0 4px;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 12px 0;
		box-shadow: inset 0 -1px 0 var(--bg-hover);
	}
	.row:last-child {
		box-shadow: none;
	}
	/* Narrow screens: the control drops under its label instead of squeezing it. */
	.phone .row.wrap {
		flex-wrap: wrap;
		gap: 10px;
	}
	.phone .row.wrap > .label {
		flex: 1 1 100%;
	}
	.phone .row.wrap > select {
		flex: 1 1 100%;
	}
	.bar-name {
		display: inline-flex;
		align-items: center;
		gap: 8px;
	}
	.bar-name :global(svg) {
		flex: 0 0 auto;
		color: var(--text-muted);
	}
	.label {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.name {
		font-size: 14px;
		font-weight: 500;
		color: var(--text-strong);
	}
	.phone .name {
		font-size: 15px;
	}
	.desc {
		font-size: 12px;
		line-height: 1.45;
		color: var(--text-muted);
	}
	.desc.path {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		max-width: 360px;
	}
	.prose {
		margin: 4px 0 0;
		font-size: 13px;
		line-height: 1.6;
		color: var(--text-muted);
	}
	.row-actions {
		display: flex;
		gap: 8px;
		flex: 0 0 auto;
	}
	code {
		font-family: var(--font-mono);
		font-size: 0.92em;
		/* `<!--` must read as typed, not as an arrow ligature. */
		font-variant-ligatures: none;
	}
	.btn {
		flex: 0 0 auto;
		min-height: var(--btn-h-dense);
		padding: 0 14px;
		border-radius: var(--btn-radius);
		background: var(--bg-hover);
		color: var(--text);
		font-size: 13px;
		font-weight: 500;
		transition:
			background var(--dur-fast) ease,
			transform var(--dur-fast) ease;
	}
	:global(html[data-touch]) .btn {
		min-height: var(--tap);
	}
	.btn:hover {
		background: var(--bg-active);
	}
	.btn:active {
		transform: scale(var(--press));
	}
	select {
		flex: 0 0 auto;
		min-height: var(--btn-h-dense);
		font-family: inherit;
		font-size: 13px;
		color: var(--text);
		background: var(--bg-hover);
		border: none;
		border-radius: var(--btn-radius);
		padding: 0 10px;
		cursor: pointer;
	}
	:global(html[data-touch]) select {
		min-height: 44px;
		font-size: 15px;
	}
	select:focus {
		outline: 2px solid var(--focus-ring);
	}
	.segmented {
		flex: 0 0 auto;
		display: flex;
		gap: 2px;
		padding: 2px;
		border-radius: 9px;
		background: var(--bg-hover);
	}
	.seg {
		min-height: 28px;
		padding: 0 14px;
		border-radius: 7px;
		font-size: 13px;
		font-weight: 500;
		color: var(--text-muted);
		transition:
			background var(--dur-fast) ease,
			color var(--dur-fast) ease;
	}
	:global(html[data-touch]) .seg {
		min-height: 40px;
		padding: 0 18px;
	}
	@media (hover: hover) {
		.seg:hover:not(.on) {
			color: var(--text);
		}
		.toggle:hover {
			filter: brightness(0.97);
		}
	}
	.seg.on {
		background: var(--bg-editor);
		color: var(--text-strong);
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
	}
	.swatches {
		flex: 0 1 auto;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.swatch {
		width: 24px;
		height: 24px;
		border-radius: 50%;
		background: var(--sw);
		box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.12);
		transition: transform var(--dur-fast) var(--ease-out);
	}
	:global(html[data-touch]) .swatch {
		width: 34px;
		height: 34px;
	}
	/* Mouse only: a tap would leave it enlarged. */
	:global(html:not([data-hover='none'])) .swatch:hover {
		transform: scale(1.12);
	}
	.swatch:active {
		transform: scale(var(--press-icon));
	}
	.swatch.on {
		box-shadow:
			0 0 0 2px var(--bg-editor),
			0 0 0 4px var(--sw);
	}
	.preview {
		margin-top: 14px;
		padding: 14px 16px;
		border-radius: 10px;
		background: var(--bg-list);
		font-size: 20px;
		line-height: 1.8;
		color: var(--text);
	}
	.toggle {
		flex: 0 0 auto;
		width: 42px;
		height: 24px;
		border-radius: 999px;
		background: var(--bg-active);
		position: relative;
		transition: background var(--dur-pane) ease;
	}
	:global(html[data-touch]) .toggle {
		width: 50px;
		height: 30px;
	}
	.toggle.on {
		background: var(--accent);
	}
	.knob {
		position: absolute;
		top: 3px;
		left: 3px;
		width: 18px;
		height: 18px;
		border-radius: 50%;
		background: #fff;
		box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
		transition: transform var(--dur-pop) var(--ease-out);
	}
	:global(html[data-touch]) .knob {
		width: 24px;
		height: 24px;
	}
	.toggle.on .knob {
		transform: translateX(18px);
	}
	:global(html[data-touch]) .toggle.on .knob {
		transform: translateX(20px);
	}
	.toggle:active {
		filter: brightness(0.95);
	}
	.sc-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 9px 2px;
		box-shadow: inset 0 -1px 0 var(--bg-hover);
	}
	.sc-desc {
		font-size: 13px;
		color: var(--text);
		font-family: var(--font-mono);
	}
	.keys {
		display: flex;
		align-items: center;
		gap: 4px;
		flex: 0 0 auto;
	}
	.plus {
		color: var(--text-faint);
		font-size: 11px;
	}
	.note {
		font-size: 12px;
		color: var(--text-faint);
		margin-top: 14px;
	}
	kbd {
		font-family: var(--font-mono);
		font-size: 11px;
		color: var(--text);
		background: var(--bg-hover);
		box-shadow: inset 0 -1px 0 rgba(0, 0, 0, 0.12);
		padding: 2px 6px;
		border-radius: 5px;
		min-width: 18px;
		text-align: center;
	}
</style>
