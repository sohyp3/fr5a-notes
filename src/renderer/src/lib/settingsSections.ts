/**
 * Built-in Settings sections, in order; extension sections come after them as `ext:<id>`.
 * Its own module so the extension registry can read it without loading the store.
 */
export const BUILTIN_SETTINGS_IDS = [
	'general',
	'appearance',
	'editor',
	'linkedNotes',
	'toolbar',
	'extensions',
	'advanced',
	'shortcuts'
] as const;
/** The headings the sections are listed under, in order; `Extensions` takes what names none. */
export const SETTINGS_GROUPS = ['You', 'Assistant', 'Notes', 'App', 'Extensions'] as const;
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number];
export type BuiltinSettingsSection = (typeof BUILTIN_SETTINGS_IDS)[number];
export type SettingsSection = BuiltinSettingsSection | `ext:${string}`;
