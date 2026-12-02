import type { AppExtension } from '../extensions/registry';
import CsvGrid from './CsvGrid.svelte';

export { marpExtension } from './marp';

/**
 * `.csv` notes get a Grid tab (Jspreadsheet CE). The file stays CSV text;
 * formula cells (`=SUM(B2:B9)`) are kept and shown as text, never evaluated
 * (the engine needs eval, which the CSP forbids). Jspreadsheet and PapaParse
 * load only when the tab opens (`CsvGrid.svelte`).
 */
export const csvExtension: AppExtension = {
	id: 'office.csv',
	documentTypes: [{ id: 'csv', matches: (d) => d.id.toLowerCase().endsWith('.csv') }],
	tabs: [{ id: 'grid', label: 'Grid', documentTypes: ['csv'], component: CsvGrid }]
};
