import { fromDecimal } from './amount';

export const LOG_HEADER = '<!-- fr5a-money: 1 -->';

export type AccountKind = 'asset' | 'liability';
export type CategoryKind = 'expense' | 'income';
export type PresetSign = '-' | '+';

export interface BookData {
	currency: string;
}

export interface AccountData {
	name: string;
	kind: AccountKind;
	currency: string;
	/** Signed canonical decimal string in the account's currency. */
	opening: string;
	archived?: boolean;
	/** Display position among the book's accounts (lower first); unset sorts last. */
	order?: number;
}

export interface CategoryData {
	name: string;
	kind: CategoryKind;
	archived?: boolean;
}

export interface PresetData {
	name: string;
	sign: PresetSign;
	amount?: string;
	from?: string;
	to?: string;
	note?: string;
}

export interface TxData {
	/** Local calendar date in `YYYY-MM-DD` form. */
	date: string;
	/** Positive canonical decimal string. */
	amount: string;
	from: string;
	to: string;
	/** Positive canonical decimal string in `to` account's currency (cross-currency transfer). */
	toAmount?: string;
	note?: string;
	/** Id of the `recon` record if this transaction is a reconciliation adjustment. */
	recon?: string;
}

export interface ReconData {
	account: string;
	date: string;
	/** Signed canonical decimal string of the real account balance. */
	balance: string;
	/** Id of the adjustment `tx` when the reconciliation had a non-zero diff. */
	adjustment?: string;
}

/** A monthly spending budget over one or more expense categories. */
export interface BudgetData {
	name: string;
	/** Expense category ids the budget covers (at least one). */
	categories: string[];
	/** Monthly amount, a positive canonical decimal string in `currency`. */
	amount: string;
	/** Only spending in this currency counts against the budget. */
	currency: string;
	/** `false`: paid in one go (rent, bills), so it has no daily pace. Unset = paced. */
	paced?: boolean;
	archived?: boolean;
}

export type DelData = Record<string, never>;

export interface BaseOp {
	ts: string;
	id: string;
	/** Source log filename, used as deterministic tie-breaker in `fold`. */
	file?: string;
}

export interface BookOp extends BaseOp {
	kind: 'book';
	data: BookData;
}

export interface AccountOp extends BaseOp {
	kind: 'account';
	data: AccountData;
}

export interface CategoryOp extends BaseOp {
	kind: 'category';
	data: CategoryData;
}

export interface PresetOp extends BaseOp {
	kind: 'preset';
	data: PresetData;
}

export interface TxOp extends BaseOp {
	kind: 'tx';
	data: TxData;
}

export interface ReconOp extends BaseOp {
	kind: 'recon';
	data: ReconData;
}

export interface BudgetOp extends BaseOp {
	kind: 'budget';
	data: BudgetData;
}

export interface DelOp extends BaseOp {
	kind: 'del';
	data: DelData;
}

export interface UnknownOp extends BaseOp {
	kind: string;
	data: Record<string, unknown>;
	opaque: true;
}

export type KnownOp =
	BookOp | AccountOp | CategoryOp | PresetOp | TxOp | ReconOp | BudgetOp | DelOp;
export type Op = KnownOp | UnknownOp;

/** Type guard narrowing an `Op` to a known ledger op (excluding opaque future ops). */
export function isKnownOp(op: Op): op is KnownOp {
	return (op as UnknownOp).opaque !== true;
}

/** Any op shape accepted by `opLine` (including ad-hoc opaque ops). */
export type SerializableOp =
	| Op
	| {
			ts: string;
			kind: string;
			id: string;
			data: Record<string, unknown>;
			file?: string;
	  };

const OP_LINE_RE = /^- (\S+) (\S+) (\S+) (\{.*\})\s*$/;
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const KIND_RE = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const POSITIVE_DECIMAL_RE = /^(?:0*[1-9]\d*(?:\.\d+)?|0+\.0*[1-9]\d*)$/;
const UNSIGNED_DECIMAL_RE = /^\d+(?:\.\d+)?$/;
const SIGNED_DECIMAL_RE = /^[+-]?\d+(?:\.\d+)?$/;

