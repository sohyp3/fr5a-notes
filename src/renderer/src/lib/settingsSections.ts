/**
 * Settings: a few pages, each made of sections. Its own module so the extension registry can read
 * it without loading the store.
 */
export const SETTINGS_PAGES = [
	'general',
	'chat',
	'memory',
	'notes',
	'sync',
	'extensions',
	'account'
] as const;
export type SettingsPage = (typeof SETTINGS_PAGES)[number];

/** Sections that aren't a page of their own name. Extensions' sections are `ext:<id>`. */
export const BUILTIN_SECTION_IDS = [
	'appearance',
	'updates',
	'ai',
	'webSearch',
	'aiMore',
	'editor',
	'fonts',
	'toolbar',
	'linkedNotes',
	'files',
	'shortcuts',
	'encryption',
	'repos'
] as const;
export type SettingsSection =
	SettingsPage | (typeof BUILTIN_SECTION_IDS)[number] | `ext:${string}` | 'advanced';

/** Pages an extension may still name from before 0.11, and where its section shows now. */
export type OldSettingsPage = 'ai' | 'advanced';
const MOVED: Record<OldSettingsPage, SettingsPage> = { ai: 'chat', advanced: 'extensions' };

export const pageOf = (page: SettingsPage | OldSettingsPage | undefined): SettingsPage =>
	page === undefined
		? 'extensions'
		: page in MOVED
			? MOVED[page as OldSettingsPage]
			: (page as SettingsPage);

/** What to open for an id: most of the old Advanced page is on Notes now. */
export const currentSection = (id: SettingsSection): SettingsSection =>
	id === 'advanced' ? 'notes' : id;
