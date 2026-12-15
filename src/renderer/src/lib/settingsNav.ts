import type { Component } from 'svelte';
import type { IconName } from './icons';
import type { ExtensionSettingsSection, MountFn } from './extensions/registry';
import { platform } from './platform';
import { SETTINGS_GROUPS, type SettingsGroup, type SettingsSection } from './settingsSections';

export interface SettingsEntry {
	id: SettingsSection;
	label: string;
	icon: IconName;
	desc: string;
	group: SettingsGroup;
	component?: Component;
	mount?: MountFn;
}

const builtin = (): SettingsEntry[] => [
	{
		id: 'general',
		label: 'General',
		icon: 'note',
		desc: 'Notes folder, opening notes',
		group: 'Notes'
	},
	{
		id: 'editor',
		label: 'Editor',
		icon: 'edit',
		desc: 'Ghost syntax, highlights, tabs, Vim',
		group: 'Notes'
	},
	{
		id: 'toolbar',
		label: 'Toolbar',
		icon: 'toolbar',
		desc: 'Buttons in the bar or in its menu',
		group: 'Notes'
	},
	{
		id: 'linkedNotes',
		label: 'Links & maps',
		icon: 'graph',
		desc: 'Note links & graph, mind maps',
		group: 'Notes'
	},
	{
		id: 'appearance',
		label: 'Appearance',
		icon: 'sun',
		desc: 'Theme, accent, fonts',
		group: 'App'
	},
	{
		id: 'shortcuts',
		label: 'Shortcuts',
		icon: 'keyboard',
		desc: 'Keyboard shortcuts',
		group: 'App'
	},
	...(platform.installExtension
		? [
				{
					id: 'extensions',
					label: 'Extensions',
					icon: 'puzzle',
					desc: 'Install from a file',
					group: 'App'
				} as const
			]
		: []),
	{
		id: 'advanced',
		label: 'Advanced',
		icon: 'settings',
		desc: 'AI & BYOK, Git sync, encryption',
		group: 'App'
	}
];

/** Every section, in the order of the groups; within one, an extension's come last. */
export function settingsEntries(added: readonly ExtensionSettingsSection[]): SettingsEntry[] {
	const all: SettingsEntry[] = [
		...builtin(),
		...added.map((x) => ({ ...x, id: `ext:${x.id}` as const, group: x.group ?? 'Extensions' }))
	];
	return SETTINGS_GROUPS.flatMap((g) => all.filter((e) => e.group === g));
}
