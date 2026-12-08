/** Common ISO 4217 codes offered in currency pickers; any 3 letters can still be typed. */
export const CURRENCIES = [
	'USD',
	'EUR',
	'GBP',
	'CAD',
	'AUD',
	'JPY',
	'CHF',
	'CNY',
	'INR',
	'BRL',
	'MXN',
	'SAR',
	'AED',
	'EGP',
	'KWD',
	'BHD',
	'KRW',
	'SGD',
	'HKD',
	'SEK',
	'NOK',
	'PLN',
	'TRY'
] as const;

const CODE_RE = /^[A-Z]{3}$/;

/** Upper-cased 3-letter code, or `null` when `text` isn't one. */
export function currencyCode(text: string): string | null {
	const code = text.trim().toUpperCase();
	return CODE_RE.test(code) ? code : null;
}
