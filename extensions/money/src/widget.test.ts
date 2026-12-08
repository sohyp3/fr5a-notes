import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WidgetContent } from '../../../src/shared/extApi';
import { formatAmount } from './ledger/amount';
import { widgetContent, widgetPusher } from './widget';

const base = {
	book: 'Personal',
	balances: false,
	locked: false,
	totals: new Map([
		['USD', 12345],
		['EUR', -500]
	]),
	accounts: [{ name: 'Cash', balance: 1050, currency: 'USD' }]
};

describe('widgetContent', () => {
	it('Quick add holds no amounts', () => {
		expect(widgetContent(base)).toEqual({
			title: 'Personal',
			lines: [],
			button: { label: 'Add', action: 'add' }
		});
	});

	it('balances list totals per currency, then starred accounts, at most four lines', () => {
		const c = widgetContent({ ...base, balances: true });
		expect(c.lines).toEqual([
			{ label: 'USD', value: formatAmount(12345, 'USD') },
			{ label: 'EUR', value: formatAmount(-500, 'EUR') },
			{ label: 'Cash', value: formatAmount(1050, 'USD') }
		]);
		const many = widgetContent({
			...base,
			balances: true,
			accounts: [
				{ name: 'A', balance: 1, currency: 'USD' },
				{ name: 'B', balance: 2, currency: 'USD' },
				{ name: 'C', balance: 3, currency: 'USD' }
			]
		});
		expect(many.lines).toHaveLength(4);
	});

	it('an encrypted book without consent shows Locked, never amounts', () => {
		const c = widgetContent({ ...base, balances: true, locked: true });
		expect(c.lines).toEqual([{ label: 'Balances', value: 'Locked' }]);
	});
});

describe('widgetPusher', () => {
	afterEach(() => vi.useRealTimers());

	it('debounces scheduled pushes, skips repeats and undefined', async () => {
		vi.useFakeTimers();
		const set = vi.fn(async () => {});
		let content: WidgetContent | undefined = widgetContent(base);
		const p = widgetPusher({ set, onAction: () => () => {} }, () => content);
		p.schedule();
		p.schedule();
		expect(set).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1000);
		expect(set).toHaveBeenCalledTimes(1);
		p.now();
		expect(set).toHaveBeenCalledTimes(1);
		content = undefined;
		p.now();
		expect(set).toHaveBeenCalledTimes(1);
		p.clear();
		expect(set).toHaveBeenLastCalledWith(null);
		content = widgetContent(base);
		p.now();
		expect(set).toHaveBeenCalledTimes(3);
	});
});
