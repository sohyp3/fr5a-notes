/**
 * Settings: a few pages, each made of sections. Its own module so the extension registry can read
 * it without loading the store.
 */
export const SETTINGS_PAGES = [
	'general',
	'sync',
	'ai',
	'extensions',
	'account',
	'advanced'
] as const;
export type SettingsPage = (typeof SETTINGS_PAGES)[number];
/** These list their sections and open one at a time; the others show theirs one below another. */
export const LIST_PAGES: readonly SettingsPage[] = ['extensions', 'advanced'];

/** Sections that aren't a page of their own name. Extensions' sections are `ext:<id>`. */
export const BUILTIN_SECTION_IDS = [
	'appearance',
	'updates',
	'editor',
	'toolbar',
	'linkedNotes',
	'encryption',
	'webSearch',
	'aiMore',
	'repos',
	'files',
	'shortcuts'
] as const;
export type SettingsSection = SettingsPage | (typeof BUILTIN_SECTION_IDS)[number] | `ext:${string}`;
