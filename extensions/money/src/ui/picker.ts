import { normalizeSearch, rank } from '../ledger/rank';

export type PickerItemGroup = 'account' | 'category';

export interface PickerItem {
	id: string;
	label: string;
	group: PickerItemGroup;
	/** Optional secondary tag (e.g. currency code or category kind). */
	meta?: string;
	/** Optional 90-day usage count for ranking boost. */
	boost?: number;
}

export interface FilterPickerOptions {
	/** When query is empty, items in this group appear before the other group. */
	primaryGroup?: PickerItemGroup;
	/** Whether to include the trailing `"Create '<text>'"` row when nothing matches exactly. */
	allowCreate?: boolean;
}

export interface PickerListResult {
	/** Ranked matching items. */
	matches: PickerItem[];
	/** Exact normalized label match, if one exists. */
	exact: PickerItem | null;
	/** Trimmed label for `"Create '<text>'"`, or `null` when hidden. */
	createLabel: string | null;
	/** Total navigable rows (`matches.length + (createLabel ? 1 : 0)`). */
	totalRows: number;
}

export type BlurResolution =
	| { kind: 'keep'; id: string; text: string }
	| { kind: 'select'; item: PickerItem }
	| { kind: 'invalid'; text: string };

export type EnterResolution =
	{ kind: 'select'; item: PickerItem } | { kind: 'create'; label: string } | { kind: 'noop' };

const getLabel = (item: PickerItem): string => item.label;
const getBoost = (item: PickerItem): number => item.boost ?? 0;

/** Find an item whose normalized label matches `query` exactly. */
export function findExactMatch(query: string, items: readonly PickerItem[]): PickerItem | null {
	const q = normalizeSearch(query);
	if (!q) return null;
	for (const item of items) {
		if (normalizeSearch(item.label) === q) return item;
	}
	return null;
}

/**
 * Filter and rank combobox items using `rank` (with usage boost) and compute
 * the trailing `"Create '<text>'"` row when nothing matches exactly.
 */
export function filterPicker(
	query: string,
	items: readonly PickerItem[],
	opts: FilterPickerOptions = {}
): PickerListResult {
	const trimmed = query.trim();
	const normalized = normalizeSearch(trimmed);
	const exact = normalized ? findExactMatch(trimmed, items) : null;

	let matches: PickerItem[];
	if (!normalized) {
		if (opts.primaryGroup) {
			const primary: PickerItem[] = [];
			const secondary: PickerItem[] = [];
			for (const item of items) {
				if (item.group === opts.primaryGroup) primary.push(item);
				else secondary.push(item);
			}
			matches = [
				...rank('', primary, getLabel, getBoost),
				...rank('', secondary, getLabel, getBoost)
			];
		} else {
			matches = rank('', items, getLabel, getBoost);
		}
	} else {
		matches = rank(trimmed, items, getLabel, getBoost);
	}

	const allowCreate = opts.allowCreate !== false;
	const createLabel = allowCreate && trimmed.length > 0 && exact === null ? trimmed : null;
	const totalRows = matches.length + (createLabel ? 1 : 0);

	return { matches, exact, createLabel, totalRows };
}

/**
 * Resolve combobox blur (clicking outside or pressing Tab):
 * - empty text keeps the previous selected value;
 * - one match selects it;
 * - an exact match among several matches selects the exact match;
 * - otherwise keeps the typed text and marks the field invalid.
 */
export function resolveBlur(
	query: string,
	items: readonly PickerItem[],
	currentId: string,
	opts: Omit<FilterPickerOptions, 'allowCreate'> = {}
): BlurResolution {
	const trimmed = query.trim();
	if (!trimmed) {
		const prev = items.find((i) => i.id === currentId);
		return { kind: 'keep', id: prev ? prev.id : '', text: prev ? prev.label : '' };
	}

	const { matches, exact } = filterPicker(trimmed, items, { ...opts, allowCreate: false });
	if (matches.length === 1) {
		return { kind: 'select', item: matches[0] };
	}
	if (exact !== null) {
		return { kind: 'select', item: exact };
	}
	return { kind: 'invalid', text: query };
}

/** Resolve Enter on the combobox list: select highlighted/top match or create row. */
export function resolveEnter(
	query: string,
	items: readonly PickerItem[],
	activeIndex: number,
	opts: FilterPickerOptions = {}
): EnterResolution {
	const res = filterPicker(query, items, opts);
	if (res.totalRows === 0) return { kind: 'noop' };

	const idx = activeIndex >= 0 && activeIndex < res.totalRows ? activeIndex : 0;
	if (idx < res.matches.length) {
		return { kind: 'select', item: res.matches[idx] };
	}
	if (res.createLabel !== null) {
		return { kind: 'create', label: res.createLabel };
	}
	return { kind: 'noop' };
}

/** Move the active listbox highlight by `delta` with wrap-around. */
export function moveActiveIndex(current: number, delta: 1 | -1, totalRows: number): number {
	if (totalRows <= 0) return -1;
	if (current < 0 || current >= totalRows) {
		return delta > 0 ? 0 : totalRows - 1;
	}
	return (((current + delta) % totalRows) + totalRows) % totalRows;
}
