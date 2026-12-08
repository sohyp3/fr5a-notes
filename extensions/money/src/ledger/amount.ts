export const DEFAULT_CURRENCY = 'USD';

/**
 * Decimal places (minor-unit exponent) for currencies that differ from the
 * default of 2. Lookups should go through `currencyDigits`.
 */
export const CURRENCY_DIGITS: Readonly<Record<string, number>> = {
	JPY: 0,
	KRW: 0,
	VND: 0,
	KWD: 3,
	BHD: 3,
	OMR: 3,
	JOD: 3,
	TND: 3
};

export interface FormatAmountOptions {
	/** When true, prefix positive non-zero amounts with `+`. */
	sign?: boolean;
	/** Optional BCP 47 locale override (defaults to the runtime locale). */
	locale?: string;
}

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const ZERO_BIGINT = BigInt(0);

const FORMATTER_CACHE = new Map<string, Intl.NumberFormat>();

/** Number of fractional decimal digits for a currency code (default 2). */
export function currencyDigits(currency: string): number {
	if (currency.length === 3) {
		const c0 = currency.charCodeAt(0);
		const c1 = currency.charCodeAt(1);
		const c2 = currency.charCodeAt(2);
		if (c0 >= 65 && c0 <= 90 && c1 >= 65 && c1 <= 90 && c2 >= 65 && c2 <= 90) {
			const d = CURRENCY_DIGITS[currency];
			return typeof d === 'number' ? d : 2;
		}
	}
	const code = normalizeCurrency(currency);
	return Object.prototype.hasOwnProperty.call(CURRENCY_DIGITS, code) ? CURRENCY_DIGITS[code] : 2;
}

function normalizeCurrency(currency: string): string {
	return currency.trim().toUpperCase() || DEFAULT_CURRENCY;
}

/**
 * Convert unsigned integer and fractional digit strings to integer minor units
 * using exact BigInt arithmetic (no floats). Returns null if there are too many
 * decimal places or if the value overflows `Number.MAX_SAFE_INTEGER`.
 */
function digitsToMinorBigInt(wholeStr: string, fracStr: string, digits: number): bigint | null {
	if (fracStr.length > digits) return null;
	const paddedFrac = fracStr.padEnd(digits, '0');
	const combined = (wholeStr || '0') + paddedFrac;
	const value = BigInt(combined);
	if (value > MAX_SAFE_BIGINT) return null;
	return value;
}

function normalizeInputChars(input: string): string {
	// Normalize Unicode minus, non-breaking spaces, and Arabic-Indic digits.
	let out = '';
	for (let i = 0; i < input.length; i++) {
		const code = input.charCodeAt(i);
		if (code === 0x2212) {
			out += '-';
		} else if (code === 0x00a0 || code === 0x202f || code === 0x2009) {
			out += ' ';
		} else if (code >= 0x0660 && code <= 0x0669) {
			out += String.fromCharCode(0x30 + (code - 0x0660));
		} else if (code >= 0x06f0 && code <= 0x06f9) {
			out += String.fromCharCode(0x30 + (code - 0x06f0));
		} else if (code === 0x066b) {
			out += '.';
		} else if (code === 0x066c) {
			out += ',';
		} else {
			out += input[i];
		}
	}
	return out;
}

const PLAIN_INT_RE = /^\d+$/;
const COMMA_THOUSANDS_RE = /^[1-9]\d{0,2}(?:,\d{3})+$/;
const SPACE_THOUSANDS_RE = /^[1-9]\d{0,2}(?: \d{3})+$/;

