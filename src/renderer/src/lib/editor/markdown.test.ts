import { describe, it, expect } from 'vitest';
import { splitFrontmatter } from '../../../../shared/frontmatter';
import {
	textToDoc,
	isTitleOnly,
	titleFromContent,
	detectDir,
	setDir,
	detectPinned,
	setPinned,
	detectLocked,
	setLocked,
	setAiLocal
} from './markdown';

it('keeps frontmatter first when changing metadata lines', () => {
	const source = '---\nconfig:\n  version: 1\n  nodes: [{id: r, label: Root}]\n---\n# Map\n';
	const edited = setAiLocal(setLocked(setPinned(setDir(source, 'rtl'), true), true), true);
	expect(edited.startsWith('---\n')).toBe(true);
	expect(splitFrontmatter(edited)?.yaml).toBe(
		'config:\n  version: 1\n  nodes: [{id: r, label: Root}]\n'
	);
	expect(detectDir(edited)).toBe('rtl');
	expect(detectPinned(edited)).toBe(true);
	expect(detectLocked(edited)).toBe(true);
	expect(titleFromContent(edited)).toBe('Map');
	expect(setAiLocal(setLocked(setPinned(edited, false), false), false)).not.toContain(
		'pinned: true'
	);
});

describe('textToDoc', () => {
	it('maps each line to a paragraph so the buffer is the Markdown', () => {
		const doc = textToDoc('# Title\n\nbody text');
		expect(doc.type).toBe('doc');
		expect(doc.content).toHaveLength(3);
		expect(doc.content![0]).toEqual({
			type: 'paragraph',
			content: [{ type: 'text', text: '# Title' }]
		});
		// Blank line becomes an empty paragraph (no text node).
		expect(doc.content![1]).toEqual({ type: 'paragraph' });
		expect(doc.content![2].content![0].text).toBe('body text');
	});

	it('normalises CRLF line endings', () => {
		const doc = textToDoc('a\r\nb');
		expect(doc.content).toHaveLength(2);
		expect(doc.content![0].content![0].text).toBe('a');
		expect(doc.content![1].content![0].text).toBe('b');
	});

	it('represents an empty file as a single empty paragraph', () => {
		const doc = textToDoc('');
		expect(doc.content).toEqual([{ type: 'paragraph' }]);
	});
});

describe('isTitleOnly (a draft whose name may not be finished)', () => {
	it('while the title is the last line', () => {
		expect(isTitleOnly('# Shop')).toBe(true);
		expect(isTitleOnly('just some text')).toBe(true);
		expect(isTitleOnly('<!-- dir: rtl -->\n# مرحبا')).toBe(true);
	});

	it('not once a line follows it, nor while blank', () => {
		expect(isTitleOnly('# Shopping\n')).toBe(false);
		expect(isTitleOnly('# Shopping\n\nmilk')).toBe(false);
		expect(isTitleOnly('# ')).toBe(false);
		expect(isTitleOnly('')).toBe(false);
	});
});

describe('titleFromContent (draft filename derivation)', () => {
	it('uses the first H1 line as the title', () => {
		expect(titleFromContent('# Shopping List\n\nmilk')).toBe('Shopping List');
	});

	it('finds the H1 even below other text', () => {
		expect(titleFromContent('intro line\n# Real Title')).toBe('Real Title');
	});

	it('falls back to the first non-empty line when there is no H1', () => {
		expect(titleFromContent('\n\njust some text')).toBe('just some text');
		expect(titleFromContent('## Second-level')).toBe('Second-level');
	});

	it('returns null for a blank draft (nothing worth saving)', () => {
		expect(titleFromContent('')).toBeNull();
		expect(titleFromContent('# ')).toBeNull();
		expect(titleFromContent('#\n\n')).toBeNull();
	});

	it('skips hidden metadata comments', () => {
		expect(titleFromContent('<!-- dir: rtl -->\n# مرحبا')).toBe('مرحبا');
		expect(titleFromContent('<!-- pinned: true -->')).toBeNull();
	});
});

describe('directionality metadata', () => {
	it('detects the dir comment on the first lines', () => {
		expect(detectDir('<!-- dir: rtl -->\n# مرحبا')).toBe('rtl');
		expect(detectDir('<!--dir:ltr-->\nhi')).toBe('ltr');
		expect(detectDir('# just a note')).toBeNull();
	});

	it('prepends a dir comment when none exists', () => {
		expect(setDir('# hi', 'rtl')).toBe('<!-- dir: rtl -->\n# hi');
	});

	it('replaces an existing dir comment in place', () => {
		const src = '<!-- dir: ltr -->\n# hi';
		expect(setDir(src, 'rtl')).toBe('<!-- dir: rtl -->\n# hi');
		// round-trip stays stable (no duplicate comments)
		expect(setDir(setDir(src, 'rtl'), 'ltr')).toBe('<!-- dir: ltr -->\n# hi');
	});
});

describe('pinning metadata', () => {
	it('detects the pinned flag', () => {
		expect(detectPinned('<!-- pinned: true -->\n# hi')).toBe(true);
		expect(detectPinned('# hi')).toBe(false);
	});

	it('adds and removes the pin comment cleanly', () => {
		const pinned = setPinned('# hi', true);
		expect(pinned).toBe('<!-- pinned: true -->\n# hi');
		expect(setPinned(pinned, false)).toBe('# hi');
	});

	it('keeps the pin marker below a dir comment', () => {
		const src = '<!-- dir: rtl -->\n# مرحبا';
		expect(setPinned(src, true)).toBe('<!-- dir: rtl -->\n<!-- pinned: true -->\n# مرحبا');
	});

	it('is idempotent when already pinned', () => {
		const once = setPinned('# hi', true);
		expect(setPinned(once, true)).toBe(once);
	});
});

describe('locking metadata', () => {
	it('detects the locked flag', () => {
		expect(detectLocked('<!-- locked: true -->\n# hi')).toBe(true);
		expect(detectLocked('<!-- locked: false -->\n# hi')).toBe(false);
		expect(detectLocked('# hi')).toBe(false);
	});

	it('adds and removes the lock comment cleanly', () => {
		const locked = setLocked('# hi', true);
		expect(locked).toBe('<!-- locked: true -->\n# hi');
		expect(setLocked(locked, false)).toBe('# hi');
	});

	it('keeps the lock marker below dir and pinned comments', () => {
		const src = '<!-- dir: rtl -->\n<!-- pinned: true -->\n# مرحبا';
		expect(setLocked(src, true)).toBe(
			'<!-- dir: rtl -->\n<!-- pinned: true -->\n<!-- locked: true -->\n# مرحبا'
		);
	});

	it('is idempotent when already locked', () => {
		const once = setLocked('# hi', true);
		expect(setLocked(once, true)).toBe(once);
	});
});

describe('AI privacy metadata', () => {
	it('adds the marker below other metadata and removes it cleanly', () => {
		const src = '<!-- dir: rtl -->\n<!-- locked: true -->\n# hi';
		const on = setAiLocal(src, true);
		expect(on).toBe('<!-- dir: rtl -->\n<!-- locked: true -->\n<!-- ai: local -->\n# hi');
		expect(setAiLocal(on, true)).toBe(on);
		expect(setAiLocal(on, false)).toBe(src);
	});
});
