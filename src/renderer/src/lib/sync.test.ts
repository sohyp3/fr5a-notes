import { describe, expect, it } from 'vitest';
import { shownRemote, syncErrorMessage, syncStateText } from './sync';

describe('syncStateText', () => {
	const calm = { syncing: null, syncProblem: null, syncWaits: false, lastSync: null };

	it('says what matters most first', () => {
		const at = new Date(2026, 0, 2, 10, 42).getTime();
		const all = {
			syncing: 'quiet',
			syncProblem: 'No way.',
			syncWaits: true,
			lastSync: at
		} as const;
		expect(syncStateText(all)).toBe('Syncing…');
		expect(syncStateText({ ...all, syncing: null })).toBe('No way.');
		expect(syncStateText({ ...calm, syncWaits: true, lastSync: at })).toMatch(/aren’t sent yet/);
		expect(syncStateText({ ...calm, lastSync: at })).toMatch(/^Up to date, last synced at .*42/);
		expect(syncStateText(calm)).toBe('Nothing to send.');
	});
});

describe('what people see', () => {
	it('never shows a login that is part of the address', () => {
		expect(shownRemote('https://me:secret@example.com/notes.git')).toBe(
			'https://example.com/notes.git'
		);
		expect(shownRemote('https://example.com/a@b.git')).toBe('https://example.com/a@b.git');
		expect(shownRemote('git@example.com:me/notes.git')).toBe('git@example.com:me/notes.git');
	});

	it('names a failure by its code, else by the first line of git’s own words', () => {
		expect(syncErrorMessage({ code: 'network', message: 'x' })).toMatch(/reach the remote/);
		expect(syncErrorMessage({ code: 'git', message: 'fatal: no\nmore' })).toBe('fatal: no');
	});
});