function parseUnsignedTerm(raw: string, digits: number): bigint | null {
	const token = raw.trim();
	if (!token) return null;

	const dotIndex = token.indexOf('.');
	if (dotIndex !== -1) {
		// Reject multiple dots.
		if (token.indexOf('.', dotIndex + 1) !== -1) return null;
		const wholePart = token.slice(0, dotIndex);
		const fracPart = token.slice(dotIndex + 1);
		if (!fracPart || !PLAIN_INT_RE.test(fracPart)) return null;

		let wholeDigits: string;
		if (wholePart === '') {
			wholeDigits = '0';
		} else if (PLAIN_INT_RE.test(wholePart)) {
			wholeDigits = wholePart;
		} else if (COMMA_THOUSANDS_RE.test(wholePart)) {
			wholeDigits = wholePart.replace(/,/g, '');
		} else if (SPACE_THOUSANDS_RE.test(wholePart)) {
			wholeDigits = wholePart.replace(/ /g, '');
		} else {
			return null;
		}
		return digitsToMinorBigInt(wholeDigits, fracPart, digits);
	}

	const commaIndex = token.indexOf(',');
	if (commaIndex !== -1) {
		const secondComma = token.indexOf(',', commaIndex + 1);
		if (secondComma !== -1) {
			// Multiple commas without a dot: must be thousands separators.
			if (!COMMA_THOUSANDS_RE.test(token)) return null;
			return digitsToMinorBigInt(token.replace(/,/g, ''), '', digits);
		}

		// Single comma without a dot: decimal separator when valid for the
		// currency, or thousands grouping (`1,234` in USD / `1,250` in JPY).
		const left = token.slice(0, commaIndex);
		const right = token.slice(commaIndex + 1);
		if (!right || !PLAIN_INT_RE.test(right)) return null;

		if (right.length <= digits) {
			let wholeDigits: string;
			if (left === '') {
				wholeDigits = '0';
			} else if (PLAIN_INT_RE.test(left)) {
				wholeDigits = left;
			} else if (SPACE_THOUSANDS_RE.test(left)) {
				wholeDigits = left.replace(/ /g, '');
			} else {
				return null;
			}
			return digitsToMinorBigInt(wholeDigits, right, digits);
		}

		if (digits < 3 && /^[1-9]\d{0,2}$/.test(left) && right.length === 3) {
			return digitsToMinorBigInt(left + right, '', digits);
		}
		return null;
	}

	if (PLAIN_INT_RE.test(token)) {
		return digitsToMinorBigInt(token, '', digits);
	}
	if (SPACE_THOUSANDS_RE.test(token)) {
		return digitsToMinorBigInt(token.replace(/ /g, ''), '', digits);
	}
	return null;
}

function parseAmountExpr(input: string, currency: string, allowNegative: boolean): number | null {
	const digits = currencyDigits(currency);
	const normalized = normalizeInputChars(input).trim();
	if (!normalized) return null;

	let pos = 0;
	let sign = 1;
	if (normalized[pos] === '-') {
		if (!allowNegative) return null;
		sign = -1;
		pos++;
		while (pos < normalized.length && normalized[pos] === ' ') pos++;
		if (pos >= normalized.length || normalized[pos] === '+' || normalized[pos] === '-') return null;
	} else if (normalized[pos] === '+') {
		pos++;
		while (pos < normalized.length && normalized[pos] === ' ') pos++;
		if (pos >= normalized.length || normalized[pos] === '+' || normalized[pos] === '-') return null;
	}

	let total = ZERO_BIGINT;

	while (pos <= normalized.length) {
		const start = pos;
		while (pos < normalized.length && normalized[pos] !== '+' && normalized[pos] !== '-') {
			pos++;
		}
		const termText = normalized.slice(start, pos);
		const value = parseUnsignedTerm(termText, digits);
		if (value === null) return null;

		total = sign > 0 ? total + value : total - value;
		if (total > MAX_SAFE_BIGINT || total < -MAX_SAFE_BIGINT) return null;

		if (pos >= normalized.length) break;
		const op = normalized[pos];
		sign = op === '+' ? 1 : -1;
		pos++;
		// An operator must be followed by a term, never end-of-string or another operator.
		while (pos < normalized.length && normalized[pos] === ' ') pos++;
		if (pos >= normalized.length || normalized[pos] === '+' || normalized[pos] === '-') return null;
	}

	if ((!allowNegative && total < ZERO_BIGINT) || total > MAX_SAFE_BIGINT) return null;
	if (total === ZERO_BIGINT) return 0;
	return Number(total);
}

/**
 * Parse a user-entered amount expression into non-negative integer minor units.
 *
 * Accepts plain numbers (`12`, `12.5`), comma decimals when no dot is present
 * (`12,50`), thousands separators (`1,234.50`, `1 234.50`), spaces, and simple
 * `+` / `-` sums (`12+3.5-1`) without `eval`. Refuses negative values, invalid
 * syntax, overflow, and more fractional digits than the currency allows.
 */
export function parseAmount(input: string, currency: string): number | null {
	return parseAmountExpr(input, currency, false);
}

/**
 * Like `parseAmount`, but allows a leading minus and a negative result (e.g. `-10 + 2` → `-800`).
 */
export function parseSignedAmountExpr(input: string, currency: string): number | null {
	return parseAmountExpr(input, currency, true);
}

/**
 * Convert integer minor units to canonical decimal text for log notes and CSV
 * (e.g. `4210, 'USD'` → `'42.10'`, `-1250, 'JPY'` → `'-1250'`).
 */
export function toDecimal(minor: number, currency: string): string {
	if (!Number.isSafeInteger(minor)) {
		throw new RangeError(`Expected safe integer minor units, got ${minor}`);
	}
	const digits = currencyDigits(currency);
	if (minor === 0) {
		return digits === 0 ? '0' : `0.${'0'.repeat(digits)}`;
	}
	const neg = minor < 0;
	const abs = Math.abs(minor);
	if (digits === 0) {
		return `${neg ? '-' : ''}${abs}`;
	}
	const str = String(abs).padStart(digits + 1, '0');
	const whole = str.slice(0, -digits);
	const frac = str.slice(-digits);
	return `${neg ? '-' : ''}${whole}.${frac}`;
}

