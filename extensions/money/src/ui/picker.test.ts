import { describe, expect, it } from 'vitest';
import {
	filterPicker,
	findExactMatch,
	moveActiveIndex,
	resolveBlur,
	resolveEnter,
	type PickerItem
} from './picker';

const ITEMS: PickerItem[] = [
	{ id: 'c-groc', label: 'Groceries', group: 'category', boost: 8 },
	{ id: 'c-eat', label: 'Eating out', group: 'category', boost: 2 },
	{ id: 'c-cafe', label: 'Café', group: 'category', boost: 5 },
	{ id: 'a-cash', label: 'Cash', group: 'account', boost: 12 },
	{ id: 'a-card', label: 'Credit card', group: 'account', boost: 4 },
	{ id: 'a-bank', label: 'Bank', group: 'account', boost: 6 }
];

describe('filterPicker', () => {
	it('orders primaryGroup before secondary group by usage boost when query is empty', () => {
		const res = filterPicker('', ITEMS, { primaryGroup: 'category' });
		expect(res.matches.map((i) => i.id)).toEqual([
			'c-groc', // boost 8
			'c-cafe', // boost 5
			'c-eat', // boost 2
			'a-cash', // boost 12
			'a-bank', // boost 6
			'a-card' // boost 4
		]);
		expect(res.exact).toBeNull();
		expect(res.createLabel).toBeNull();
		expect(res.totalRows).toBe(6);
	});

	it('ranks across groups with fuzzy matching and adds Create row when not an exact match', () => {
		const res = filterPicker('gro', ITEMS, { primaryGroup: 'category' });
		expect(res.matches.map((i) => i.id)).toEqual(['c-groc']);
		expect(res.exact).toBeNull();
		expect(res.createLabel).toBe('gro');
		expect(res.totalRows).toBe(2);

		// Matching an account from a category-primary picker promotes the account to #1.
		const bank = filterPicker('bank', ITEMS, { primaryGroup: 'category' });
		expect(bank.matches.map((i) => i.id)).toEqual(['a-bank']);
		expect(bank.exact?.id).toBe('a-bank');
		expect(bank.createLabel).toBeNull();
		expect(bank.totalRows).toBe(1);
	});

	it('treats accent- and case-insensitive matches as exact and omits Create row', () => {
		expect(findExactMatch('cafe', ITEMS)?.id).toBe('c-cafe');
		const res = filterPicker('  CAFE  ', ITEMS);
		expect(res.exact?.id).toBe('c-cafe');
		expect(res.createLabel).toBeNull();
	});

	it('shows only the Create row when nothing matches and hides it when allowCreate is false', () => {
		const withCreate = filterPicker('Parking', ITEMS);
		expect(withCreate.matches).toEqual([]);
		expect(withCreate.createLabel).toBe('Parking');
		expect(withCreate.totalRows).toBe(1);

		const noCreate = filterPicker('Parking', ITEMS, { allowCreate: false });
		expect(noCreate.matches).toEqual([]);
		expect(noCreate.createLabel).toBeNull();
		expect(noCreate.totalRows).toBe(0);
	});
});

describe('resolveBlur', () => {
	it('selects the sole match on blur (Tab or click outside)', () => {
		expect(resolveBlur('gro', ITEMS, '')).toEqual({
			kind: 'select',
			item: ITEMS[0]
		});
	});

	it('marks invalid and preserves text when several matches exist with no exact match', () => {
		// "c" matches Café, Cash, Credit card (none exact).
		expect(resolveBlur('c', ITEMS, 'a-cash')).toEqual({
			kind: 'invalid',
			text: 'c'
		});
	});

	it('selects an exact match even when other items also match', () => {
		const extra: PickerItem[] = [
			{ id: 'a-cash', label: 'Cash', group: 'account' },
			{ id: 'a-cash-box', label: 'Cash Box', group: 'account' }
		];
		expect(resolveBlur('cash', extra, '')).toEqual({
			kind: 'select',
			item: extra[0]
		});
	});

	it('marks invalid when nothing matches', () => {
		expect(resolveBlur('Unknown', ITEMS, 'a-cash')).toEqual({
			kind: 'invalid',
			text: 'Unknown'
		});
	});

	it('keeps the previous value when blurred empty', () => {
		expect(resolveBlur('', ITEMS, 'a-cash')).toEqual({
			kind: 'keep',
			id: 'a-cash',
			text: 'Cash'
		});
		expect(resolveBlur('   ', ITEMS, '')).toEqual({
			kind: 'keep',
			id: '',
			text: ''
		});
	});
});

describe('resolveEnter and moveActiveIndex', () => {
	it('selects top match by default, highlighted item by index, or Create row at the end', () => {
		expect(resolveEnter('c', ITEMS, 0)).toEqual({
			kind: 'select',
			item: ITEMS[3] // Cash (prefix + highest boost 12)
		});
		// Highlighting the trailing Create row selects create.
		const filtered = filterPicker('c', ITEMS);
		expect(resolveEnter('c', ITEMS, filtered.matches.length)).toEqual({
			kind: 'create',
			label: 'c'
		});
		// When 0 matches exist, index 0 is the Create row.
		expect(resolveEnter('Coffee beans', ITEMS, 0)).toEqual({
			kind: 'create',
			label: 'Coffee beans'
		});
		expect(resolveEnter('Coffee beans', ITEMS, 0, { allowCreate: false })).toEqual({
			kind: 'noop'
		});
	});

	it('wraps active index cleanly across totalRows', () => {
		expect(moveActiveIndex(-1, 1, 3)).toBe(0);
		expect(moveActiveIndex(-1, -1, 3)).toBe(2);
		expect(moveActiveIndex(0, 1, 3)).toBe(1);
		expect(moveActiveIndex(2, 1, 3)).toBe(0);
		expect(moveActiveIndex(0, -1, 3)).toBe(2);
		expect(moveActiveIndex(0, 1, 0)).toBe(-1);
	});
});
