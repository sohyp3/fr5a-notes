<script lang="ts" module>
	/**
	 * Jspreadsheet CE (MIT), its base CSS
	 * and PapaParse: one lazy chunk, loaded the first time a Grid tab opens.
	 */
	type Loaded = [import('jspreadsheet-ce').JSpreadsheet, typeof import('./csv'), unknown, unknown];
	let loading: Promise<Loaded> | undefined;
	const load = () =>
		(loading ??= Promise.all([
			// A CommonJS module (`export =`): its namespace's default is the function.
			import('jspreadsheet-ce').then(
				(m) => ((m as { default?: Loaded[0] }).default ?? m) as Loaded[0]
			),
			import('./csv'),
			import('jspreadsheet-ce/dist/jspreadsheet.css'),
			import('jspreadsheet-ce/dist/jspreadsheet.themes.css')
		]));

	/** Rows shown in the grid; the rest stay in the file as they are. */
	export const GRID_ROW_LIMIT = 5000;

	/** Jspreadsheet events after which the file is written back. */
	const SAVE_EVENTS = new Set([
		'onafterchanges',
		'oninsertrow',
		'ondeleterow',
		'oninsertcolumn',
		'ondeletecolumn',
		'onmoverow',
		'onmovecolumn',
		'onsort',
		'onundo',
		'onredo'
	]);
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import Icon from '../components/Icon.svelte';
	import type { DocumentContext } from '../extensions/registry';
	import { getAppState } from '../stores/app.svelte';
	import type { WorksheetInstance } from 'jspreadsheet-ce';

	let { document }: { document: DocumentContext } = $props();
	const app = getAppState();

	let ready = $state(false);
	let error = $state('');
	let hidden = $state(0);
	let sheet: WorksheetInstance | undefined;

	/** Builds the grid from the note's text. Formula cells (`=SUM(A1:A2)`) show and save as text. */
	function grid(el: HTMLDivElement) {
		const { content, id } = untrack(() => document);
		let destroyed = false;
		let jss: Loaded[0] | undefined;
		void load()
			.then(([jspreadsheet, csv]) => {
				if (destroyed) return;
				jss = jspreadsheet;
				const all = csv.parseCsv(content);
				const rows = all.slice(0, GRID_ROW_LIMIT);
				const tail = all.slice(GRID_ROW_LIMIT);
				hidden = tail.length;
				const width = Math.max(1, ...all.map((r) => r.length));
				// Ragged rows are padded in the grid only; the file is rewritten on an edit.
				const data = rows.map((r) => [...r, ...Array<string>(width - r.length).fill('')]);
				let original = content;
				const save = () => {
					if (!sheet || app.activeId !== id) return;
					const cells = sheet.getData(false, false) as unknown[][];
					const text = csv.toCsv(
						[...cells.map((r) => r.map((c) => (c == null ? '' : String(c)))), ...tail],
						original
					);
					if (text === original) return;
					original = text;
					app.replaceActiveContent(text);
				};
				sheet = jspreadsheet(el, {
					worksheets: [
						{
							data,
							minDimensions: [width, Math.max(1, data.length)],
							tableOverflow: false,
							columnSorting: false,
							allowComments: false,
							defaultColWidth: 120,
							wordWrap: false
						}
					],
					// Never evaluate formulas: Jspreadsheet's MIT engine runs cell text through
					// eval / new Function, which the CSP forbids (no 'unsafe-eval') and which
					// would let a synced or AI-written CSV run code here.
					parseFormulas: false,
					// Our own toolbar; the context menu needs jSuites' CSS, which isn't loaded.
					toolbar: false,
					contextMenu: () => null,
					onevent: (event: string) => {
						if (SAVE_EVENTS.has(event)) queueMicrotask(save);
					}
				})[0];
				ready = true;
			})
			.catch((e: unknown) => {
				if (!destroyed) error = e instanceof Error ? e.message : String(e);
			});
		return () => {
			destroyed = true;
			const root = el.querySelector<HTMLDivElement>('.jss_spreadsheet');
			if (jss && root) jss.destroy(root as Parameters<Loaded[0]['destroy']>[0], true);
			sheet = undefined;
		};
	}

	/** The selected rows (axis 1) or columns (axis 0) as [first, count]; null when nothing is selected. */
	function selected(axis: 0 | 1): [number, number] | null {
		const sel = sheet?.selectedCell;
		if (!sel) return null;
		const a = Number(sel[axis]);
		const b = Number(sel[axis + 2]);
		return [Math.min(a, b), Math.abs(b - a) + 1];
	}

	/** After the selection, else at the end. */
	function addRow(): void {
		const sel = selected(1);
		sheet?.insertRow(1, sel ? sel[0] + sel[1] - 1 : undefined);
	}

	function addColumn(): void {
		const sel = selected(0);
		sheet?.insertColumn(1, sel ? sel[0] + sel[1] - 1 : undefined);
	}

	/** The selected rows / columns, else the last one. */
	function deleteRow(): void {
		if (!sheet) return;
		const [from, count] = selected(1) ?? [(sheet.options.data?.length ?? 1) - 1, 1];
		sheet.deleteRow(from, count);
	}

	function deleteColumn(): void {
		if (!sheet) return;
		const [from, count] = selected(0) ?? [
			((sheet.options.data?.[0] as unknown[] | undefined)?.length ?? 1) - 1,
			1
		];
		sheet.deleteColumn(from, count);
	}
