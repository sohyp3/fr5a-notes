import { describe, expect, it } from 'vitest';
import { csvStyle, parseCsv, toCsv } from './csv';

describe('parseCsv', () => {
	it('reads quoted commas, line breaks and quotes', () => {
		expect(parseCsv('a,"b, c","say ""hi""","two\nlines"\n')).toEqual([
			['a', 'b, c', 'say "hi"', 'two\nlines']
		]);
	});

	it('keeps empty cells and ragged rows', () => {
		expect(parseCsv('a,,c\n1\n,\n')).toEqual([['a', '', 'c'], ['1'], ['', '']]);
	});

	it('keeps every cell as text: formulas, leading zeros, literal = cells', () => {
		expect(parseCsv("=SUM(A1:A3),007,'=not a formula,1.50\n")).toEqual([
			['=SUM(A1:A3)', '007', "'=not a formula", '1.50']
		]);
	});

	it('reads an empty file as no rows', () => {
		expect(parseCsv('')).toEqual([]);
	});

	it('finds semicolons and tabs', () => {
		expect(parseCsv('a;b\n1;2')).toEqual([
			['a', 'b'],
			['1', '2']
		]);
		expect(parseCsv('a\tb\r\n1\t2\r\n')).toEqual([
			['a', 'b'],
			['1', '2']
		]);
	});
});

describe('toCsv', () => {
	it('quotes only when needed', () => {
		expect(toCsv([['plain', ' spaced ', 'a,b', 'q"x', 'l\nb', '=SUM(A1:A2)']])).toBe(
			'plain, spaced ,"a,b","q""x","l\nb",=SUM(A1:A2)\n'
		);
	});

	it('keeps the original delimiter, line ending and trailing newline', () => {
		const rows = [
			['a', 'b;c'],
			['1', '2']
		];
		expect(toCsv(rows, 'x;y\r\n1;2\r\n')).toBe('a;"b;c"\r\n1;2\r\n');
		expect(toCsv(rows, 'x;y\n1;2')).toBe('a;"b;c"\n1;2');
		expect(csvStyle('a\tb\n')).toEqual({ delimiter: '\t', newline: '\n', trailingNewline: true });
	});

	it('round-trips files unchanged', () => {
		for (const text of [
			'name,qty,price\napple,3,1.50\npear,,2\n',
			'a,"b, c","say ""hi""","two\nlines"\n',
			'h1;h2\r\n=SUM(A1:A2);007\r\n',
			"x,y\n'=literal,=A1*2\n",
			'ragged\n1,2,3\n,\n',
			'no,trailing\nnewline,here'
		])
			expect(toCsv(parseCsv(text), text), JSON.stringify(text)).toBe(text);
	});
});
