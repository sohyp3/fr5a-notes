/**
 * Stand-in for `@jspreadsheet/formula` in `grid.js` (manifest `alias`). The grid runs with
 * `parseFormulas: false` (the engine evaluates cell text with `eval` / `new Function`, which the
 * CSP forbids), so the 225 KB engine is never called.
 */
export default function formula(): never {
	throw new Error('Formulas are off in the Money grid.');
}