</script>

<div class="csv" role="region" aria-label="Grid">
	<div class="bar">
		<button disabled={!ready} onclick={addRow}><Icon name="addRow" /> Add row</button>
		<button disabled={!ready} onclick={addColumn}><Icon name="addColumn" /> Add column</button>
		<button disabled={!ready} onclick={deleteRow}><Icon name="minus" /> Delete row</button>
		<button disabled={!ready} onclick={deleteColumn}><Icon name="minus" /> Delete column</button>
	</div>
	{#if error}
		<p role="alert" class="note">This grid could not open: {error}</p>
	{:else if !ready}
		<p class="note">Loading grid…</p>
	{/if}
	{#if hidden}
		<p class="note">
			Showing the first {GRID_ROW_LIMIT.toLocaleString()} rows; {hidden.toLocaleString()} more stay in
			the file as they are (edit them in the Note tab).
		</p>
	{/if}
	<div class="scroll">
		<!-- Starts over once edits came in from elsewhere: saving the old cells would undo them. -->
		{#key app.takenIn}
			<div class="grid" {@attach grid}></div>
		{/key}
	</div>
</div>

<style>
	.csv {
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-height: 100%;
		min-width: 0;
	}
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		height: var(--btn-h);
		padding: 0 10px;
		font: inherit;
		color: var(--text);
		background: transparent;
		border: 1px solid var(--rule);
		border-radius: var(--btn-radius);
		cursor: pointer;
		transition: transform var(--dur-fast) var(--ease-out);
	}
	button:active:not(:disabled) {
		transform: scale(var(--press));
	}
	button:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}
	button:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 2px;
	}
	@media (hover: hover) {
		button:hover:not(:disabled) {
			background: var(--bg-hover);
		}
	}
	:global(html[data-touch]) button {
		height: var(--tap);
	}
	.note {
		margin: 0;
		color: var(--text-muted);
	}
	/* Wide sheets scroll sideways here, inside the tab. */
	.scroll {
		min-width: 0;
		max-width: 100%;
		overflow-x: auto;
	}
	/* Jspreadsheet's theme variables, fed from the app's palette. */
	.grid {
		--border_color: var(--rule);
		--header_background: var(--bg-primary);
		--header_color: var(--text-muted);
		--header_background_highlighted: var(--accent-soft);
		--header_color_highlighted: var(--text-strong);
		--content_background: var(--bg-secondary);
		--content_color: var(--text-main);
		--content_background_highlighted: var(--bg-hover);
		--selection: var(--accent-soft);
		--border_color_highlighted: var(--accent);
		--cursor: var(--accent-soft);
		width: max-content;
		font: inherit;
	}
	.grid :global(.jss_worksheet) {
		font: inherit;
		font-variant-numeric: tabular-nums;
	}
	.grid :global(.jss_worksheet > tbody > tr > td) {
		color: var(--text-main);
	}
	.grid :global(.jss_worksheet .editor input),
	.grid :global(.jss_worksheet .editor textarea) {
		font: inherit;
		color: var(--text-main);
		background: var(--bg-secondary);
	}
	:global(html[data-touch]) .grid :global(.jss_worksheet > tbody > tr > td) {
		height: var(--tap);
	}
</style>
