import Papa from 'papaparse';
import { delimiterOf } from '../../../../shared/csvMeta';

/**
 * CSV notes as rows of strings, over PapaParse (loaded with the grid only).
 * Every cell stays text: `=SUM(A1:A3)`, `007` and `'=literal` come back as
 * written. Serializing keeps the original delimiter, line ending and trailing
 * newline when given the original text (`like`).
 */

export interface CsvStyle {
	delimiter: string;
	newline: string;
	trailingNewline: boolean;
}

/** The delimiter, line ending and trailing newline a CSV text uses (`,` / `\n` when it can't tell). */
export function csvStyle(text: string): CsvStyle {
	return {
		delimiter: firstLineDelimiter(text),
		newline: /\r\n/.test(text) ? '\r\n' : /\r/.test(text) && !/\n/.test(text) ? '\r' : '\n',
		trailingNewline: text === '' || /\r?\n$|\r$/.test(text)
	};
}

/** Found on the first line, as the indexers do (PapaParse's guess fails on short files). */
function firstLineDelimiter(text: string): string {
	return delimiterOf(text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/, 1)[0] ?? '');
}

/** Rows of cells; ragged rows stay ragged, empty cells stay ''. */
export function parseCsv(text: string): string[][] {
	if (!text) return [];
	const result = Papa.parse<string[]>(text, {
		header: false,
		dynamicTyping: false,
		skipEmptyLines: false,
		delimiter: firstLineDelimiter(text)
	});
	const rows = result.data;
	// A trailing line break ends the last row; it doesn't start an empty one.
	const last = rows.at(-1);
	if (last && last.length === 1 && last[0] === '' && /[\r\n]$/.test(text)) rows.pop();
	return rows;
}

/** One cell, quoted only when it holds the delimiter, a quote or a line break. */
function cell(value: string, delimiter: string): string {
	return value.includes(delimiter) || /["\r\n]/.test(value)
		? `"${value.replace(/"/g, '""')}"`
		: value;
}

/**
 * CSV text for `rows`, in the style of `like` (the file's previous text).
 * Not `Papa.unparse`: it also quotes cells with a leading or trailing space,
 * which would rewrite every `a, b` file on its first save.
 */
export function toCsv(rows: readonly (readonly string[])[], like?: string): string {
	const style = like === undefined ? csvStyle('') : csvStyle(like);
	const body = rows
		.map((row) => row.map((c) => cell(c ?? '', style.delimiter)).join(style.delimiter))
		.join(style.newline);
	return rows.length && style.trailingNewline ? body + style.newline : body;
}
