<script lang="ts">
	import { onMount } from 'svelte';
	import type { ExtAiAccess, ExtPackageFile, InstalledExt } from '../../../../shared/extApi';
	import { compareVersions, parseExtPackage } from '../../../../shared/extPackage';
	import {
		aiOffers,
		getAiAccess,
		installNow,
		loadErrors,
		onInstalledChanged,
		reload,
		setAiAccess,
		setEnabled,
		turnedOff,
		uninstall
	} from '../extensions/installed.svelte';
	import {
		downloadOfficial,
		loadOfficial,
		OFFICIAL_KEY,
		OFFICIAL_URL,
		officialState,
		type OfficialExt
	} from '../extensions/official';
	import { platform } from '../platform';
	import { getAppState } from '../stores/app.svelte';
	import ActionMenu, { type MenuItem } from './ActionMenu.svelte';
	import Icon from './Icon.svelte';
	import Toggle from './Toggle.svelte';

	const TRUST_BODY =
		'Extensions run inside fr5a and can read and change all your notes, including encrypted ones while unlocked. Only install files you trust.';

	const app = getAppState();
	let installed = $state.raw<InstalledExt[] | null>(null);
	let busy = $state(false);
	let picking = false;
	let fileInput = $state<HTMLInputElement | null>(null);
	let menu = $state<{ ext: InstalledExt; at: { x: number; y: number } } | null>(null);
	let menuTrigger = $state<HTMLElement | null>(null);

	async function refreshList(): Promise<InstalledExt[]> {
		const list = (await platform.listExtensions?.()) ?? [];
		installed = list;
		return list;
	}

	let official = $state.raw<OfficialExt[] | null>(null);
	let officialError = $state('');
	/** What can be installed or updated here; the rest is in the list above. */
	const offers = $derived(
		(official ?? [])
			.map((ext) => ({ ext, state: officialState(ext, installed ?? []) }))
			.filter((o) => o.state !== 'installed')
	);
	/** The official extension being fetched and installed. */
	let getting = $state<string | null>(null);

	async function refreshOfficial(): Promise<void> {
		officialError = '';
		try {
			official = await loadOfficial(platform.httpFetch);
		} catch (err) {
			officialError = err instanceof Error ? err.message : String(err);
		}
	}

	onMount(() => {
		void refreshList();
		if (OFFICIAL_URL) void refreshOfficial();
		// One may update by itself meanwhile.
		return onInstalledChanged(() => void refreshList());
	});

	/** Put a checked package on this device and say how it went. */
	async function install(pkg: ExtPackageFile): Promise<void> {
		const { id, name } = pkg.manifest;
		await installNow(pkg);
		await refreshList();
		if (loadErrors[id])
			app.notify('error', `Installed ${name}, but it failed to load: ${loadErrors[id]}`);
		else app.notify('ok', `Installed ${name}`);
	}

	/** One press: these are fr5a's own, so there's no "do you trust this file" to ask. */
	async function getOfficial(ext: OfficialExt): Promise<void> {
		if (busy) return;
		busy = true;
		getting = ext.id;
		try {
			await install(await downloadOfficial(platform.httpFetch, ext));
		} catch (err) {
			app.notify('error', err instanceof Error ? err.message : String(err));
		} finally {
			busy = false;
			getting = null;
		}
	}

	async function onFilePicked(): Promise<void> {
		const file = fileInput?.files?.[0];
		if (fileInput) fileInput.value = '';
		if (!file || busy || picking) return;
		picking = true;
		try {
			let text: string;
			try {
				text = await file.text();
			} catch (err) {
				app.notify('error', err instanceof Error ? err.message : 'Could not read the file.');
				return;
			}
			const parsed = parseExtPackage(text);
			if (!parsed.ok) {
				app.notify('error', parsed.error);
				return;
			}

			const { pkg } = parsed;
			const { id, name, version } = pkg.manifest;
			const current = installed ?? (await refreshList());
			const existing = current.find((e) => e.manifest.id === id);

			let title: string;
			let confirm: string;
			let danger = false;
			if (!existing) {
				title = `Install ${name} ${version}?`;
				confirm = 'Install';
			} else if (compareVersions(version, existing.manifest.version) < 0) {
				title = `Replace ${name} ${existing.manifest.version} with older ${version}?`;
				confirm = 'Replace';
				danger = true;
			} else {
				title = `Update ${name} ${existing.manifest.version} → ${version}?`;
				confirm = 'Update';
			}

			const ok = await app.confirm({
				title,
				body: TRUST_BODY,
				confirm,
				danger
			});
			if (!ok) return;

			busy = true;
			try {
				await install(pkg);
			} catch (err) {
				app.notify('error', err instanceof Error ? err.message : String(err));
			} finally {
				busy = false;
			}
		} finally {
			picking = false;
		}
	}

	async function toggle(ext: InstalledExt): Promise<void> {
		const { id, name } = ext.manifest;
		busy = true;
		try {
			await setEnabled(id, !!turnedOff[id]);
			if (loadErrors[id]) app.notify('error', loadErrors[id]);
		} catch (err) {
			app.notify('error', `${name}: ${err instanceof Error ? err.message : String(err)}`);
		} finally {
			busy = false;
		}
	}

	async function handleReload(ext: InstalledExt): Promise<void> {
		busy = true;
		try {
			await reload(ext.manifest.id);
			await refreshList();
			if (loadErrors[ext.manifest.id]) {
				app.notify('error', loadErrors[ext.manifest.id]);
			} else {
				app.notify('ok', `Reloaded ${ext.manifest.name}`);
			}
		} catch (err) {
			app.notify('error', err instanceof Error ? err.message : String(err));
		} finally {
			busy = false;
		}
	}

	async function handleRemove(ext: InstalledExt): Promise<void> {
		const ok = await app.confirm({
			title: `Remove ${ext.manifest.name}?`,
			body: 'Its data in your notes stays.',
			confirm: 'Remove',
			danger: true
		});
		if (!ok) return;
		busy = true;
		try {
			await uninstall(ext.manifest.id);
			await refreshList();
			app.notify('ok', `Removed ${ext.manifest.name}`);
		} catch (err) {
			app.notify('error', err instanceof Error ? err.message : String(err));
		} finally {
			busy = false;
		}
	}

	function openMenu(e: MouseEvent, ext: InstalledExt): void {
		const el = e.currentTarget as HTMLElement;
		if (menu?.ext.manifest.id === ext.manifest.id) {
			menu = null;
			return;
		}
		const r = el.getBoundingClientRect();
		menuTrigger = el;
		menu = { ext, at: { x: r.right - 190, y: r.bottom + 4 } };
	}

	function primaryViewOf(id: string): string | null {
		const prefix = `ext.${id}.`;
		return app.primaryViews.find((v) => v.id.startsWith(prefix))?.id ?? null;
	}

	function sidePanelOf(id: string): string | null {
		const prefix = `ext.${id}.`;
		return app.sidePanels.find((p) => p.id.startsWith(prefix))?.id ?? null;
	}

	function openExtView(viewId: string): void {
		app.setPrimaryView(viewId);
		app.setView('editor');
	}

	function toggleExtSide(panelId: string): void {
		app.toggleSidePanel(panelId);
		if (app.activeSidePanel?.id === panelId) app.setView('editor');
	}

	function menuItems(ext: InstalledExt): MenuItem[] {
		const on = !turnedOff[ext.manifest.id];
		const own = app.settingsPages
			.flatMap((p) => p.sections)
			.filter((s) => s.id.startsWith(`ext:ext.${ext.manifest.id}.`));
		return [
			...own.map((s): MenuItem => ({
				label: own.length > 1 ? s.label : 'Settings',
				icon: 'settings',
				action: () => app.showSettingsSection(s.id)
			})),
			...(on
				? [
						{
							label: 'Reload',
							icon: 'retry',
							disabled: busy,
							action: () => void handleReload(ext)
						} as const
					]
				: []),
			{
				label: 'Remove',
				icon: 'trash',
				danger: true,
				divider: on,
				disabled: busy,
				action: () => void handleRemove(ext)
			}
		];
	}
