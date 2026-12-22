import { describe, expect, it, vi } from 'vitest';

vi.mock('./platform', () => ({ platform: { syncSetup: () => {}, syncRepos: () => {} } }));
import { settingsAt, settingsBlocks, settingsPages } from './settingsNav';
import type { SettingsSection } from './settingsSections';

const added = [
	{ id: 'money', label: 'Money', icon: 'coins' },
	{ id: 'cloud', label: 'Cloud', icon: 'sync', page: 'sync' },
	{ id: 'bar', label: 'Bar', icon: 'sidebar', page: 'general', after: 'appearance', row: true },
	{ id: 'voice', label: 'Voice', icon: 'mic', page: 'chat' },
	{ id: 'me', label: 'Me', icon: 'user', page: 'account' }
] as never;
const pages = (ai = true, more = added) => settingsPages(more, { ai });
const ids = (ai: boolean, more = added) =>
	pages(ai, more).map((p) => [p.id, p.sections.map((s) => s.id)]);
/** What a page (or what `id` opens) shows: section ids, and rows in brackets. */
const shown = (id: SettingsSection, all = pages()) => {
	const { page, section } = settingsAt(all, id);
	return settingsBlocks(page, section).map((b) =>
		b.kind === 'rows' ? b.rows.map((r) => r.id) : b.entry.id
	);
};

describe('settingsPages', () => {
	it('puts every section on one page: an added one first, or after the one it names', () => {
		expect(ids(true)).toEqual([
			['general', ['general', 'appearance', 'ext:bar', 'updates']],
			['chat', ['ext:voice', 'ai', 'webSearch', 'aiMore']],
			['notes', ['editor', 'fonts', 'toolbar', 'linkedNotes', 'files', 'shortcuts']],
			['sync', ['ext:cloud', 'sync', 'encryption', 'repos']],
			['extensions', ['ext:money']],
			['account', ['ext:me']]
		]);
	});

	it('shows an added section instead of the built-in one it stands in for', () => {
		const cloud = { id: 'cloud', label: 'Cloud', icon: 'sync', page: 'sync', instead: 'sync' };
		const sync = pages(true, [cloud] as never).find((p) => p.id === 'sync');
		expect(sync?.sections.map((s) => s.id)).toEqual(['ext:cloud', 'encryption', 'repos']);
	});

	it('leaves out the AI’s parts while it is off, and pages with nothing in them', () => {
		expect(ids(false).flat(2)).not.toContain('webSearch');
		// The open app by itself has no Memory and no Account.
		expect(pages(true, [] as never).map((p) => p.id)).toEqual(['general', 'chat', 'notes', 'sync']);
	});

	it('takes the pages extensions named before 0.11', () => {
		const old = [
			{ id: 'a', label: 'A', icon: 'ai', page: 'ai' },
			{ id: 'b', label: 'B', icon: 'ai', page: 'advanced' }
		] as never;
		const at = Object.fromEntries(ids(true, old));
		expect(at.chat).toContain('ext:a');
		expect(at.extensions).toEqual(['ext:b']);
	});
});

describe('what shows', () => {
	it('a page: its sections, with the long ones as rows where they belong', () => {
		expect(shown('general')).toEqual(['general', 'appearance', ['ext:bar'], 'updates']);
		expect(shown('notes')).toEqual([
			'editor',
			'fonts',
			['toolbar', 'linkedNotes', 'files', 'shortcuts']
		]);
		expect(shown('chat')).toEqual(['ext:voice', ['ai']]);
	});

	it('a section: alone when it is a row, else its page', () => {
		expect(shown('toolbar')).toEqual(['toolbar']);
		expect(shown('fonts')).toEqual(shown('notes'));
		// Your own AI key holds the web search and the rest.
		expect(shown('ai')).toEqual(['ai', 'webSearch', 'aiMore']);
		expect(shown('webSearch')).toEqual(shown('ai'));
		expect(settingsAt(pages(), 'webSearch').section?.id).toBe('ai');
	});

	it('with nothing else on its page, a section shows there', () => {
		const alone = pages(true, [] as never);
		expect(shown('chat', alone)).toEqual(['ai', 'webSearch', 'aiMore']);
		expect(settingsAt(alone, 'ai').section).toBeNull();
	});

	it('an old id, or one that’s gone, still lands somewhere', () => {
		expect(settingsAt(pages(), 'advanced').page.id).toBe('notes');
		expect(settingsAt(pages(), 'ext:removed').page.id).toBe('general');
	});

	it('an installed extension’s settings open from its own menu, not from a row', () => {
		const ext = [
			{ id: 'ext.money.set', label: 'Money', icon: 'coins' },
			{ id: 'x', label: 'X', icon: 'ai' }
		] as never;
		const all = pages(true, ext);
		expect(shown('extensions', all)).toEqual([['ext:x']]);
		expect(shown('ext:ext.money.set', all)).toEqual(['ext:ext.money.set']);
	});
});