const CANONICAL_DECIMAL_RE = /^([+-])?(?:(\d+)(?:\.(\d+))?|\.(\d+))$/;

/**
 * Parse a canonical signed decimal string (from log notes or CSV) into integer
 * minor units using exact integer math. Refuses commas, extra decimal places,
 * and non-numeric strings.
 */
export function fromDecimal(text: string, currency: string): number | null {
	const digits = currencyDigits(currency);
	let start = 0;
	let end = text.length;
	while (start < end && text.charCodeAt(start) <= 32) start++;
	while (end > start && text.charCodeAt(end - 1) <= 32) end--;
	if (start >= end) return null;

	let neg = false;
	const first = text.charCodeAt(start);
	if (first === 45) {
		neg = true;
		start++;
	} else if (first === 43) {
		start++;
	}
	if (start >= end) return null;

	// Fast integer-only path (<= 12 significant digits + <= 3 fractional digits fits well inside MAX_SAFE_INTEGER).
	let val = 0;
	let sigDigits = 0;
	let wholeCount = 0;
	let fracCount = 0;
	let sawDot = false;
	let overflowFast = false;

	for (let i = start; i < end; i++) {
		const code = text.charCodeAt(i);
		if (code === 46) {
			if (sawDot) return null;
			sawDot = true;
			continue;
		}
		if (code < 48 || code > 57) return null;
		const d = code - 48;
		if (sawDot) {
			fracCount++;
			if (fracCount > digits) return null;
		} else {
			wholeCount++;
		}
		if (val !== 0 || d !== 0) {
			sigDigits++;
			if (sigDigits > 12) {
				overflowFast = true;
				break;
			}
		}
		val = val * 10 + d;
	}

	if (!overflowFast) {
		if (wholeCount === 0 && fracCount === 0) return null;
		if (sawDot && fracCount === 0) return null;
		if (val === 0) return 0;
		const pad = digits - fracCount;
		if (pad === 1) val *= 10;
		else if (pad === 2) val *= 100;
		else if (pad === 3) val *= 1000;
		else if (pad > 3) val *= 10 ** pad;
		return neg ? -val : val;
	}

	// Exact BigInt fallback for very large values near Number.MAX_SAFE_INTEGER.
	const trimmed = text.slice(start - (neg || first === 43 ? 1 : 0), end);
	const match = CANONICAL_DECIMAL_RE.exec(trimmed);
	if (!match) return null;

	const whole = match[2] ?? '0';
	const frac = match[3] ?? match[4] ?? '';
	const abs = digitsToMinorBigInt(whole, frac, digits);
	if (abs === null) return null;
	if (abs === ZERO_BIGINT) return 0;
	return neg ? -Number(abs) : Number(abs);
}

function getFormatter(
	code: string,
	digits: number,
	signDisplay: 'auto' | 'exceptZero',
	locale: string | undefined,
	asCurrency: boolean
): Intl.NumberFormat | null {
	const key = `${asCurrency ? 'c' : 'd'}|${locale ?? ''}|${code}|${digits}|${signDisplay}`;
	const cached = FORMATTER_CACHE.get(key);
	if (cached) return cached;

	try {
		const options: Intl.NumberFormatOptions = asCurrency
			? {
					style: 'currency',
					currency: code,
					minimumFractionDigits: digits,
					maximumFractionDigits: digits,
					signDisplay
				}
			: {
					minimumFractionDigits: digits,
					maximumFractionDigits: digits,
					signDisplay
				};
		const nf = new Intl.NumberFormat(locale, options);
		FORMATTER_CACHE.set(key, nf);
		return nf;
	} catch {
		return null;
	}
}

/**
 * Format integer minor units for display via `Intl.NumberFormat` using the
 * currency's exact decimal digit count.
 */
export function formatAmount(
	minor: number,
	currency: string,
	opts: FormatAmountOptions = {}
): string {
	if (!Number.isSafeInteger(minor)) {
		throw new RangeError(`Expected safe integer minor units, got ${minor}`);
	}
	const safeMinor = minor === 0 ? 0 : minor;
	const code = normalizeCurrency(currency);
	const digits = currencyDigits(code);
	const signDisplay = opts.sign ? 'exceptZero' : 'auto';
	const numericValue = Number(toDecimal(safeMinor, code));

	const currencyFormatter = getFormatter(code, digits, signDisplay, opts.locale, true);
	if (currencyFormatter) {
		return currencyFormatter.format(numericValue);
	}

	const decimalFormatter = getFormatter(code, digits, signDisplay, opts.locale, false);
	if (decimalFormatter) {
		return `${decimalFormatter.format(numericValue)} ${code}`;
	}
	const prefix = opts.sign && safeMinor > 0 ? '+' : '';
	return `${prefix}${toDecimal(safeMinor, code)} ${code}`;
}