</script>

<section class={['group', { phone: app.layout === 'phone' }]}>
	{#if installed && installed.length > 0}
		<div class="list">
			{#each installed as ext (ext.manifest.id)}
				{@const err = loadErrors[ext.manifest.id]}
				{@const viewId = primaryViewOf(ext.manifest.id)}
				{@const panelId = sidePanelOf(ext.manifest.id)}
				{@const on = !turnedOff[ext.manifest.id]}
				<div class={['row', { off: !on }]}>
					<div class="label">
						<span class="head">
							<span class="name">{ext.manifest.name}</span>
							<span class="ver">{ext.manifest.version}</span>
							{#if panelId}
								<span class="tag">Side tab</span>
							{/if}
						</span>
						{#if ext.manifest.description}
							<span class="desc">{ext.manifest.description}</span>
						{/if}
						{#if err}
							<span class="err" role="alert">{err}</span>
						{/if}
						{#if aiOffers[ext.manifest.id]?.tools || aiOffers[ext.manifest.id]?.docs}
							{@const id = ext.manifest.id}
							<label class="ai">
								<span>AI can</span>
								<select
									value={getAiAccess(id)}
									aria-label={`What AI can do with ${ext.manifest.name}`}
									onchange={(e) => void setAiAccess(id, e.currentTarget.value as ExtAiAccess)}
								>
									<option value="all">Read and change its data</option>
									<option value="read">Only read its data</option>
									<option value="none">Nothing</option>
								</select>
							</label>
							<span class="desc">
								{getAiAccess(id) === 'none'
									? 'Its AI tools are off in every chat.'
									: getAiAccess(id) === 'read'
										? 'The AI can look, but its tools that change data are off.'
										: `${aiOffers[id].tools} AI ${aiOffers[id].tools === 1 ? 'tool' : 'tools'}; changes ask you first.`}
								Hidden-from-AI folders stay hidden either way.
							</span>
						{/if}
					</div>
					<div class="row-actions">
						{#if !err && panelId}
							<button
								type="button"
								class={['btn quiet', { on: app.activeSidePanel?.id === panelId }]}
								disabled={busy}
								title="Toggle side tab"
								aria-label={`Open ${ext.manifest.name} in side tab`}
								onclick={() => toggleExtSide(panelId)}
							>
								<Icon name="panelRight" size={14} />
								<span>Side</span>
							</button>
						{/if}
						{#if !err && viewId}
							<button
								type="button"
								class="btn quiet"
								disabled={busy}
								aria-label={`Open ${ext.manifest.name}`}
								onclick={() => openExtView(viewId)}
							>
								Open
							</button>
						{/if}
						<button
							type="button"
							class={['toggle', { on }]}
							role="switch"
							aria-checked={on}
							aria-label={ext.manifest.name}
							title={on ? 'Turn off' : 'Turn on'}
							disabled={busy}
							onclick={() => void toggle(ext)}
						>
							<span class="knob"></span>
						</button>
						<button
							type="button"
							class="more"
							disabled={busy}
							aria-label={`Actions for ${ext.manifest.name}`}
							aria-haspopup="menu"
							aria-expanded={menu?.ext.manifest.id === ext.manifest.id}
							onclick={(e) => openMenu(e, ext)}
						>
							<Icon name="more" size={16} />
						</button>
					</div>
				</div>
			{/each}
		</div>
	{:else if installed !== null}
		<p class="empty">No extensions installed.</p>
	{/if}

	{#if OFFICIAL_URL}
		<h3 id="official-exts">Official extensions</h3>
		{#if OFFICIAL_KEY}
			<div class="row">
				<div class="label">
					<span class="name">Update automatically</span>
					<span class="desc"
						>Not while one is open. One that asks for new permissions waits for you here.</span
					>
				</div>
				<Toggle
					on={app.settings.updateExtensions}
					label="Update extensions automatically"
					onflip={() => app.updateSettings({ updateExtensions: !app.settings.updateExtensions })}
				/>
			</div>
		{/if}
		{#if officialError}
			<p class="empty" role="status">{officialError}</p>
			<div class="actions retry">
				<button type="button" class="btn" onclick={() => void refreshOfficial()}>Try again</button>
			</div>
		{:else if !official || !installed}
			<p class="empty" role="status">Loading…</p>
		{:else if !offers.length}
			<p class="empty">You have them all, up to date.</p>
		{:else}
			<p class="empty about">Made by fr5a. They can read and change your notes.</p>
			<ul class="list" aria-labelledby="official-exts">
				{#each offers as { ext, state } (ext.id)}
					<li class="row">
						<div class="label">
							<span class="head">
								<span class="name">{ext.name}</span>
								<span class="ver">{ext.version}</span>
							</span>
							{#if ext.description}<span class="desc">{ext.description}</span>{/if}
						</div>
						<div class="row-actions">
							{#if state === 'needsApp'}
								<span class="have">Needs a newer fr5a</span>
							{:else}
								{@const verb = state === 'update' ? 'Update' : 'Install'}
								<button
									type="button"
									class="btn"
									disabled={busy}
									aria-busy={getting === ext.id}
									aria-label={`${verb} ${ext.name}`}
									onclick={() => void getOfficial(ext)}
								>
									{getting === ext.id ? 'Installing…' : verb}
								</button>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
		{/if}
	{/if}

	<div class="actions">
		<button type="button" class="btn" disabled={busy} onclick={() => fileInput?.click()}>
			Install from file…
		</button>
	</div>

	<input
		bind:this={fileInput}
		class="file-input"
		type="file"
		accept=".fr5ax,application/json"
		tabindex="-1"
		aria-hidden="true"
		onchange={onFilePicked}
	/>
</section>

{#if menu}
	<ActionMenu
		items={menuItems(menu.ext)}
		at={menu.at}
		sheet={app.layout === 'phone'}
		title={menu.ext.manifest.name}
		label={`Actions for ${menu.ext.manifest.name}`}
		trigger={menuTrigger}
		onclose={() => (menu = null)}
	/>
{/if}

<style>
	.group {
		margin-bottom: 26px;
	}
	.list {
		margin: 0 0 14px;
		padding: 0;
		list-style: none;
	}
	h3 {
		margin: 22px 0 2px;
		font-size: 13px;
		font-weight: 600;
		color: var(--text-muted);
	}
	.about {
		margin-bottom: 2px;
	}
	.retry {
		margin-bottom: 14px;
	}
	.have {
		font-size: 12.5px;
		color: var(--text-muted);
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 12px 0;
		box-shadow: inset 0 -1px 0 var(--bg-hover);
	}
	/* Narrow screens: the buttons go under the name instead of squeezing it. */
	.phone .row {
		flex-wrap: wrap;
		gap: 10px;
	}
	.phone .row-actions {
		flex: 1;
	}
	.phone .label {
		flex: 1 1 100%;
	}
	.phone .more {
		margin-inline-start: auto;
	}
	.off .label {
		opacity: 0.6;
	}
	.row:last-child {
		box-shadow: none;
	}
	:global(html[data-touch]) .row {
		min-height: var(--tap);
	}
	.label {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.head {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 6px;
	}
	.name {
		font-size: 14px;
		font-weight: 500;
		color: var(--text-strong);
	}
	.phone .name {
		font-size: 15px;
	}
	.ver {
		font-size: 12px;
		color: var(--text-faint);
		font-variant-numeric: tabular-nums;
	}
	.tag {
		font-size: 10.5px;
		font-weight: 600;
		padding: 1px 6px;
		border-radius: 999px;
		background: var(--accent-soft);
		color: var(--accent-ink);
	}
	.row-actions {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.btn.quiet {
		gap: 5px;
		padding: 0 10px;
		font-size: 12.5px;
	}
	.btn.quiet.on {
		background: var(--accent-soft);
		color: var(--accent-ink);
	}
	.desc {
		font-size: 12px;
		line-height: 1.45;
		color: var(--text-muted);
		overflow-wrap: anywhere;
	}
	.ai {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		margin-top: 6px;
		font-size: 12.5px;
		font-weight: 600;
		color: var(--text-muted);
	}
	.ai select {
		min-height: var(--btn-h-dense);
		font: inherit;
		font-weight: 400;
		font-size: 13px;
		color: var(--text);
		background: var(--bg-hover);
		border: none;
		border-radius: var(--btn-radius);
		padding: 0 10px;
		max-width: 100%;
		cursor: pointer;
	}
	.ai select:focus-visible {
		outline: 2px solid var(--focus-ring);
	}
	:global(html[data-touch]) .ai select {
		min-height: var(--tap);
	}
	.err {
		font-size: 12px;
		line-height: 1.45;
		color: var(--danger);
		overflow-wrap: anywhere;
	}
	.empty {
		margin: 0 0 14px;
		font-size: 13px;
		line-height: 1.5;
		color: var(--text-muted);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.btn {
		flex: 0 0 auto;
		display: inline-flex;
		align-items: center;
		justify-content: center;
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
	.btn:active:not(:disabled) {
		transform: scale(var(--press));
	}
	.btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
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
	:global(html[data-touch]) .toggle::after {
		content: '';
		position: absolute;
		inset: -7px 0;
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
		background: var(--knob-bg);
		box-shadow: var(--shadow-knob);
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
	.more {
		flex: 0 0 auto;
		display: grid;
		place-items: center;
		width: var(--btn-h-dense);
		height: var(--btn-h-dense);
		border-radius: var(--btn-radius);
		color: var(--text-muted);
		transition:
			background var(--dur-fast) ease,
			color var(--dur-fast) ease,
			transform var(--dur-fast) ease;
	}
	:global(html[data-touch]) .more {
		width: var(--tap);
		height: var(--tap);
	}
	.more:active:not(:disabled) {
		transform: scale(var(--press-icon));
	}
	.more:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	@media (hover: hover) {
		.btn:hover:not(:disabled) {
			background: var(--bg-active);
		}
		.more:hover:not(:disabled) {
			background: var(--bg-hover);
			color: var(--text);
		}
	}
	.btn:focus-visible,
	.toggle:focus-visible,
	.more:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 1px;
	}
	.file-input {
		display: none;
	}
</style>
