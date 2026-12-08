/**
 * `grid.js`: the transactions spreadsheet, loaded with `host.load('grid.js')` the first time
 * the Transactions tab opens on desktop / tablet. Plain TS (no Svelte): Jspreadsheet CE (MIT,
 * the version the host's CSV Grid tab pins) plus its base + themes CSS, injected once.
 * Formulas stay off: the engine runs cell text through `eval`, which the CSP forbids.
 */
import jspreadsheetModule from 'jspreadsheet-ce';
import type { CellValue, JSpreadsheet, WorksheetInstance } from 'jspreadsheet-ce';
import gridCss from './grid.css?inline';

// A CommonJS module (`export =`): the default may be the namespace or the function.
const jspreadsheet = ((jspreadsheetModule as unknown as { default?: JSpreadsheet }).default ??
	jspreadsheetModule) as JSpreadsheet;

export interface GridColumn {
	/** Stable key handed back to `onEdit`. */
	key: string;
	title: string;
	width: number;
	align?: 'left' | 'center' | 'right';
	readOnly?: boolean;
}

export interface GridRow {
	id: string;
	cells: string[];
}

export interface GridOptions {
	columns: GridColumn[];
	rows: GridRow[];
	/**
	 * A cell was edited. Return `true` to accept (the caller commits it and later calls
	 * `update` with the result), or `false` to put the old text back.
	 */
	onEdit(id: string, key: string, text: string): boolean;
	/** Ids of the selected rows, top to bottom. */
	onSelect?(ids: string[]): void;
}

export interface GridHandle {
	/** Show new rows. Keeps the scroll position when only cells changed or a few rows went. */
	update(rows: GridRow[]): void;
	/** Ids of the rows in the current (or last) selection. */
	selected(): string[];
	destroy(): void;
}

/** Rows removed one by one before a full rebuild is cheaper. */
const MAX_ROW_DELETES = 20;

let cssInjected = false;

function injectCss(): void {
	if (cssInjected) return;
	cssInjected = true;
	const style = document.createElement('style');
	style.dataset.ext = 'money-grid';
	style.textContent = gridCss;
	document.head.appendChild(style);
}

function createGrid(el: HTMLElement, opts: GridOptions): GridHandle {
	injectCss();
	let ids = opts.rows.map((r) => r.id);
	let cells = opts.rows.map((r) => r.cells.slice());
	let selection: string[] = [];
	// Our own writes (update) must not read as user edits.
	let quiet = 0;

	const height = () => `${Math.max(160, el.clientHeight)}px`;

	const sheet: WorksheetInstance = jspreadsheet(el as HTMLDivElement, {
		worksheets: [
			{
				data: cells.map((r) => r.slice()),
				columns: opts.columns.map((c) => ({
					type: 'text' as const,
					title: c.title,
					width: c.width,
					align: c.align ?? 'left',
					readOnly: c.readOnly ?? false
				})),
				minDimensions: [opts.columns.length, 0],
				tableOverflow: true,
				tableHeight: height(),
				tableWidth: '100%',
				lazyLoading: true,
				columnSorting: false,
				columnDrag: false,
				rowDrag: false,
				allowInsertRow: false,
				allowManualInsertRow: false,
				allowInsertColumn: false,
				allowManualInsertColumn: false,
				allowDeleteRow: false,
				allowDeleteColumn: false,
				allowRenameColumn: false,
				allowComments: false,
				wordWrap: false
			}
		],
		parseFormulas: false,
		// The context menu needs jSuites' CSS, which isn't loaded.
		toolbar: false,
		contextMenu: () => null,
		onbeforechange: (
			_ws: WorksheetInstance,
			_cell: HTMLTableCellElement,
			x: string | number,
			y: string | number,
			value: CellValue
		) => {
			if (quiet) return undefined;
			const row = Number(y);
			const col = Number(x);
			const id = ids[row];
			const column = opts.columns[col];
			const old = cells[row]?.[col] ?? '';
			const text = value == null ? '' : String(value);
			if (!id || !column || text === old) return old;
			if (!opts.onEdit(id, column.key, text)) return old;
			// The caller's `update` then shows the stored form (e.g. `12.5` → `-12.50`).
			cells[row][col] = text;
			return text;
		},
		onselection: (_ws: WorksheetInstance, _x1: number, y1: number, _x2: number, y2: number) => {
			const from = Math.min(Number(y1), Number(y2));
			const to = Math.max(Number(y1), Number(y2));
			selection = ids.slice(from, to + 1);
			opts.onSelect?.(selection.slice());
		}
	})[0];

	const content = sheet.content;
	content.style.boxShadow = 'none';

	// Resize on the next frame: changing layout inside the callback loops the observer.
	let frame = 0;
	const resize = new ResizeObserver(() => {
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(() => {
			content.style.maxHeight = height();
		});
	});
	resize.observe(el);

	function setCell(row: number, col: number, text: string): void {
		quiet++;
		try {
			sheet.setValueFromCoords(col, row, text, true);
		} finally {
			quiet--;
		}
	}

	function rebuild(rows: GridRow[]): void {
		ids = rows.map((r) => r.id);
		cells = rows.map((r) => r.cells.slice());
		quiet++;
		try {
			sheet.setData(cells.map((r) => r.slice()));
		} finally {
			quiet--;
		}
	}

	function patchCells(byId: Map<string, string[]>): void {
		for (let row = 0; row < ids.length; row++) {
			const next = byId.get(ids[row]);
			const prev = cells[row];
			if (!next) continue;
			for (let col = 0; col < next.length; col++) {
				if (prev[col] !== next[col]) {
					prev[col] = next[col];
					setCell(row, col, next[col]);
				}
			}
		}
	}

	return {
		update(rows) {
			const byId = new Map(rows.map((r) => [r.id, r.cells]));
			let missing = 0;
			for (const id of ids) if (!byId.has(id)) missing++;
			const added = rows.length - (ids.length - missing);

			if (added === 0 && missing <= MAX_ROW_DELETES) {
				// Same rows (or a few deleted): patch in place so the scroll stays. Rows keep
				// their place even when an edited date would sort them elsewhere.
				if (missing > 0) {
					quiet++;
					// The user can't delete rows in the grid; only these calls may.
					sheet.options.allowDeleteRow = true;
					sheet.options.allowDeletingAllRows = true;
					try {
						for (let row = ids.length - 1; row >= 0; row--) {
							if (byId.has(ids[row])) continue;
							sheet.deleteRow(row, 1);
							ids.splice(row, 1);
							cells.splice(row, 1);
						}
					} finally {
						sheet.options.allowDeleteRow = false;
						quiet--;
					}
					const prevLen = selection.length;
					selection = selection.filter((id) => byId.has(id));
					if (selection.length !== prevLen) opts.onSelect?.(selection.slice());
				}
				patchCells(byId);
				return;
			}
			const top = content.scrollTop;
			rebuild(rows);
			content.scrollTop = top;
			if (selection.length > 0) {
				selection = [];
				opts.onSelect?.([]);
			}
		},
		selected() {
			return selection.slice();
		},
		destroy() {
			resize.disconnect();
			cancelAnimationFrame(frame);
			const root = el.querySelector<HTMLDivElement>('.jss_spreadsheet');
			if (root) jspreadsheet.destroy(root as Parameters<JSpreadsheet['destroy']>[0], true);
		}
	};
}

/** What `grid.js` passes to `__fr5a.define`. */
export interface MoneyGrid {
	createGrid: typeof createGrid;
}

const grid: MoneyGrid = { createGrid };
globalThis.__fr5a.define(grid);
