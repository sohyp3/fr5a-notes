import { describe, expect, it, vi } from 'vitest';

vi.mock('./platform', () => ({ platform: { syncSetup: () => {} } }));
import { settingsPages } from './settingsNav';

const added = [
	{ id: 'money', label: 'Money', icon: 'coins' },
	{ id: 'cloud', label: 'Cloud', icon: 'sync', page: 'sync' },
	{ id: 'me', label: 'Me', icon: 'user', page: 'account' }
] as never;
const ids = (ai: boolean) =>
	settingsPages(added, { ai }).map((p) => [p.id, p.sections.map((s) => s.id)]);

describe('settingsPages', () => {
	it('puts every section on one page; an added one comes first, after the own ones in a list', () => {
		expect(ids(true)).toEqual([
			['general', ['general', 'appearance', 'updates']],
			['sync', ['ext:cloud', 'sync']],
			['ai', ['ai']],
			['extensions', ['ext:money']],
			['account', ['ext:me']],
			[
				'advanced',
				[
					'editor',
					'toolbar',
					'linkedNotes',
					'encryption',
					'webSearch',
					'aiMore',
					'files',
					'shortcuts'
				]
			]
		]);
	});

	it('shows an added section instead of the built-in one it stands in for', () => {
		const cloud = { id: 'cloud', label: 'Cloud', icon: 'sync', page: 'sync', instead: 'sync' };
		const sync = settingsPages([cloud] as never, { ai: true }).find((p) => p.id === 'sync');
		expect(sync?.sections.map((s) => s.id)).toEqual(['ext:cloud']);
	});

	it('leaves out the AI’s sections while it is off, and pages with nothing in them', () => {
		expect(ids(false).at(-1)?.[1]).not.toContain('webSearch');
		expect(settingsPages([], { ai: true }).map((p) => p.id)).toEqual([
			'general',
			'sync',
			'ai',
			'advanced'
		]);
	});
});
