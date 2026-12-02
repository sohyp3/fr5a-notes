/**
 * Index metadata for a `.csv` note (both hosts' indexers): the title is the
 * file name, the snippet the first row's cells joined by " · ". No tags, no
 * metadata comments, no encryption: the file is table text. Only the first
 * record is read here, so the indexers don't need the grid's CSV parser.
 */

/** The delimiter a CSV's first line uses most: comma, semicolon or tab (outside quotes; `,` when none). */
export function delimiterOf(line: string): string {
	let best = ',';
	let most = 0;
	for (const d of [',', ';', '\t']) {
		let n = 0;
		let quoted = false;
		for (const c of line) {
			if (c === '"') quoted = !quoted;
			else if (c === d && !quoted) n++;
		}
		if (n > most) [best, most] = [d, n];
	}
	return best;
}

/** The first CSV record's cells (RFC 4180 quoting, a record may span lines). */
export function csvFirstRow(raw: string): string[] {
	const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
	const delimiter = delimiterOf(text.split(/\r?\n/, 1)[0] ?? '');
	const cells: string[] = [];
	let cell = '';
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c !== '"') cell += c;
			else if (text[i + 1] === '"') {
				cell += '"';
				i++;
			} else quoted = false;
		} else if (c === '"' && cell === '') quoted = true;
		else if (c === delimiter) {
			cells.push(cell);
			cell = '';
		} else if (c === '\n' || c === '\r') break;
		else cell += c;
	}
	cells.push(cell);
	return cells;
}

/** The list preview of a CSV note: its first row's non-empty cells joined by " · ". */
export function csvSnippet(raw: string, max = 140): string {
	return csvFirstRow(raw)
		.map((c) => c.replace(/\s+/g, ' ').trim())
		.filter(Boolean)
		.join(' · ')
		.slice(0, max);
}
