import { describe, expect, it } from 'vitest';
import { hideBlockedReason, isLocalOnly } from './privacy';
import { setAiLocal } from '../editor/markdown';
import { isEncryptedNote, splitEncrypted, splitHeader } from '../../../../shared/encrypted';
import type { AiConfig } from './types';

const ARMOR = '-----BEGIN PGP MESSAGE-----\n\nwcBMA…\n-----END PGP MESSAGE-----\n';
const config = { localOnlyFolders: [] } as unknown as AiConfig;

describe('hideBlockedReason', () => {
	it('refuses without encryption or a key', () => {
		expect(hideBlockedReason({ encryption: false, hasKey: true })).toMatch(/encryption/);
		expect(hideBlockedReason({ encryption: true, hasKey: false })).toMatch(/encryption/);
		expect(hideBlockedReason({ encryption: false, hasKey: false })).not.toBeNull();
	});

	it('allows with encryption on and a key', () => {
		expect(hideBlockedReason({ encryption: true, hasKey: true })).toBeNull();
	});
});

describe('the hide marker (setAiLocal)', () => {
	it('adds and removes it on a plain note', () => {
		const hidden = setAiLocal('# Title\nbody', true);
		expect(hidden).toBe('<!-- ai: local -->\n# Title\nbody');
		expect(isLocalOnly('a.md', hidden, config)).toBe(true);
		expect(setAiLocal(hidden, true)).toBe(hidden);
		expect(setAiLocal(hidden, false)).toBe('# Title\nbody');
	});

	it('goes after the existing header lines, which stay in the clear when encrypted', () => {
		const text = '<!-- dir: rtl -->\n<!-- pinned: true -->\n# T';
		const hidden = setAiLocal(text, true);
		expect(hidden).toBe('<!-- dir: rtl -->\n<!-- pinned: true -->\n<!-- ai: local -->\n# T');
		expect(splitHeader(hidden).head).toContain('<!-- ai: local -->');
	});

	it('goes after YAML frontmatter', () => {
		const text = '---\ntitle: x\n---\n# T';
		const hidden = setAiLocal(text, true);
		expect(hidden).toBe('---\ntitle: x\n---\n<!-- ai: local -->\n# T');
		expect(splitHeader(hidden).head).toBe('<!-- ai: local -->\n');
		expect(setAiLocal(hidden, false)).toBe(text);
	});

	it('edits an already-encrypted file in its clear header', () => {
		const raw = `<!-- pinned: true -->\n${ARMOR}`;
		const hidden = setAiLocal(raw, true);
		expect(isEncryptedNote(hidden)).toBe(true);
		expect(splitEncrypted(hidden)?.head).toBe('<!-- pinned: true -->\n<!-- ai: local -->\n');
		expect(splitEncrypted(hidden)?.armor).toBe(ARMOR);
		expect(setAiLocal(hidden, false)).toBe(raw);
	});
});
