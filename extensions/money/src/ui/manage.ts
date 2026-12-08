import { parseAmount, toDecimal } from '../ledger/amount';
import type { AccountKind, PresetSign } from '../ledger/ops';

/**
 * Parse an amount that may start with a minus sign (`-` or `−`), e.g. an
 * overdrawn opening balance. Empty text is 0. Returns signed minor units or
 * `null` when the text isn't an amount.
 */
export function parseSignedAmount(text: string, currency: string): number | null {
	const trimmed = text.trim();
	if (!trimmed) return 0;
	const negative = trimmed[0] === '-' || trimmed[0] === '−';
	const minor = parseAmount(negative ? trimmed.slice(1) : trimmed, currency);
	if (minor === null) return null;
	return negative && minor !== 0 ? -minor : minor;
}

/**
 * The text shown in an account's opening field. A liability's field reads
 * "Currently owe", so it shows the stored (negative) opening as a positive debt.
 */
export function openingInput(kind: AccountKind, opening: number, currency: string): string {
	const shown = kind === 'liability' ? -opening : opening;
	return toDecimal(shown === 0 ? 0 : shown, currency);
}

/** Canonical signed `opening` for the log from the field text, or `null` when invalid. */
export function openingFromInput(kind: AccountKind, text: string, currency: string): string | null {
	const minor = parseSignedAmount(text, currency);
	if (minor === null) return null;
	const stored = kind === 'liability' ? -minor : minor;
	return toDecimal(stored === 0 ? 0 : stored, currency);
}

/** One-line preset summary, e.g. `Coffee · −3.50 · Cash → Eating out`. */
export function presetPreview(p: {
	name: string;
	sign: PresetSign;
	amount?: string;
	fromName?: string;
	toName?: string;
}): string {
	const parts = [p.name.trim() || 'Untitled'];
	if (p.amount) parts.push(`${p.sign === '+' ? '+' : '−'}${p.amount}`);
	if (p.fromName || p.toName) parts.push(`${p.fromName || '…'} → ${p.toName || '…'}`);
	return parts.join(' · ');
}
