import { describe, expect, it } from 'vitest';
import {
	CURRENCY_DIGITS,
	currencyDigits,
	formatAmount,
	fromDecimal,
	parseAmount,
	parseSignedAmountExpr,
	toDecimal
} from './amount';

describe('currencyDigits', () => {
	it('returns 0 for zero-decimal currencies and 3 for three-decimal currencies', () => {
		expect(CURRENCY_DIGITS.JPY).toBe(0);
		expect(CURRENCY_DIGITS.KRW).toBe(0);
		expect(CURRENCY_DIGITS.VND).toBe(0);
		expect(CURRENCY_DIGITS.KWD).toBe(3);
		expect(CURRENCY_DIGITS.BHD).toBe(3);
		expect(CURRENCY_DIGITS.OMR).toBe(3);
		expect(CURRENCY_DIGITS.JOD).toBe(3);
		expect(CURRENCY_DIGITS.TND).toBe(3);

		expect(currencyDigits('USD')).toBe(2);
		expect(currencyDigits('eur')).toBe(2);
		expect(currencyDigits('jpy')).toBe(0);
		expect(currencyDigits('kwd')).toBe(3);
		// Prototype properties must not leak into currency lookup.
		expect(currencyDigits('toString')).toBe(2);
	});
});

describe('parseAmount', () => {
	it('parses integers, decimals, comma decimals, thousands separators, and spaces', () => {
		expect(parseAmount('12', 'USD')).toBe(1200);
		expect(parseAmount('12.5', 'USD')).toBe(1250);
		expect(parseAmount('12.50', 'USD')).toBe(1250);
		expect(parseAmount('12,50', 'USD')).toBe(1250);
		expect(parseAmount('12,5', 'USD')).toBe(1250);
		expect(parseAmount('.5', 'USD')).toBe(50);
		expect(parseAmount(',5', 'USD')).toBe(50);
		expect(parseAmount('1,234.50', 'USD')).toBe(123450);
		expect(parseAmount('1,234,567.89', 'USD')).toBe(123456789);
		expect(parseAmount('1,234', 'USD')).toBe(123400);
		expect(parseAmount(' 1 234.50 ', 'USD')).toBe(123450);
		expect(parseAmount('1 234,50', 'USD')).toBe(123450);
		expect(parseAmount('0', 'USD')).toBe(0);
		expect(parseAmount('0.00', 'USD')).toBe(0);
		expect(parseAmount('+12.5', 'USD')).toBe(1250);
	});

	it('respects zero-decimal and three-decimal currencies', () => {
		expect(parseAmount('1250', 'JPY')).toBe(1250);
		expect(parseAmount('1,250', 'JPY')).toBe(1250);
		expect(parseAmount('12.5', 'JPY')).toBeNull();
		expect(parseAmount('12,5', 'JPY')).toBeNull();

		expect(parseAmount('12.345', 'KWD')).toBe(12345);
		expect(parseAmount('1,234', 'KWD')).toBe(1234);
		expect(parseAmount('12.3456', 'KWD')).toBeNull();
	});

	it('evaluates simple + and - sums without eval and avoids float error', () => {
		expect(parseAmount('12+3.5-1', 'USD')).toBe(1450);
		expect(parseAmount(' 12 + 3.5 - 1 ', 'USD')).toBe(1450);
		expect(parseAmount('0.1 + 0.2', 'USD')).toBe(30);
		expect(parseAmount('19.99 + 0.01', 'USD')).toBe(2000);
		expect(parseAmount('12,50 + 1,234.50 - 0.25', 'USD')).toBe(124675);
		expect(parseAmount('10 - 15 + 20', 'USD')).toBe(1500);
		expect(parseAmount('5 - 5', 'USD')).toBe(0);
		expect(parseAmount('12 − 3.5', 'USD')).toBe(850);
	});

	it('supports Arabic-Indic digits', () => {
		expect(parseAmount('١٢.٥٠', 'USD')).toBe(1250);
		expect(parseAmount('١٠ + ٢.٥', 'USD')).toBe(1250);
	});

	it('refuses negatives, non-numbers, bad syntax, overflow, and extra decimals', () => {
		expect(parseAmount('', 'USD')).toBeNull();
		expect(parseAmount('   ', 'USD')).toBeNull();
		expect(parseAmount('-5', 'USD')).toBeNull();
		expect(parseAmount('−5', 'USD')).toBeNull();
		expect(parseAmount('3 - 5', 'USD')).toBeNull();
		expect(parseAmount('12.345', 'USD')).toBeNull();
		expect(parseAmount('0,123', 'USD')).toBeNull();
		expect(parseAmount('12,3456', 'USD')).toBeNull();
		expect(parseAmount('abc', 'USD')).toBeNull();
		expect(parseAmount('12 * 3', 'USD')).toBeNull();
		expect(parseAmount('12 + ', 'USD')).toBeNull();
		expect(parseAmount('12 + -3', 'USD')).toBeNull();
		expect(parseAmount('++12', 'USD')).toBeNull();
		expect(parseAmount('12.', 'USD')).toBeNull();
		expect(parseAmount('12,', 'USD')).toBeNull();
		expect(parseAmount('12..5', 'USD')).toBeNull();
		expect(parseAmount('12 34', 'USD')).toBeNull();
		expect(parseAmount('1,23.50', 'USD')).toBeNull();
		expect(parseAmount('1.234,50', 'USD')).toBeNull();
		expect(parseAmount('99999999999999999999', 'USD')).toBeNull();
	});
});

