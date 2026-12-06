import { describe, expect, it } from 'vitest';
import { rank } from './rank';

describe('rank', () => {
	it('orders exact > prefix > word-start / initials > substring > subsequence', () => {
		const items = [
			'Gas', // subsequence for "gs"
			'Eggs', // substring for "gs"
			'Grocery Store', // initials for "gs"
			'GS Card', // prefix for "gs"
			'GS', // exact for "gs"
			'Unrelated'
		];

		expect(rank('gs', items, (s) => s)).toEqual(['GS', 'GS Card', 'Grocery Store', 'Eggs', 'Gas']);
	});

	it('supports word-start matches across spaces and punctuation', () => {
		const items = ['Main Checking', 'Credit Card', 'Postcard', 'My-Card', 'Arcadia'];
		expect(rank('card', items, (s) => s)).toEqual([
			'Credit Card', // word-start
			'My-Card', // word-start (hyphen separator)
			'Postcard' // substring
		]);
		expect(rank('gro st', ['Big Store', 'Grocery Store', 'Groceries'], (s) => s)).toEqual([
			'Grocery Store'
		]);
		// Punctuation in query must not be dropped into a false word-start match.
		expect(rank('c++', ['Car', 'Learn C++'], (s) => s)).toEqual(['Learn C++']);
	});

	it('is case- and accent-insensitive via NFD normalization', () => {
		const items = ['Café', 'Cafe Express', 'Naïve Art', 'Über Eats'];
		expect(rank('cafe', items, (s) => s)).toEqual(['Café', 'Cafe Express']);
		expect(rank('CAFÉ', items, (s) => s)).toEqual(['Café', 'Cafe Express']);
		expect(rank('naive', items, (s) => s)).toEqual(['Naïve Art']);
		expect(rank('uber', items, (s) => s)).toEqual(['Über Eats']);
	});

	it('matches Arabic labels with diacritics, alef/teh-marbuta folding, and initials', () => {
		const items = ['بَقَالَة', 'سوبر ماركت', 'إيجار الشقة', 'قهوة', 'حساب بنكي'];
		expect(rank('بقاله', items, (s) => s)).toEqual(['بَقَالَة']);
		expect(rank('بقالة', items, (s) => s)).toEqual(['بَقَالَة']);
		expect(rank('ايجار', items, (s) => s)).toEqual(['إيجار الشقة']);
		expect(rank('ماركت', items, (s) => s)).toEqual(['سوبر ماركت']);
		expect(rank('سم', items, (s) => s)).toEqual(['سوبر ماركت']);
		expect(rank('بنك', items, (s) => s)).toEqual(['حساب بنكي']);
	});

	it('breaks ties by boost (usage) descending, then alphabetically', () => {
		const items = [
			{ name: 'Cash Wallet', uses: 2 },
			{ name: 'Cash Box', uses: 2 },
			{ name: 'Cash Reserve', uses: 9 },
			{ name: 'Cash', uses: 0 }
		];

		// Exact match ("Cash") beats prefix matches despite lower boost; prefix ties use boost then name.
		expect(
			rank(
				'cash',
				items,
				(i) => i.name,
				(i) => i.uses
			).map((i) => i.name)
		).toEqual(['Cash', 'Cash Reserve', 'Cash Box', 'Cash Wallet']);
	});

	it('returns all items sorted by boost then alphabetically when query is empty', () => {
		const items = [
			{ name: 'Rent', uses: 1 },
			{ name: 'Coffee', uses: 12 },
			{ name: 'Groceries', uses: 5 },
			{ name: 'Books', uses: 5 }
		];

		const inputCopy = [...items];
		const out = rank(
			'   ',
			items,
			(i) => i.name,
			(i) => i.uses
		);

		expect(out.map((i) => i.name)).toEqual(['Coffee', 'Books', 'Groceries', 'Rent']);
		// Input array must never be mutated.
		expect(items).toEqual(inputCopy);
	});
});
