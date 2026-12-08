import { describe, expect, it } from 'vitest';
import { openingFromInput, openingInput, parseSignedAmount, presetPreview } from './manage';

describe('signed amounts and opening balances', () => {
	it('parses an optional leading minus (ASCII or Unicode) and treats empty as zero', () => {
		expect(parseSignedAmount('', 'USD')).toBe(0);
		expect(parseSignedAmount('12.5', 'USD')).toBe(1250);
		expect(parseSignedAmount('-12.5', 'USD')).toBe(-1250);
		expect(parseSignedAmount('-10 + 2', 'USD')).toBe(-800);
		expect(parseSignedAmount('-10 - 5', 'USD')).toBe(-1500);
		expect(parseSignedAmount('−10', 'JPY')).toBe(-10);
		expect(parseSignedAmount('-0', 'USD')).toBe(0);
		expect(parseSignedAmount('abc', 'USD')).toBeNull();
		expect(parseSignedAmount('1.234', 'USD')).toBeNull();
	});

	it('stores what a liability owes as a negative opening and shows it back positive', () => {
		expect(openingFromInput('liability', '250', 'USD')).toBe('-250.00');
		expect(openingFromInput('asset', '250', 'USD')).toBe('250.00');
		expect(openingFromInput('asset', '-5', 'USD')).toBe('-5.00');
		expect(openingFromInput('liability', '', 'USD')).toBe('0.00');
		expect(openingFromInput('asset', 'x', 'USD')).toBeNull();
		expect(openingInput('liability', -25000, 'USD')).toBe('250.00');
		expect(openingInput('asset', 10000, 'USD')).toBe('100.00');
		expect(openingInput('liability', 0, 'KWD')).toBe('0.000');
	});
});

describe('presetPreview', () => {
	it('joins name, signed amount and the from → to route, skipping what is unset', () => {
		expect(
			presetPreview({
				name: 'Coffee',
				sign: '-',
				amount: '3.50',
				fromName: 'Cash',
				toName: 'Eating out'
			})
		).toBe('Coffee · −3.50 · Cash → Eating out');
		expect(presetPreview({ name: 'Pay', sign: '+', amount: '10.00' })).toBe('Pay · +10.00');
		expect(presetPreview({ name: '', sign: '-', toName: 'Fun' })).toBe('Untitled · … → Fun');
	});
});
