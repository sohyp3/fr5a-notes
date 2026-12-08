/**
 * Money's home-screen widget (Android, `host.widget`): the content it shows and when it's
 * pushed. Settings live in the per-device `MoneyWidgetState` (Manage → Book).
 */
import type { WidgetContent } from '../../../src/shared/extApi';
import type { ExtensionHost } from './host';
import { formatAmount } from './ledger/amount';

/** Widget presses handed from `main.js` (which always listens) to the mounted app. */
export interface WidgetRelay {
	/** The press that arrived before the app mounted, taken once. */
	take(): string | null;
	/** Later presses; returns unsubscribe. */
	listen(cb: (action: string) => void): () => void;
}

/** The widget button's action: open Money on the add form. */
export const WIDGET_ADD = 'add';
/** Pushes after a commit wait this long, so a burst of edits updates the widget once. */
const PUSH_DELAY_MS = 1000;

export type WidgetMode = 'off' | 'add' | 'balances';

/** What the widget shows for one book. Amounts are minor units. */
export interface WidgetInput {
	book: string;
	balances: boolean;
	/** Balances can't be shown (an encrypted book the user didn't agree to show). */
	locked: boolean;
	totals: ReadonlyMap<string, number>;
	/** Starred accounts, in order. */
	accounts: readonly { name: string; balance: number; currency: string }[];
}

/** Title = book, lines = totals per currency then starred accounts, button Add. */
export function widgetContent(input: WidgetInput): WidgetContent {
	const lines: WidgetContent['lines'] = [];
	if (input.balances && input.locked) lines.push({ label: 'Balances', value: 'Locked' });
	else if (input.balances) {
		for (const [cur, minor] of input.totals)
			lines.push({ label: cur, value: formatAmount(minor, cur) });
		for (const a of input.accounts)
			lines.push({ label: a.name, value: formatAmount(a.balance, a.currency) });
	}
	return {
		title: input.book,
		lines: lines.slice(0, 4),
		button: { label: 'Add', action: WIDGET_ADD }
	};
}

/**
 * Pushes content to the widget, skipping repeats. `schedule` waits `PUSH_DELAY_MS`;
 * `now` pushes at once (a settings change, a book switch).
 */
export function widgetPusher(
	widget: NonNullable<ExtensionHost['widget']>,
	read: () => WidgetContent | undefined
): { schedule(): void; now(): void; clear(): void; stop(): void } {
	let timer: ReturnType<typeof setTimeout> | null = null;
	let last = '';
	const push = () => {
		timer = null;
		const content = read();
		// undefined: nothing to say right now (another book is open, the vault is locked).
		if (content === undefined) return;
		const key = JSON.stringify(content);
		if (key === last) return;
		last = key;
		widget.set(content).catch(() => {
			last = '';
		});
	};
	const cancel = () => {
		if (timer) clearTimeout(timer);
		timer = null;
	};
	return {
		schedule() {
			cancel();
			timer = setTimeout(push, PUSH_DELAY_MS);
		},
		now() {
			cancel();
			push();
		},
		clear() {
			cancel();
			last = 'null';
			void widget.set(null).catch(() => {});
		},
		stop: cancel
	};
}
