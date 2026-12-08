/**
 * `csv.js`: the CSV reader, loaded with `host.load('csv.js')` only when a CSV import
 * starts. Reading the rows (`map.ts`) lives in `app.js`.
 */
import { parseCsv } from './parse';

/** What `csv.js` passes to `__fr5a.define`. */
export interface MoneyCsv {
	/** Split CSV text into rows (delimiter detected: comma, semicolon, tab, pipe; blank lines dropped). */
	parse(text: string): string[][];
}

const csv: MoneyCsv = {
	parse: (text) => parseCsv(text)
};

globalThis.__fr5a.define(csv);
