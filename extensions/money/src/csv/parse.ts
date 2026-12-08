/**
 * A small RFC 4180 CSV reader (quotes, doubled quotes, CR / LF / CRLF, line breaks inside
 * quotes) with delimiter detection. Bank exports need nothing more, and it keeps the
 * package far smaller than a general-purpose parser.
 */

const DELIMITERS = [',', ';', '\t', '|'] as const;

/** Count `delim` in `line` outside double quotes. */
function countOutsideQuotes(line: string, delim: string): number {
	let n = 0;
	let quoted = false;
	for (const c of line) {
		if (c === '"') quoted = !quoted;
		else if (c === delim && !quoted) n++;
	}
	return n;
}

/**
 * The delimiter that splits the most of the first lines into the same number of cells
 * (lines with none, like a statement title, don't vote). Comma when nothing splits.
 */
export function detectDelimiter(text: string): string {
	const lines = text
		.split(/\r\n|\r|\n/)
		.filter((l) => l.trim())
		.slice(0, 20);
	let best: string = ',';
	let bestScore = 0;
	for (const d of DELIMITERS) {
		const counts = lines.map((l) => countOutsideQuotes(l, d)).filter((n) => n > 0);
		if (counts.length === 0) continue;
		const freq = new Map<number, number>();
		for (const n of counts) freq.set(n, (freq.get(n) ?? 0) + 1);
		let score = 0;
		for (const [n, f] of freq) score = Math.max(score, f * 1000 + n);
		if (score > bestScore) {
			best = d;
			bestScore = score;
		}
	}
	return best;
}

/** Split CSV text into rows of cells; blank rows are dropped and a BOM is ignored. */
export function parseCsv(input: string, delimiter?: string): string[][] {
	const text = input.replace(/^\uFEFF/, '');
	const delim = delimiter ?? detectDelimiter(text);
	const rows: string[][] = [];
	let row: string[] = [];
	let cell = '';
	let quoted = false;
	let started = false;

	const endRow = () => {
		row.push(cell);
		if (row.some((c) => c.trim() !== '')) rows.push(row);
		row = [];
		cell = '';
		started = false;
	};

	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c === '"') {
				if (text[i + 1] === '"') {
					cell += '"';
					i++;
				} else {
					quoted = false;
				}
			} else {
				cell += c;
			}
		} else if (c === '"' && !started) {
			// Spaces before an opening quote aren't part of the cell.
			cell = '';
			quoted = true;
			started = true;
		} else if (c === delim) {
			row.push(cell);
			cell = '';
			started = false;
		} else if (c === '\n' || c === '\r') {
			if (c === '\r' && text[i + 1] === '\n') i++;
			endRow();
		} else {
			cell += c;
			if (c !== ' ' && c !== '\t') started = true;
		}
	}
	if (cell !== '' || row.length > 0) endRow();
	return rows;
}