describe('toDecimal and fromDecimal', () => {
	it('round-trips positive, negative, and zero minor units across precisions', () => {
		const cases: [number, string, string][] = [
			[0, 'USD', '0.00'],
			[5, 'USD', '0.05'],
			[4210, 'USD', '42.10'],
			[-4210, 'USD', '-42.10'],
			[1999, 'USD', '19.99'],
			[0, 'JPY', '0'],
			[1250, 'JPY', '1250'],
			[-1250, 'JPY', '-1250'],
			[5, 'KWD', '0.005'],
			[12345, 'KWD', '12.345'],
			[-12345, 'KWD', '-12.345']
		];

		for (const [minor, currency, decimal] of cases) {
			expect(toDecimal(minor, currency)).toBe(decimal);
			expect(fromDecimal(decimal, currency)).toBe(minor);
		}
	});

	it('handles normalizations and rejects invalid canonical decimal strings', () => {
		expect(toDecimal(-0, 'USD')).toBe('0.00');
		expect(fromDecimal('-0.00', 'USD')).toBe(0);
		expect(Object.is(fromDecimal('-0.00', 'USD'), 0)).toBe(true);
		expect(fromDecimal('+12.5', 'USD')).toBe(1250);
		expect(fromDecimal('12', 'USD')).toBe(1200);

		expect(fromDecimal('', 'USD')).toBeNull();
		expect(fromDecimal('12,50', 'USD')).toBeNull();
		expect(fromDecimal('12.345', 'USD')).toBeNull();
		expect(fromDecimal('12.5', 'JPY')).toBeNull();
		expect(fromDecimal('12.', 'USD')).toBeNull();
		expect(fromDecimal('abc', 'USD')).toBeNull();
		expect(fromDecimal('99999999999999999999', 'USD')).toBeNull();
		// Exact MAX_SAFE_INTEGER boundary and leading zeros use the BigInt fallback accurately.
		expect(fromDecimal('90071992547409.91', 'USD')).toBe(Number.MAX_SAFE_INTEGER);
		expect(fromDecimal('90071992547409.92', 'USD')).toBeNull();
		expect(fromDecimal('0000000000000001.50', 'USD')).toBe(150);
		expect(fromDecimal(' .5 ', 'USD')).toBe(50);
	});

	it('throws RangeError if toDecimal receives non-integer floats', () => {
		expect(() => toDecimal(12.5, 'USD')).toThrow(RangeError);
		expect(() => toDecimal(Number.NaN, 'USD')).toThrow(RangeError);
	});
});

describe('formatAmount', () => {
	it('formats amounts with Intl.NumberFormat and currency digits', () => {
		expect(formatAmount(-4210, 'USD', { locale: 'en-US' })).toBe('-$42.10');
		expect(formatAmount(300, 'EUR', { locale: 'en-US' })).toBe('€3.00');
		expect(formatAmount(1250, 'JPY', { locale: 'en-US' })).toBe('¥1,250');
		expect(formatAmount(1250, 'KWD', { locale: 'en-US' })).toMatch(/1\.250/);
		expect(formatAmount(0, 'USD', { locale: 'en-US' })).toBe('$0.00');
		expect(formatAmount(-0, 'USD', { locale: 'en-US' })).toBe('$0.00');
	});

	it('formats explicit signs when sign option is true', () => {
		expect(formatAmount(300, 'USD', { sign: true, locale: 'en-US' })).toBe('+$3.00');
		expect(formatAmount(-4210, 'USD', { sign: true, locale: 'en-US' })).toBe('-$42.10');
		expect(formatAmount(0, 'USD', { sign: true, locale: 'en-US' })).toBe('$0.00');
	});

	it('falls back cleanly for non-ISO currency codes', () => {
		expect(formatAmount(125000, 'USDT', { locale: 'en-US' })).toBe('1,250.00 USDT');
		expect(formatAmount(125000, 'USDT', { sign: true, locale: 'en-US' })).toBe('+1,250.00 USDT');
	});

	it('works with default options and rejects floats', () => {
		expect(formatAmount(4210, 'USD')).toMatch(/42\.10/);
		expect(formatAmount(-4210, 'USD')).toMatch(/-/);
		expect(() => formatAmount(1.5, 'USD')).toThrow(RangeError);
	});
});

describe('parseSignedAmountExpr', () => {
	it('evaluates leading minus per first term rather than negating the entire sum', () => {
		expect(parseSignedAmountExpr('-10 + 2', 'USD')).toBe(-800);
		expect(parseSignedAmountExpr('-10 - 5', 'USD')).toBe(-1500);
		expect(parseSignedAmountExpr('−12.50', 'USD')).toBe(-1250);
		expect(parseSignedAmountExpr('5 - 8', 'USD')).toBe(-300);
		expect(parseSignedAmountExpr('-0', 'USD')).toBe(0);
		expect(parseSignedAmountExpr('--5', 'USD')).toBeNull();
	});
});
