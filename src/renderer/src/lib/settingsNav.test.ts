import { describe, expect, it, vi } from 'vitest';

vi.mock('./platform', () => ({ platform: {} }));
import { settingsEntries } from './settingsNav';

describe('settingsEntries', () => {
	it('lists every section once, by group; an extension’s come last in theirs', () => {
		const added = [
			{ id: 'money', label: 'Money', icon: 'coins' as const },
			{ id: 'sync', label: 'Sync', icon: 'sync' as const, group: 'Notes' as const },
			{ id: 'me', label: 'Me', icon: 'user' as const, group: 'You' as const }
		];
		const all = settingsEntries(added as never);
		expect(all.map((e) => [e.group, e.id])).toEqual([
			['You', 'ext:me'],
			['Notes', 'general'],
			['Notes', 'editor'],
			['Notes', 'toolbar'],
			['Notes', 'linkedNotes'],
			['Notes', 'ext:sync'],
			['App', 'appearance'],
			['App', 'shortcuts'],
			['App', 'advanced'],
			['Extensions', 'ext:money']
		]);
	});
});