/** True when `value` is a valid `YYYY-MM-DD` calendar date. */
export function isValidDate(value: string): boolean {
	const m = DATE_RE.exec(value);
	if (!m) return false;
	const year = Number(m[1]);
	const month = Number(m[2]);
	const day = Number(m[3]);
	if (month < 1 || month > 12 || day < 1 || day > 31) return false;
	const dt = new Date(Date.UTC(year, month - 1, day));
	return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

function isValidIsoTs(ts: string): boolean {
	return ISO_TS_RE.test(ts) && !Number.isNaN(Date.parse(ts));
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
	return typeof value === 'string' && value.trim().length > 0;
}

function parseKnownOp(
	ts: string,
	kind: string,
	id: string,
	d: Record<string, unknown>,
	file: string
): KnownOp | null | undefined {
	switch (kind) {
		case 'book': {
			if (id !== 'book' || !isNonEmptyString(d.currency)) return null;
			return { ts, kind: 'book', id, data: { currency: d.currency.trim() }, file };
		}
		case 'account': {
			if (
				!isNonEmptyString(d.name) ||
				(d.kind !== 'asset' && d.kind !== 'liability') ||
				!isNonEmptyString(d.currency) ||
				typeof d.opening !== 'string' ||
				fromDecimal(d.opening, d.currency) === null ||
				(d.archived !== undefined && typeof d.archived !== 'boolean')
			) {
				return null;
			}
			const data: AccountData = {
				name: d.name,
				kind: d.kind,
				currency: d.currency.trim(),
				opening: d.opening.trim()
			};
			if (d.archived !== undefined) data.archived = d.archived;
			// A bad `order` only loses the position, never the account.
			if (typeof d.order === 'number' && Number.isSafeInteger(d.order)) data.order = d.order;
			return { ts, kind: 'account', id, data, file };
		}
		case 'category': {
			if (
				!isNonEmptyString(d.name) ||
				(d.kind !== 'expense' && d.kind !== 'income') ||
				(d.archived !== undefined && typeof d.archived !== 'boolean')
			) {
				return null;
			}
			const data: CategoryData = {
				name: d.name,
				kind: d.kind
			};
			if (d.archived !== undefined) data.archived = d.archived;
			return { ts, kind: 'category', id, data, file };
		}
		case 'preset': {
			if (
				!isNonEmptyString(d.name) ||
				(d.sign !== '-' && d.sign !== '+') ||
				(d.amount !== undefined &&
					(typeof d.amount !== 'string' || !UNSIGNED_DECIMAL_RE.test(d.amount.trim()))) ||
				(d.from !== undefined && !isNonEmptyString(d.from)) ||
				(d.to !== undefined && !isNonEmptyString(d.to)) ||
				(d.note !== undefined && typeof d.note !== 'string')
			) {
				return null;
			}
			const data: PresetData = {
				name: d.name,
				sign: d.sign
			};
			if (d.amount !== undefined) data.amount = d.amount.trim();
			if (d.from !== undefined) data.from = d.from;
			if (d.to !== undefined) data.to = d.to;
			if (d.note !== undefined) data.note = d.note;
			return { ts, kind: 'preset', id, data, file };
		}
		case 'tx': {
			if (
				typeof d.date !== 'string' ||
				!isValidDate(d.date) ||
				typeof d.amount !== 'string' ||
				!POSITIVE_DECIMAL_RE.test(d.amount.trim()) ||
				!isNonEmptyString(d.from) ||
				!isNonEmptyString(d.to) ||
				(d.toAmount !== undefined &&
					(typeof d.toAmount !== 'string' || !POSITIVE_DECIMAL_RE.test(d.toAmount.trim()))) ||
				(d.note !== undefined && typeof d.note !== 'string') ||
				(d.recon !== undefined && !isNonEmptyString(d.recon))
			) {
				return null;
			}
			const data: TxData = {
				date: d.date,
				amount: d.amount.trim(),
				from: d.from,
				to: d.to
			};
			if (d.toAmount !== undefined) data.toAmount = d.toAmount.trim();
			if (d.note !== undefined) data.note = d.note;
			if (d.recon !== undefined) data.recon = d.recon;
			return { ts, kind: 'tx', id, data, file };
		}
		case 'recon': {
			if (
				!isNonEmptyString(d.account) ||
				typeof d.date !== 'string' ||
				!isValidDate(d.date) ||
				typeof d.balance !== 'string' ||
				!SIGNED_DECIMAL_RE.test(d.balance.trim()) ||
				(d.adjustment !== undefined && !isNonEmptyString(d.adjustment))
			) {
				return null;
			}
			const data: ReconData = {
				account: d.account,
				date: d.date,
				balance: d.balance.trim()
			};
			if (d.adjustment !== undefined) data.adjustment = d.adjustment;
			return { ts, kind: 'recon', id, data, file };
		}
		case 'budget': {
			if (
				!isNonEmptyString(d.name) ||
				!Array.isArray(d.categories) ||
				d.categories.length === 0 ||
				!d.categories.every(isNonEmptyString) ||
				typeof d.amount !== 'string' ||
				!POSITIVE_DECIMAL_RE.test(d.amount.trim()) ||
				!isNonEmptyString(d.currency) ||
				fromDecimal(d.amount.trim(), d.currency.trim()) === null ||
				(d.paced !== undefined && typeof d.paced !== 'boolean') ||
				(d.archived !== undefined && typeof d.archived !== 'boolean')
			) {
				return null;
			}
			const data: BudgetData = {
				name: d.name,
				categories: [...new Set(d.categories as string[])],
				amount: d.amount.trim(),
				currency: d.currency.trim()
			};
			if (d.paced !== undefined) data.paced = d.paced;
			if (d.archived !== undefined) data.archived = d.archived;
			return { ts, kind: 'budget', id, data, file };
		}
		case 'del': {
			return { ts, kind: 'del', id, data: {}, file };
		}
		default:
			return undefined;
	}
}

/**
 * Parse a Money device log note into ops. Skips headers, blank lines, and any
 * unreadable or malformed lines without throwing. Unknown op kinds are kept as
 * opaque ops so logs from newer versions remain intact.
 */
export function parseLog(text: string, file = ''): Op[] {
	const ops: Op[] = [];
	const lines = text.split(/\r?\n/);

	for (const line of lines) {
		if (!line.startsWith('- ')) continue;
		const match = OP_LINE_RE.exec(line);
		if (!match) continue;

		const [, ts, kind, id, jsonText] = match;
		if (!isValidIsoTs(ts) || !KIND_RE.test(kind) || !id) continue;

		let parsed: unknown;
		try {
			parsed = JSON.parse(jsonText);
		} catch {
			continue;
		}
		if (!isPlainRecord(parsed)) continue;

		const known = parseKnownOp(ts, kind, id, parsed, file);
		if (known === null) continue;
		if (known !== undefined) {
			ops.push(known);
		} else {
			ops.push({ ts, kind, id, data: parsed, file, opaque: true });
		}
	}

	return ops;
}

function sanitizeJsonValue(value: unknown): unknown {
	if (typeof value === 'string') {
		return value.replace(/[\r\n]+/g, ' ');
	}
	if (Array.isArray(value)) {
		return value.map(sanitizeJsonValue);
	}
	if (value !== null && typeof value === 'object') {
		const src = value as Record<string, unknown>;
		const keys = Object.keys(src).sort();
		const out: Record<string, unknown> = {};
		for (const key of keys) {
			const v = src[key];
			if (v !== undefined) {
				Object.defineProperty(out, key, {
					value: sanitizeJsonValue(v),
					enumerable: true,
					writable: true,
					configurable: true
				});
			}
		}
		return out;
	}
	return value;
}

/**
 * Serialize one op as a single log line `- <ISO ts> <kind> <id> <JSON>`.
 *
 * JSON keys are sorted recursively, newlines inside text fields are collapsed
 * to spaces, and `#` characters are written as `\u0023` so the host tag indexer
 * never sees a tag inside log JSON.
 */
export function opLine(op: SerializableOp): string {
	const json = JSON.stringify(sanitizeJsonValue(op.data)).replace(/#/g, '\\u0023');
	return `- ${op.ts} ${op.kind} ${op.id} ${json}`;
}

/** Header for a newly created device log note. */
export function newLog(deviceLabel: string): string {
	const clean = deviceLabel.replace(/[\r\n]+/g, ' ').trim();
	const heading = clean ? `# Money log · ${clean}` : '# Money log';
	return `${LOG_HEADER}\n${heading}\n\n`;
}

/**
 * Generate a collision-resistant op/entity id:
 * `<prefix>-<device>-<base36 ms><2 random base36>`.
 */
export function newId(prefix: string, device: string, now = Date.now()): string {
	const ms = Math.max(0, Math.floor(now)).toString(36);
	const rand = Math.floor(Math.random() * 1296)
		.toString(36)
		.padStart(2, '0');
	return `${prefix}-${device}-${ms}${rand}`;
}
