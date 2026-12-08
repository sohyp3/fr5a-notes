/**
 * CSV export / import logic for Money, pure (no DOM, no PapaParse): rows are `string[][]`
 * already split by `csv.js`. Amounts are integer minor units throughout.
 */
import { currencyDigits, fromDecimal, toDecimal } from '../ledger/amount';
import { isValidDate, type AccountData, type CategoryData, type TxData } from '../ledger/ops';
import { amountCurrency, txData } from '../ui/txCells';
import {
	txKind,
	validateTx,
	type Account,
	type Category,
	type Ledger,
	type Tx,
	type TxKind
} from '../ledger/state';

// --- export -------------------------------------------------------------------

/** Header of Money's own CSV export (and what makes a file re-importable as ours). */
export const EXPORT_HEADER = [
	'date',
	'type',
	'amount',
	'currency',
	'from',
	'to',
	'note',
	'id',
	'to_amount'
] as const;

function refName(ledger: Ledger, id: string): string {
	return ledger.accounts.get(id)?.name ?? ledger.categories.get(id)?.name ?? id;
}

/** Export rows (header first) for `txs`, oldest first. Names, not ids, for from / to. */
export function exportRows(ledger: Ledger, txs: readonly Tx[]): string[][] {
	const sorted = [...txs].sort((a, b) =>
		a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0
	);
	const rows: string[][] = [[...EXPORT_HEADER]];
	for (const tx of sorted) {
		const cur = amountCurrency(ledger, tx);
		const toCur = ledger.accounts.get(tx.to)?.currency ?? cur;
		rows.push([
			tx.date,
			txKind(ledger, tx),
			toDecimal(tx.amount, cur),
			cur,
			refName(ledger, tx.from),
			refName(ledger, tx.to),
			tx.note ?? '',
			tx.id,
			tx.toAmount !== undefined ? toDecimal(tx.toAmount, toCur) : ''
		]);
	}
	return rows;
}

