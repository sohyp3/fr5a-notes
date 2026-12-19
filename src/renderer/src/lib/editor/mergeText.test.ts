import { describe, expect, it } from 'vitest';
import { hunks, mergeText } from './mergeText';

const text = (...lines: string[]) => lines.join('\n');

describe('hunks', () => {
	it('lists each change with the lines it replaces', () => {
		expect(hunks(text('a', 'b', 'c', 'd'), text('a', 'B', 'c', 'd', 'e'))).toEqual([
			{ from: 1, to: 2, lines: ['B'] },
			{ from: 4, to: 4, lines: ['e'] }
		]);
		expect(hunks(text('a', 'b', 'c'), text('a', 'c'))).toEqual([{ from: 1, to: 2, lines: [] }]);
		expect(hunks('same', 'same')).toEqual([]);
	});
});

describe('mergeText', () => {
	const base = text('# List', 'milk', 'bread', 'eggs', '');

	it('takes the side that changed when the other did not', () => {
		expect(mergeText(base, base, 'new')).toBe('new');
		expect(mergeText(base, 'new', base)).toBe('new');
		expect(mergeText(base, 'new', 'new')).toBe('new');
	});

	it('keeps edits of different lines, also right next to each other', () => {
		const mine = text('# List', 'milk 2L', 'bread', 'eggs', '');
		const theirs = text('# List', 'milk', 'rye bread', 'eggs', '');
		expect(mergeText(base, mine, theirs)).toBe(text('# List', 'milk 2L', 'rye bread', 'eggs', ''));
		expect(mergeText(base, theirs, mine)).toBe(text('# List', 'milk 2L', 'rye bread', 'eggs', ''));
	});

	it('keeps both versions of one line, theirs first', () => {
		const mine = text('# List', 'milk', 'bread and but', 'eggs', '');
		const theirs = text('# List', 'milk', 'rye bread', 'eggs', '');
		expect(mergeText(base, mine, theirs)).toBe(
			text('# List', 'milk', 'rye bread', 'bread and but', 'eggs', '')
		);
	});

	it('keeps both when each adds at the end', () => {
		const at = text('# Log', 'one');
		expect(mergeText(at, text('# Log', 'one', 'mine'), text('# Log', 'one', 'theirs'))).toBe(
			text('# Log', 'one', 'theirs', 'mine')
		);
	});

	it('takes the same change once', () => {
		const pinned = `<!-- pinned: true -->\n${base}`;
		expect(mergeText(base, `${pinned}tea`, pinned)).toBe(`${pinned}tea`);
	});

	it('keeps an edit of a line the other side deleted', () => {
		const mine = text('# List', 'milk', 'fresh bread', 'eggs', '');
		const theirs = text('# List', 'milk', 'eggs', '');
		expect(mergeText(base, mine, theirs)).toBe(mine);
		expect(mergeText(base, theirs, mine)).toBe(mine);
	});

	it('applies a deletion the other side did not touch', () => {
		const mine = text('# List', 'milk', 'bread', 'eggs', 'tea');
		const theirs = text('# List', 'bread', 'eggs', '');
		expect(mergeText(base, mine, theirs)).toBe(text('# List', 'bread', 'eggs', 'tea'));
	});

	it('adds a line before and after one the other side changed', () => {
		const theirs = text('# List', 'milk', 'BREAD', 'eggs', '');
		const above = text('# List', 'milk', 'tea', 'bread', 'eggs', '');
		const below = text('# List', 'milk', 'bread', 'tea', 'eggs', '');
		expect(mergeText(base, above, theirs)).toBe(text('# List', 'milk', 'tea', 'BREAD', 'eggs', ''));
		expect(mergeText(base, below, theirs)).toBe(text('# List', 'milk', 'BREAD', 'tea', 'eggs', ''));
	});

	it('reads CRLF as plain line ends', () => {
		expect(mergeText('a\r\nb\r\nc', 'a\nb\nc!', 'A\r\nb\r\nc')).toBe('A\nb\nc!');
	});

	it('never drops a line either side wrote (random edits)', () => {
		let seed = 7;
		const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % n;
		for (let round = 0; round < 500; round++) {
			const from = Array.from({ length: 1 + rnd(8) }, (_, i) => `line ${i}`);
			const edit = (who: string) => {
				const lines = [...from];
				const wrote: string[] = [];
				for (let i = 0; i < 1 + rnd(3); i++) {
					const line = `${who} ${round} ${i}`;
					const at = rnd(lines.length + 1);
					if (rnd(4) === 0) lines.splice(at, 1);
					else {
						// What a later edit of the same side replaces isn't expected back.
						for (const gone of lines.splice(at, rnd(2), line))
							if (wrote.includes(gone)) wrote.splice(wrote.indexOf(gone), 1);
						wrote.push(line);
					}
				}
				return { text: lines.join('\n'), wrote: wrote.filter((l) => lines.includes(l)) };
			};
			const [mine, theirs] = [edit('mine'), edit('theirs')];
			const merged = mergeText(from.join('\n'), mine.text, theirs.text).split('\n');
			for (const line of [...mine.wrote, ...theirs.wrote]) expect(merged).toContain(line);
			// Applying the same incoming text again changes nothing more.
			expect(mergeText(theirs.text, merged.join('\n'), theirs.text)).toBe(merged.join('\n'));
		}
	});
});
