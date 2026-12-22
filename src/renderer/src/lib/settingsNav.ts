import type { Component } from 'svelte';
import type { IconName } from './icons';
import type { ExtensionSettingsSection, MountFn } from './extensions/registry';
import { platform } from './platform';
import {
	currentSection,
	pageOf,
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
	/** A row on its page that opens it alone; the others show on the page itself. */
	row?: boolean;
	/** Shows below this section, wherever that one shows. */
	within?: SettingsSection;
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
	general: { label: 'General', icon: 'settings', desc: 'Start screen, colors, updates' },
	chat: { label: 'Chat & AI', icon: 'chats', desc: 'Models, voice, your own key' },
	memory: { label: 'Memory', icon: 'memory', desc: 'What the AI knows about you' },
	notes: { label: 'Notes', icon: 'note', desc: 'Editor, fonts, toolbar, shortcuts' },
	sync: {
		label: 'Sync & privacy',
		icon: 'sync',
		desc: 'Your devices, and who reads what'
	},
	extensions: { label: 'Extensions', icon: 'puzzle', desc: 'Add more to fr5a' },
	account: { label: 'Account', icon: 'user', desc: 'You, your usage and your devices' }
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
		more: Partial<SettingsEntry> = {}
	): SettingsEntry => ({ id, label, icon, desc: '', page, ...more });
	/** One that opens alone. */
	const row = (desc: string): Partial<SettingsEntry> => ({ row: true, desc });
	return [
		at('general', 'general', 'General', 'settings'),
		at('general', 'appearance', 'Look', 'sun'),
		at('general', 'updates', 'Updates', 'sync'),
		at(
			'chat',
			'ai',
			'Your own AI key',
			'key',
			row('Your own providers, web search, skills, limits')
		),
		...(on.ai
			? [
					at('chat', 'webSearch', 'Web search', 'search', { within: 'ai' }),
					at('chat', 'aiMore', 'AI privacy & skills', 'ai', { within: 'ai' })
				]
			: []),
		at('notes', 'editor', 'Editor', 'edit'),
		at('notes', 'fonts', 'Fonts', 'heading'),
		at(
			'notes',
			'toolbar',
			'Toolbar',
			'toolbar',
			row('Which buttons are in the bar, which in its menu')
		),
		at(
			'notes',
			'linkedNotes',
			'Links & maps',
			'graph',
			row('Links between notes, the graph, mind maps')
		),
		at(
			'notes',
			'files',
			'Folders & storage',
			'folder',
			row('Hidden folders, where files are kept')
		),
		at('notes', 'shortcuts', 'Shortcuts', 'keyboard', row('Every keyboard shortcut')),
		...(platform.syncSetup ? [at('sync', 'sync', 'Git sync', 'sync')] : []),
		at('sync', 'encryption', 'Encryption', 'lock', row('Notes only your own devices can read')),
		...(platform.syncRepos
			? [at('sync', 'repos', 'Other repositories', 'fork', row('Folders that sync somewhere else'))]
			: []),
		...(platform.installExtension ? [at('extensions', 'extensions', 'Extensions', 'puzzle')] : [])
	];
}

/**
 * The pages that have something in them, in order. An extension's sections come first (an account's
 * own sync before the do-it-yourself one), or after the one they name (`after`); on Extensions they
 * are rows below the list.
 */
export function settingsPages(
	added: readonly ExtensionSettingsSection[],
	on: SettingsFor
): SettingsPageEntry[] {
	const hidden = added.map((x) => x.instead);
	const own = builtin(on).filter((e) => !hidden.includes(e.id));
	return SETTINGS_PAGES.map((id) => {
		const sections = own.filter((e) => e.page === id);
		let first = id === 'extensions' ? sections.length : 0;
		for (const x of added) {
			if (pageOf(x.page) !== id) continue;
			const { after, ...rest } = x;
			const entry: SettingsEntry = { ...rest, id: `ext:${x.id}`, page: id };
			if (id === 'extensions') entry.row = true;
			const at = after ? sections.findIndex((s) => s.id === after) : -1;
			sections.splice(at < 0 ? first++ : at + 1, 0, entry);
		}
		// A page with one thing on it shows that, not a row that leads to it.
		const top = sections.filter((s) => !s.within);
		if (top.length === 1) sections[sections.indexOf(top[0])] = { ...top[0], row: false };
		return { id, ...PAGES[id], sections };
	}).filter((p) => p.sections.length);
}

/** Where `id` (a page's or a section's) is: its page, and the section that opens alone, if one does. */
export function settingsAt(
	pages: readonly SettingsPageEntry[],
	id: SettingsSection
): { page: SettingsPageEntry; section: SettingsEntry | null } {
	const now = currentSection(id);
	const page =
		pages.find((p) => p.id === now) ??
		pages.find((p) => p.sections.some((s) => s.id === now)) ??
		pages[0];
	if (page.id === now) return { page, section: null };
	const named = page.sections.find((s) => s.id === now);
	const top = named?.within ? page.sections.find((s) => s.id === named.within) : named;
	return { page, section: top?.row ? top : null };
}

/** What a page shows, in order: sections, and between them the rows that open the others. */
export type SettingsBlock =
	{ kind: 'section'; entry: SettingsEntry } | { kind: 'rows'; rows: SettingsEntry[] };

export function settingsBlocks(
	page: SettingsPageEntry,
	section: SettingsEntry | null
): SettingsBlock[] {
	const withParts = (top: SettingsEntry) => [
		top,
		...page.sections.filter((s) => s.within === top.id)
	];
	const show = (entry: SettingsEntry): SettingsBlock => ({ kind: 'section', entry });
	if (section) return withParts(section).map(show);
	const blocks: SettingsBlock[] = [];
	for (const entry of page.sections) {
		// Installed extensions' own settings open from their row's menu.
		if (entry.within || entry.id.startsWith('ext:ext.')) continue;
		const last = blocks[blocks.length - 1];
		if (!entry.row) blocks.push(...withParts(entry).map(show));
		else if (last?.kind === 'rows') last.rows.push(entry);
		else blocks.push({ kind: 'rows', rows: [entry] });
	}
	return blocks;
}
