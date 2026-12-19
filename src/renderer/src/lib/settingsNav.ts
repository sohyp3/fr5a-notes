import type { Component } from 'svelte';
import type { IconName } from './icons';
import type { ExtensionSettingsSection, MountFn } from './extensions/registry';
import { platform } from './platform';
import {
	LIST_PAGES,
	SETTINGS_PAGES,
	type SettingsPage,
	type SettingsSection
} from './settingsSections';

/** One section. Where it has no `component` or `mount`, Settings.svelte knows the built-in one. */
export interface SettingsEntry {
	id: SettingsSection;
	label: string;
	icon: IconName;
	desc: string;
	page: SettingsPage;
	component?: Component;
	mount?: MountFn;
}

export interface SettingsPageEntry {
	id: SettingsPage;
	label: string;
	icon: IconName;
	desc: string;
	sections: SettingsEntry[];
}

const PAGES: Record<SettingsPage, Omit<SettingsPageEntry, 'id' | 'sections'>> = {
	general: { label: 'General', icon: 'sun', desc: 'Start screen, theme, fonts, notes folder' },
	sync: { label: 'Sync', icon: 'sync', desc: 'Keep your notes the same on every device' },
	ai: { label: 'AI', icon: 'ai', desc: 'Models, voice, your own key' },
	extensions: { label: 'Extensions', icon: 'puzzle', desc: 'Add more to fr5a' },
	account: { label: 'Account', icon: 'user', desc: 'Your account, devices and usage' },
	advanced: { label: 'Advanced', icon: 'settings', desc: 'Editor, encryption, shortcuts and more' }
};

/** What this device and the user's choices leave out. */
export interface SettingsFor {
	ai: boolean;
}

function builtin(on: SettingsFor): SettingsEntry[] {
	const at = (
		page: SettingsPage,
		id: SettingsSection,
		label: string,
		icon: IconName,
		desc = ''
	): SettingsEntry => ({ id, label, icon, desc, page });
	return [
		at('general', 'general', 'General', 'note'),
		at('general', 'appearance', 'Appearance', 'sun'),
		at('general', 'updates', 'Updates', 'sync'),
		...(platform.syncSetup ? [at('sync', 'sync', 'Git sync', 'sync')] : []),
		at('ai', 'ai', 'Your own AI key', 'ai'),
		...(platform.installExtension ? [at('extensions', 'extensions', 'Extensions', 'puzzle')] : []),
		at('advanced', 'editor', 'Editor', 'edit', 'Ghost syntax, highlights, tabs, Vim'),
		at('advanced', 'toolbar', 'Toolbar', 'toolbar', 'Buttons in the bar or in its menu'),
		at('advanced', 'linkedNotes', 'Links & maps', 'graph', 'Note links & graph, mind maps'),
		at('advanced', 'encryption', 'Encryption', 'lock', 'Notes only your devices can read'),
		...(on.ai
			? [
					at('advanced', 'webSearch', 'Web search', 'search', 'How your own AI looks things up'),
					at('advanced', 'aiMore', 'AI privacy & skills', 'ai', 'Hidden folders, skills, limits')
				]
			: []),
		...(platform.syncRepos
			? [at('advanced', 'repos', 'More repositories', 'sync', 'Folders that sync somewhere else')]
			: []),
		at('advanced', 'files', 'Folders & storage', 'folder', 'Hidden folders, where files are kept'),
		at('advanced', 'shortcuts', 'Shortcuts', 'keyboard', 'Every keyboard shortcut')
	];
}

/**
 * The pages that have something in them, in order. On a page that shows its sections one below
 * another, an extension's come first (an account's own before the do-it-yourself one).
 */
export function settingsPages(
	added: readonly ExtensionSettingsSection[],
	on: SettingsFor
): SettingsPageEntry[] {
	const hidden = added.map((x) => x.instead);
	const own = builtin(on).filter((e) => !hidden.includes(e.id));
	const ext = added.map((x): SettingsEntry => ({
		...x,
		id: `ext:${x.id}`,
		page: x.page ?? 'extensions'
	}));
	return SETTINGS_PAGES.map((id) => {
		const of = (all: SettingsEntry[]) => all.filter((e) => e.page === id);
		const sections = LIST_PAGES.includes(id) ? [...of(own), ...of(ext)] : [...of(ext), ...of(own)];
		return { id, ...PAGES[id], sections };
	}).filter((p) => p.sections.length);
}