function quoteCell(cell: string): string {
	// Quote separators, quotes, line breaks and edge spaces (spreadsheets trim those).
	if (/[",\r\n]/.test(cell) || cell !== cell.trim()) return `"${cell.replace(/"/g, '""')}"`;
	return cell;
}

/** Serialize rows as RFC 4180 CSV (comma, CRLF, trailing newline). */
export function toCsv(rows: readonly (readonly string[])[]): string {
	return rows.map((r) => r.map(quoteCell).join(',')).join('\r\n') + '\r\n';
}

/** `money-<book>-<YYYY-MM-DD>.csv`, with characters file systems refuse replaced. */
export function exportFileName(book: string, today: string): string {
	const safe =
		book
			.trim()
			.replace(/[/\\?%*:|"<>\s]+/g, '-')
			.replace(/^-+|-+$/g, '') || 'book';
	return `money-${safe}-${today}.csv`;
}

// --- shared helpers -------------------------------------------------------------

/** Lower-cased, trimmed, inner whitespace collapsed (for names and notes). */
export function normText(text: string): string {
	return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** True when the first row is exactly our export header (a BOM and case are forgiven). */
export function isOwnExport(rows: readonly (readonly string[])[]): boolean {
	const head = rows[0];
	if (!head || head.length < EXPORT_HEADER.length) return false;
	const cells = head.map((c, i) => (i === 0 ? c.replace(/^\uFEFF/, '') : c).trim().toLowerCase());
	if (cells.slice(EXPORT_HEADER.length).some((c) => c !== '')) return false;
	return EXPORT_HEADER.every((h, i) => cells[i] === h);
}

function isBlankRow(row: readonly string[]): boolean {
	return row.every((c) => c.trim() === '');
}

/** A new account or category the import has to create; `key` stands in for its id. */
export type ImportCreate =
	| { key: string; kind: 'account'; data: AccountData }
	| { key: string; kind: 'category'; data: CategoryData };

export interface ImportTx {
	/** Existing or kept id (our own export: upsert); absent = a new transaction. */
	id?: string;
	/** `from` / `to` may name an `ImportCreate.key`. */
	data: TxData;
}

/** Placeholder ref prefix for entities an import creates (never a real id: those carry `-`). */
export const NEW_REF = 'new:';

/** A copy of `ledger` with the planned creates added, so `validateTx` accepts their keys. */
function withCreates(ledger: Ledger, creates: readonly ImportCreate[]): Ledger {
	if (creates.length === 0) return ledger;
	const accounts = new Map(ledger.accounts);
	const categories = new Map(ledger.categories);
	for (const c of creates) {
		if (c.kind === 'account') {
			const acc: Account = {
				id: c.key,
				name: c.data.name,
				kind: c.data.kind,
				currency: c.data.currency,
				opening: 0,
				archived: false,
				ts: ''
			};
			accounts.set(c.key, acc);
		} else {
			const cat: Category = {
				id: c.key,
				name: c.data.name,
				kind: c.data.kind,
				archived: false,
				ts: ''
			};
			categories.set(c.key, cat);
		}
	}
	return { ...ledger, accounts, categories };
}

// --- our own export back in ---------------------------------------------------------

const TYPES: readonly TxKind[] = ['expense', 'income', 'transfer'];
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const CODE_RE = /^[A-Z]{3}$/;

export interface ImportError {
	/** 1-based line in the file. */
	line: number;
	error: string;
}

export interface OwnPlan {
	creates: ImportCreate[];
	txs: ImportTx[];
	/** Rows whose id already holds exactly that transaction. */
	unchanged: number;
	/** Rows that update an existing id. */
	updates: number;
	errors: ImportError[];
}

function findByName<T extends { name: string }>(map: Map<string, T>, name: string): string | null {
	const n = normText(name);
	for (const [id, item] of map) if (normText(item.name) === n) return id;
	return null;
}

/**
 * Plan the import of a file in our own export format: upsert by `id`, names resolve to
 * accounts / categories (case-insensitive), unknown names become `creates`.
 */
export function planOwnImport(ledger: Ledger, rows: readonly (readonly string[])[]): OwnPlan {
	const creates: ImportCreate[] = [];
	const createdBy = new Map<string, string>();
	const txs: ImportTx[] = [];
	const errors: ImportError[] = [];
	let unchanged = 0;
	let updates = 0;
	const seenIds = new Set<string>();

	const ref = (
		name: string,
		account: boolean,
		currency: string,
		catKind: 'expense' | 'income'
	): string => {
		const found = account ? findByName(ledger.accounts, name) : findByName(ledger.categories, name);
		if (found) return found;
		const kind = account ? 'account' : 'category';
		const mapKey = `${kind}:${normText(name)}`;
		const known = createdBy.get(mapKey);
		if (known) return known;
		const key = `${NEW_REF}${kind}:${creates.length}`;
		createdBy.set(mapKey, key);
		const clean = name.trim().replace(/\s+/g, ' ');
		if (account) {
			creates.push({
				key,
				kind: 'account',
				data: { name: clean, kind: 'asset', currency, opening: toDecimal(0, currency) }
			});
		} else {
			creates.push({ key, kind: 'category', data: { name: clean, kind: catKind } });
		}
		return key;
	};

	for (let i = 1; i < rows.length; i++) {
		const row = rows[i];
		const line = i + 1;
		if (isBlankRow(row)) continue;
		const cell = (k: number) => (row[k] ?? '').trim();
		const [date, typeText, amountText, curText, fromName, toName] = [0, 1, 2, 3, 4, 5].map(cell);
		const note = (row[6] ?? '').trim();
		const id = cell(7);
		const toAmountText = cell(8);
		const type = typeText.toLowerCase() as TxKind;

		if (!isValidDate(date)) {
			errors.push({ line, error: 'Use a date like 2026-01-31' });
			continue;
		}
		if (!TYPES.includes(type)) {
			errors.push({ line, error: `Unknown type “${typeText}”` });
			continue;
		}
		const currency = curText.toUpperCase() || ledger.book.currency;
		if (!CODE_RE.test(currency)) {
			errors.push({ line, error: `Unknown currency “${curText}”` });
			continue;
		}
		if (!fromName || !toName) {
			errors.push({ line, error: 'From and To are required' });
			continue;
		}
		if (id && !ID_RE.test(id)) {
			errors.push({ line, error: `Bad id “${id}”` });
			continue;
		}
		if (id && seenIds.has(id)) {
			errors.push({ line, error: `Id “${id}” appears twice` });
			continue;
		}

		const fromIsAccount = type !== 'income';
		const toIsAccount = type !== 'expense';
		const catKind = type === 'income' ? 'income' : 'expense';
		const createsBefore = creates.length;
		const from = ref(fromName, fromIsAccount, currency, catKind);
		const to = ref(toName, toIsAccount, currency, catKind);

		const view = withCreates(ledger, creates);
		const fromCur = fromIsAccount ? (view.accounts.get(from)?.currency ?? currency) : null;
		const toCur = toIsAccount ? (view.accounts.get(to)?.currency ?? currency) : null;
		const expectedCur = fromCur ?? toCur ?? currency;
		const rollback = (msg: string) => {
			creates.splice(createsBefore);
			for (const [k, v] of [...createdBy]) {
				if (!creates.some((c) => c.key === v)) createdBy.delete(k);
			}
			errors.push({ line, error: msg });
		};
		if (expectedCur !== currency) {
			const accName = fromCur !== null ? fromName : toName;
			rollback(`Account “${accName}” uses ${expectedCur}, not ${currency}`);
			continue;
		}
		const amount = fromDecimal(amountText, expectedCur);
		const cross = fromIsAccount && toIsAccount && toCur !== null && toCur !== expectedCur;
		const toAmount = cross && toAmountText ? fromDecimal(toAmountText, toCur) : null;
		const problem = validateTx(view, {
			date,
			amount: amount !== null && amount > 0 ? amount : null,
			from,
			to,
			...(cross ? { toAmount } : {})
		});
		if (problem) {
			rollback(problem);
			continue;
		}

		const data: TxData = { date, amount: toDecimal(amount!, expectedCur), from, to };
		if (cross && toAmount !== null) data.toAmount = toDecimal(toAmount, toCur!);
		if (note) data.note = note;
		const existing = id ? ledger.txs.get(id) : undefined;
		if (existing?.recon !== undefined) data.recon = existing.recon;
		if (id) seenIds.add(id);

		if (existing) {
			// Same field order as `txData`, so equal text means an equal transaction.
			if (JSON.stringify(txData(ledger, existing)) === JSON.stringify(data)) {
				unchanged++;
				continue;
			}
			updates++;
		}
		txs.push(id ? { id, data } : { data });
	}

	return { creates, txs, unchanged, updates, errors };
}

// --- bank CSVs ------------------------------------------------------------------------

export type DateFormat = 'YYYY-MM-DD' | 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'DD.MM.YYYY';
export const DATE_FORMATS: readonly DateFormat[] = [
	'YYYY-MM-DD',
	'DD/MM/YYYY',
	'MM/DD/YYYY',
	'DD.MM.YYYY'
];

function pad2(n: number): string {
	return String(n).padStart(2, '0');
}

function fullYear(y: string): number {
	const n = Number(y);
	return y.length === 2 ? 2000 + n : n;
}

/** Parse a bank date in `format` to `YYYY-MM-DD` (a trailing time is ignored), else null. */
export function parseDate(text: string, format: DateFormat): string | null {
	const t = text.trim().split(/[\sT]/)[0] ?? '';
	let y: number;
	let m: number;
	let d: number;
	let match: RegExpExecArray | null;
	switch (format) {
		case 'YYYY-MM-DD':
			match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t);
			if (!match) return null;
			[y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
			break;
		case 'DD/MM/YYYY':
		case 'MM/DD/YYYY':
			match = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})$/.exec(t);
			if (!match) return null;
			y = fullYear(match[3]);
			[d, m] =
				format === 'DD/MM/YYYY'
					? [Number(match[1]), Number(match[2])]
					: [Number(match[2]), Number(match[1])];
			break;
		case 'DD.MM.YYYY':
			match = /^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})$/.exec(t);
			if (!match) return null;
			[d, m, y] = [Number(match[1]), Number(match[2]), fullYear(match[3])];
			break;
	}
	const iso = `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
	return isValidDate(iso) ? iso : null;
}

/**
 * Formats that read the most non-empty samples (a stray footer row doesn't spoil it);
 * one = detected, several = ambiguous, none = unknown.
 */
export function detectDateFormats(samples: readonly string[]): DateFormat[] {
	const filled = samples.map((s) => s.trim()).filter(Boolean);
	const counts = DATE_FORMATS.map((f) => filled.filter((s) => parseDate(s, f) !== null).length);
	const best = Math.max(0, ...counts);
	return best === 0 ? [] : DATE_FORMATS.filter((_, i) => counts[i] === best);
}

const CURRENCY_SYM_RE = /(?:[A-Z]{1,3}\$|[$€£¥₹₩₪₫₱฿₽₺₴₦₲₵₡₭₮]|(?:Rs|Fr|kr)\.?|zł|RM|Rp)/;
const LEAD_CURRENCY_RE = new RegExp(
	`^(?:${CURRENCY_SYM_RE.source}(?=[\\s\\u00a0\\u202f+\\-−\\d.,])|[A-Z]{3}[\\s\\u00a0\\u202f]+(?=[+\\-−\\d.,]))`
);
const TRAIL_CURRENCY_RE = new RegExp(
	`(?:(?:[\\s\\u00a0\\u202f]+|(?<=[\\d.,]))${CURRENCY_SYM_RE.source}|[\\s\\u00a0\\u202f]+[A-Z]{3})$`
);
const GROUPED_SPACE_RE = /^\d{1,3}(?:[\s\u00a0\u202f']\d{3})+(?:[.,]\d+)?$/;
const PLAIN_NUM_RE = /^(?:\d+(?:[.,]\d+)*|[.,]\d+)$/;
const THOUSANDS_DOT_RE = /^[1-9]\d{0,2}(?:\.\d{3})+$/;
const THOUSANDS_COMMA_RE = /^[1-9]\d{0,2}(?:,\d{3})+$/;

/**
 * Parse a bank amount into signed minor units: `-12.50`, `12,50`, `1,234.56`, `1.234,56`,
 * `1 234,56`, `(12.50)`, `12.50-`, currency symbols and codes. Null when it isn't a number
 * or has more decimals than the currency.
 */
export function parseBankAmount(text: string, currency: string): number | null {
	let t = text.trim();
	if (!t) return null;
	let neg = false;
	if (/^\(.*\)$/.test(t)) {
		neg = true;
		t = t.slice(1, -1).trim();
	}
	// Strip at most one leading/trailing sign and one leading/trailing currency marker.
	const stripSign = () => {
		if (/^[-−]/.test(t)) {
			neg = !neg;
			t = t.slice(1).trim();
			return true;
		}
		if (/^\+/.test(t)) {
			t = t.slice(1).trim();
			return true;
		}
		return false;
	};
	const hadLeadSign = stripSign();
	if (LEAD_CURRENCY_RE.test(t)) {
		t = t.replace(LEAD_CURRENCY_RE, '').trim();
		if (!hadLeadSign) stripSign();
	}
	let hadTrailSign = false;
	if (/[-−]$/.test(t)) {
		neg = !neg;
		t = t.slice(0, -1).trim();
		hadTrailSign = true;
	} else if (/\+$/.test(t)) {
		t = t.slice(0, -1).trim();
		hadTrailSign = true;
	}
	if (TRAIL_CURRENCY_RE.test(t)) {
		t = t.replace(TRAIL_CURRENCY_RE, '').trim();
		if (!hadTrailSign && /[-−]$/.test(t)) {
			neg = !neg;
			t = t.slice(0, -1).trim();
		}
	}
	if (GROUPED_SPACE_RE.test(t)) {
		t = t.replace(/[\s\u00a0\u202f']/g, '');
	} else if (!PLAIN_NUM_RE.test(t)) {
		return null;
	}

	const digits = currencyDigits(currency);
	const lastDot = t.lastIndexOf('.');
	const lastComma = t.lastIndexOf(',');
	let decimal: '.' | ',' | null = null;
	if (lastDot !== -1 && lastComma !== -1) {
		decimal = lastDot > lastComma ? '.' : ',';
		const intPart = t.slice(0, decimal === '.' ? lastDot : lastComma);
		const thRe = decimal === '.' ? THOUSANDS_COMMA_RE : THOUSANDS_DOT_RE;
		if (!thRe.test(intPart)) return null;
	} else if (lastDot !== -1 || lastComma !== -1) {
		const sep = lastDot !== -1 ? '.' : ',';
		const parts = t.split(sep);
		if (parts.length > 2) {
			const thRe = sep === '.' ? THOUSANDS_DOT_RE : THOUSANDS_COMMA_RE;
			if (!thRe.test(t)) return null;
			decimal = null;
		} else {
			const [left, right] = parts;
			const isThousands = right.length === 3 && digits < 3 && /^[1-9]\d{0,2}$/.test(left);
			decimal = isThousands ? null : sep;
		}
	}
	const thousands = decimal === '.' ? ',' : decimal === ',' ? '.' : null;
	let clean = t;
	if (thousands) clean = clean.split(thousands).join('');
	if (decimal === null) clean = clean.replace(/[.,]/g, '');
	else if (decimal === ',') clean = clean.replace(',', '.');
	if (!/^\d*\.?\d*$/.test(clean) || clean === '.') return null;
	// Trailing zeros past the currency's digits are harmless (`0.500` USD).
	const dot = clean.indexOf('.');
	if (dot !== -1) {
		let frac = clean.slice(dot + 1);
		while (frac.length > digits && frac.endsWith('0')) frac = frac.slice(0, -1);
		clean = frac ? `${clean.slice(0, dot)}.${frac}` : clean.slice(0, dot) || '0';
	}
	const minor = fromDecimal(clean.startsWith('.') ? `0${clean}` : clean, currency);
	if (minor === null) return null;
	return neg && minor !== 0 ? -minor : minor;
}

/** Where a bank CSV keeps each field. Column indexes are 0-based; `note: -1` = none. */
export interface BankMapping {
	/** Rows before the data (titles, account info) to ignore. */
	skip: number;
	/** The first row after `skip` names the columns. */
	header: boolean;
	date: number;
	dateFormat: DateFormat;
	amountMode: 'signed' | 'split';
	/** Signed amount column (`amountMode: 'signed'`). */
	amount: number;
	/** Money out / money in columns (`amountMode: 'split'`). */
	debit: number;
	credit: number;
	note: number;
}

function findCol(header: readonly string[], re: RegExp, not = -1): number {
	return header.findIndex((h, i) => i !== not && re.test(h.trim()));
}

/** The data rows of a bank file under `mapping` (after skipped rows and the header). */
export function dataRows(
	rows: readonly (readonly string[])[],
	mapping: Pick<BankMapping, 'skip' | 'header'>
): (readonly string[])[] {
	return rows.slice(mapping.skip + (mapping.header ? 1 : 0)).filter((r) => !isBlankRow(r));
}

/** Column labels under `mapping`: header names, else `Column N`. */
export function columnNames(
	rows: readonly (readonly string[])[],
	mapping: Pick<BankMapping, 'skip' | 'header'>
): string[] {
	const head = mapping.header ? (rows[mapping.skip] ?? []) : [];
	const width = Math.max(0, ...rows.slice(mapping.skip, mapping.skip + 50).map((r) => r.length));
	return Array.from({ length: width }, (_, i) => {
		const name = (head[i] ?? '').replace(/^\uFEFF/, '').trim();
		return name || `Column ${i + 1}`;
	});
}

/** A first guess at the mapping from header names and sample values. */
export function guessMapping(rows: readonly (readonly string[])[], skip = 0): BankMapping {
	const first = rows[skip] ?? [];
	const header =
		first.length > 0 &&
		first.every((c) => parseBankAmount(c, 'USD') === null && detectDateFormats([c]).length === 0);
	const names = header ? first.map((c) => c.replace(/^\uFEFF/, '').toLowerCase()) : [];
	const data = dataRows(rows, { skip, header }).slice(0, 50);
	const width = Math.max(0, ...data.map((r) => r.length), first.length);
	const cols = Array.from({ length: width }, (_, i) => i);

	const dateHeadRe = /date|datum|fecha|posted|booking|valuta/i;
	let date = findCol(names, dateHeadRe);
	if (date === -1)
		date = cols.find((i) => detectDateFormats(data.map((r) => r[i] ?? '')).length > 0) ?? 0;
	const formats = detectDateFormats(data.map((r) => r[date] ?? ''));

	const debit = findCol(names, /debit|withdraw|paid out|money out|outflow|\bout\b|soll|charge/i);
	const credit = findCol(names, /credit|deposit|paid in|money in|inflow|\bin\b|haben/i, debit);
	let note = findCol(
		names,
		/desc|memo|narrat|payee|details|reference|text|verwendung|concept|libell|name/i
	);
	let amount = names.findIndex(
		(h, i) =>
			i !== date &&
			!dateHeadRe.test(h.trim()) &&
			/amount|betrag|importe|montant|value|sum/i.test(h.trim())
	);
	const split = amount === -1 && debit !== -1 && credit !== -1;
	if (amount === -1 && !split) {
		amount =
			cols.find(
				(i) =>
					i !== date &&
					i !== note &&
					data.some((r) => (r[i] ?? '').trim() !== '') &&
					detectDateFormats(data.map((r) => r[i] ?? '')).length === 0 &&
					data.every((r) => !(r[i] ?? '').trim() || parseBankAmount(r[i], 'USD') !== null)
			) ?? Math.min(1, Math.max(0, width - 1));
	}
	if (note === -1) {
		note =
			cols.find(
				(i) =>
					i !== date &&
					i !== amount &&
					data.some((r) => (r[i] ?? '').trim() && parseBankAmount(r[i], 'USD') === null)
			) ?? -1;
	}
	return {
		skip,
		header,
		date,
		dateFormat: formats[0] ?? 'YYYY-MM-DD',
		amountMode: split ? 'split' : 'signed',
		amount: split ? -1 : amount,
		debit,
		credit,
		note
	};
}

/** A stored mapping if it still fits a file with `width` columns, else null. */
export function cleanMapping(raw: unknown, width: number): BankMapping | null {
	if (typeof raw !== 'object' || raw === null) return null;
	const m = raw as BankMapping;
	const split = m.amountMode === 'split';
	const cols = split ? [m.date, m.debit, m.credit] : [m.date, m.amount];
	const ok =
		(split || m.amountMode === 'signed') &&
		typeof m.header === 'boolean' &&
		DATE_FORMATS.includes(m.dateFormat) &&
		[...cols, m.skip, m.note + 1].every((n) => Number.isInteger(n) && n >= 0) &&
		[...cols, m.note].every((n) => n < width);
	return ok
		? {
				skip: m.skip,
				header: m.header,
				date: m.date,
				dateFormat: m.dateFormat,
				amountMode: m.amountMode,
				amount: split ? -1 : m.amount,
				debit: split ? m.debit : -1,
				credit: split ? m.credit : -1,
				note: m.note
			}
		: null;
}

/** Signed amount of one row: the signed column, or credit − debit (either side's sign ignored). */
export function rowAmount(
	row: readonly string[],
	mapping: BankMapping,
	currency: string
): number | null {
	if (mapping.amountMode === 'signed') return parseBankAmount(row[mapping.amount] ?? '', currency);
	const debitText = (row[mapping.debit] ?? '').trim();
	const creditText = (row[mapping.credit] ?? '').trim();
	const debit = debitText ? parseBankAmount(debitText, currency) : 0;
	const credit = creditText ? parseBankAmount(creditText, currency) : 0;
	if (debit === null || credit === null || (!debitText && !creditText)) return null;
	return Math.abs(credit) - Math.abs(debit);
}

/** Signed effect of `tx` on `account` (in its currency), or null when it doesn't touch it. */
function signedOn(tx: Tx, account: string): number | null {
	if (tx.from === account) return -tx.amount;
	if (tx.to === account) return tx.toAmount ?? tx.amount;
	return null;
}

function dupKey(date: string, amount: number, note: string): string {
	return `${date}|${amount}|${normText(note)}`;
}

export type Duplicate = 'ledger' | 'file' | null;

/**
 * Mark rows that are already in the ledger (same account, date, signed amount and note) or
 * repeat an earlier row of the file. Counts matter: two equal rows against one in the
 * ledger leave one to import.
 */
export function markDuplicates(
	ledger: Ledger,
	account: string,
	rows: readonly { date: string; amount: number; note: string }[]
): Duplicate[] {
	const inLedger = new Map<string, number>();
	for (const tx of ledger.txs.values()) {
		const amount = signedOn(tx, account);
		if (amount === null) continue;
		const key = dupKey(tx.date, amount, tx.note ?? '');
		inLedger.set(key, (inLedger.get(key) ?? 0) + 1);
	}
	const seen = new Map<string, number>();
	return rows.map((r) => {
		const key = dupKey(r.date, r.amount, r.note);
		const n = seen.get(key) ?? 0;
		seen.set(key, n + 1);
		const have = inLedger.get(key) ?? 0;
		if (n < have) return 'ledger';
		return n > have ? 'file' : null;
	});
}

/** Fallback category names (created when the book has none). */
export const OTHER_EXPENSE = 'Other';
export const OTHER_INCOME = 'Other income';

/**
 * Guess the other side for a bank row on `account`: a preset whose note matches; else what
 * the same note went to (or came from) most on that account; else Other / Other income.
 * Returns an id, or null when the fallback category doesn't exist yet.
 */
export function guessCounterpart(
	ledger: Ledger,
	account: string,
	note: string,
	amount: number
): string | null {
	const acc = ledger.accounts.get(account);
	const inflow = amount > 0;
	const usable = (id: string | undefined): id is string => {
		if (!id || id === account) return false;
		const cat = ledger.categories.get(id);
		if (cat) return !cat.archived;
		const other = ledger.accounts.get(id);
		return Boolean(other && !other.archived && other.currency === acc?.currency);
	};
	const n = normText(note);
	if (n) {
		for (const p of ledger.presets.values()) {
			if (p.note === undefined || normText(p.note) !== n) continue;
			if ((p.sign === '+') !== inflow) continue;
			const id = inflow ? p.from : p.to;
			if (usable(id)) return id;
		}
		const counts = new Map<string, { n: number; date: string }>();
		for (const tx of ledger.txs.values()) {
			if (normText(tx.note ?? '') !== n) continue;
			const other = inflow
				? tx.to === account
					? tx.from
					: null
				: tx.from === account
					? tx.to
					: null;
			if (!usable(other ?? undefined)) continue;
			const c = counts.get(other!) ?? { n: 0, date: '' };
			c.n++;
			if (tx.date > c.date) c.date = tx.date;
			counts.set(other!, c);
		}
		let best: string | null = null;
		let bestC = { n: 0, date: '' };
		for (const [id, c] of counts) {
			if (c.n > bestC.n || (c.n === bestC.n && c.date > bestC.date)) {
				best = id;
				bestC = c;
			}
		}
		if (best) return best;
	}
	const fallback = inflow ? OTHER_INCOME : OTHER_EXPENSE;
	const kind = inflow ? 'income' : 'expense';
	for (const [id, c] of ledger.categories) {
		if (!c.archived && c.kind === kind && normText(c.name) === normText(fallback)) return id;
	}
	return null;
}

export interface BankRow {
	/** 1-based line in the file. */
	line: number;
	date: string;
	/** Signed minor units on the account (+ = money in). */
	amount: number;
	note: string;
	/** Counterpart id, or an `ImportCreate.key` for a fallback category to create. */
	ref: string;
	duplicate: Duplicate;
}

export interface BankPlan {
	rows: BankRow[];
	creates: ImportCreate[];
	errors: ImportError[];
}

/** Read a bank file under `mapping` into preview rows for `account`. */
export function planBankImport(
	ledger: Ledger,
	account: string,
	rows: readonly (readonly string[])[],
	mapping: BankMapping
): BankPlan {
	const currency = ledger.accounts.get(account)?.currency ?? ledger.book.currency;
	const start = mapping.skip + (mapping.header ? 1 : 0);
	const errors: ImportError[] = [];
	const read: Omit<BankRow, 'ref' | 'duplicate'>[] = [];
	for (let i = start; i < rows.length; i++) {
		const row = rows[i];
		if (isBlankRow(row)) continue;
		const line = i + 1;
		const date = parseDate(row[mapping.date] ?? '', mapping.dateFormat);
		if (!date) {
			errors.push({ line, error: `Date “${(row[mapping.date] ?? '').trim()}” doesn't read` });
			continue;
		}
		const amount = rowAmount(row, mapping, currency);
		if (amount === null || amount === 0) {
			errors.push({ line, error: amount === 0 ? 'Amount is zero' : 'Amount doesn’t read' });
			continue;
		}
		const note = mapping.note >= 0 ? (row[mapping.note] ?? '').trim().replace(/\s+/g, ' ') : '';
		read.push({ line, date, amount, note });
	}
	const dups = markDuplicates(ledger, account, read);
	const creates: ImportCreate[] = [];
	const fallbackKey = (inflow: boolean): string => {
		const key = `${NEW_REF}category:${inflow ? 'income' : 'expense'}`;
		if (!creates.some((c) => c.key === key)) {
			creates.push({
				key,
				kind: 'category',
				data: inflow
					? { name: OTHER_INCOME, kind: 'income' }
					: { name: OTHER_EXPENSE, kind: 'expense' }
			});
		}
		return key;
	};
	const out = read.map((r, i) => ({
		...r,
		ref: guessCounterpart(ledger, account, r.note, r.amount) ?? fallbackKey(r.amount > 0),
		duplicate: dups[i]
	}));
	return { rows: out, creates, errors };
}

/** Transactions for the chosen bank rows, plus only the creates they use. */
export function bankTxs(
	ledger: Ledger,
	account: string,
	plan: BankPlan,
	chosen: readonly BankRow[]
): { creates: ImportCreate[]; txs: ImportTx[] } {
	const currency = ledger.accounts.get(account)?.currency ?? ledger.book.currency;
	const used = new Set(chosen.map((r) => r.ref));
	const txs = chosen.map((r): ImportTx => {
		const data: TxData = {
			date: r.date,
			amount: toDecimal(Math.abs(r.amount), currency),
			from: r.amount < 0 ? account : r.ref,
			to: r.amount < 0 ? r.ref : account
		};
		if (r.note) data.note = r.note;
		return { data };
	});
	return { creates: plan.creates.filter((c) => used.has(c.key)), txs };
}

/** Display name of a ref that may be a planned create. */
export function importRefName(
	ledger: Ledger,
	creates: readonly ImportCreate[],
	ref: string
): string {
	return creates.find((c) => c.key === ref)?.data.name ?? refName(ledger, ref);
}
