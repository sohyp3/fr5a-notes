import { describe, expect, it } from 'vitest';
import { opLine, parseLog, type Op } from '../ledger/ops';
import { fold, type Ledger } from '../ledger/state';
import { sampleLedger } from '../ui/testLedger';
import {
	bankTxs,
	cleanMapping,
	detectDateFormats,
	exportFileName,
	exportRows,
	guessCounterpart,
	guessMapping,
	isOwnExport,
	markDuplicates,
	parseBankAmount,
	parseDate,
	planBankImport,
	planOwnImport,
	rowAmount,
	toCsv,
	type BankMapping,
	type ImportCreate,
	type ImportTx
} from './map';
import { detectDelimiter, parseCsv } from './parse';

const parse = (text: string) => parseCsv(text);

/** Apply an import plan the way the store does (placeholders → ids), as log ops. */
function apply(plan: { creates: ImportCreate[]; txs: ImportTx[] }): Ledger {
	const ids = new Map<string, string>();
	const lines: string[] = [];
	let n = 0;
	const ts = () => `2027-01-01T00:00:${String(n++).padStart(2, '0')}.000Z`;
	plan.creates.forEach((c, i) => {
		const id = `${c.kind === 'account' ? 'a' : 'c'}-new${i}`;
		ids.set(c.key, id);
		lines.push(opLine({ ts: ts(), kind: c.kind, id, data: { ...c.data } }));
	});
	plan.txs.forEach((t, i) => {
		const data = {
			...t.data,
			from: ids.get(t.data.from) ?? t.data.from,
			to: ids.get(t.data.to) ?? t.data.to
		};
		lines.push(opLine({ ts: ts(), kind: 'tx', id: t.id ?? `t-imp${i}`, data: { ...data } }));
	});
	const ops: Op[] = parseLog(lines.join('\n'), 'log-b.md');
	return fold(ops);
}

describe('dates', () => {
	it('parses each format, with short years and a trailing time', () => {
		expect(parseDate('2026-03-02', 'YYYY-MM-DD')).toBe('2026-03-02');
		expect(parseDate('2026/3/2 10:00', 'YYYY-MM-DD')).toBe('2026-03-02');
		expect(parseDate('02/03/2026', 'DD/MM/YYYY')).toBe('2026-03-02');
		expect(parseDate('02/03/2026', 'MM/DD/YYYY')).toBe('2026-02-03');
		expect(parseDate('2.3.26', 'DD.MM.YYYY')).toBe('2026-03-02');
		expect(parseDate('31/02/2026', 'DD/MM/YYYY')).toBeNull();
		expect(parseDate('13/13/2026', 'MM/DD/YYYY')).toBeNull();
	});

	it('detects the format from samples, ambiguous when several fit', () => {
		expect(detectDateFormats(['2026-01-05', '2026-01-31'])).toEqual(['YYYY-MM-DD']);
		expect(detectDateFormats(['05/01/2026', '31/01/2026'])).toEqual(['DD/MM/YYYY']);
		expect(detectDateFormats(['01/05/2026', '01/31/2026'])).toEqual(['MM/DD/YYYY']);
		expect(detectDateFormats(['01/05/2026', '02/03/2026'])).toEqual(['DD/MM/YYYY', 'MM/DD/YYYY']);
		expect(detectDateFormats(['05.01.2026', ''])).toEqual(['DD.MM.YYYY']);
		expect(detectDateFormats(['soon'])).toEqual([]);
	});
});

describe('amounts', () => {
	it('reads US and European notations', () => {
		expect(parseBankAmount('-12.50', 'USD')).toBe(-1250);
		expect(parseBankAmount('12,50', 'EUR')).toBe(1250);
		expect(parseBankAmount('1,234.56', 'USD')).toBe(123456);
		expect(parseBankAmount('1.234,56', 'EUR')).toBe(123456);
		expect(parseBankAmount('-1.234,56', 'EUR')).toBe(-123456);
		expect(parseBankAmount('1 234,56 €', 'EUR')).toBe(123456);
		expect(parseBankAmount('1,234', 'USD')).toBe(123400);
		expect(parseBankAmount('1.234', 'EUR')).toBe(123400);
		expect(parseBankAmount('(12.50)', 'USD')).toBe(-1250);
		expect(parseBankAmount('12.50-', 'USD')).toBe(-1250);
		expect(parseBankAmount('$-3.5', 'USD')).toBe(-350);
		expect(parseBankAmount('USD -3.50', 'USD')).toBe(-350);
		expect(parseBankAmount('12.50 EUR', 'EUR')).toBe(1250);
		expect(parseBankAmount('Rs. 12.50', 'INR')).toBe(1250);
		expect(parseBankAmount('0.500', 'USD')).toBe(50);
		expect(parseBankAmount('INV-9', 'USD')).toBeNull();
		expect(parseBankAmount('12.500', 'USD')).toBe(1250000);
		expect(parseBankAmount('1500', 'JPY')).toBe(1500);
		expect(parseBankAmount('12.345', 'USD')).toBe(1234500);
		expect(parseBankAmount('2026-01-15', 'USD')).toBeNull();
		expect(parseBankAmount('15/01/2026', 'USD')).toBeNull();
		expect(parseBankAmount('05.01.2026', 'USD')).toBeNull();
		expect(parseBankAmount('Account 1', 'USD')).toBeNull();
		expect(parseBankAmount('Address 1', 'USD')).toBeNull();
		expect(parseBankAmount('IBAN 2', 'USD')).toBeNull();
		expect(parseBankAmount('Ref 1', 'USD')).toBeNull();
		expect(parseBankAmount('Order #42', 'USD')).toBeNull();
		expect(parseBankAmount('1.2.3,4.5', 'USD')).toBeNull();
		expect(parseBankAmount('', 'USD')).toBeNull();
		expect(parseBankAmount('abc', 'USD')).toBeNull();
	});

	it('merges debit / credit columns', () => {
		const m: BankMapping = {
			skip: 0,
			header: true,
			date: 0,
			dateFormat: 'YYYY-MM-DD',
			amountMode: 'split',
			amount: -1,
			debit: 2,
			credit: 3,
			note: 1
		};
		expect(rowAmount(['2026-01-01', 'x', '12,50', ''], m, 'EUR')).toBe(-1250);
		expect(rowAmount(['2026-01-01', 'x', '', '1.000,00'], m, 'EUR')).toBe(100000);
		expect(rowAmount(['2026-01-01', 'x', '-5.00', ''], m, 'USD')).toBe(-500);
		expect(rowAmount(['2026-01-01', 'x', '', ''], m, 'USD')).toBeNull();
	});
});

describe('mapping', () => {
	it('guesses a debit / credit layout from the header', () => {
		const rows = parse(
			'Booking date;Description;Debit;Credit\n05.01.2026;Rewe;12,50;\n06.01.2026;Salary;;1.000,00\n'
		);
		const m = guessMapping(rows);
		expect(m).toMatchObject({
			header: true,
			date: 0,
			dateFormat: 'DD.MM.YYYY',
			amountMode: 'split',
			debit: 2,
			credit: 3,
			note: 1
		});
		expect(cleanMapping(m, 4)).toEqual(m);
		expect(cleanMapping(m, 3)).toBeNull();
		expect(cleanMapping({ ...m, dateFormat: 'nope' }, 4)).toBeNull();
	});

	it('guesses a signed amount column', () => {
		const rows = parse('Date,Payee,Amount\n2026-01-05,Coffee,-3.50\n');
		expect(guessMapping(rows)).toMatchObject({
			amountMode: 'signed',
			amount: 2,
			note: 1,
			date: 0
		});
	});

	it('keeps headers containing digits and skips date columns when guessing amount', () => {
		const rows = parse(
			'Date,Ref 1,Value Date,Total\n2026-01-05,INV-9,2026-01-06,-14.25\n2026-01-07,INV-10,2026-01-08,20.00\n'
		);
		expect(guessMapping(rows)).toMatchObject({
			header: true,
			date: 0,
			amountMode: 'signed',
			amount: 3
		});
	});
});

describe('duplicates', () => {
	it('marks rows already in the ledger and repeats within the file', () => {
		const ledger = sampleLedger();
		const rows = [
			{ date: '2026-03-02', amount: -1250, note: ' weekly SHOP ' },
			{ date: '2026-03-02', amount: -1250, note: 'Weekly shop' },
			{ date: '2026-03-02', amount: -1250, note: 'Weekly shop' },
			{ date: '2026-03-04', amount: 5000, note: '' },
			{ date: '2026-03-09', amount: -100, note: 'new' }
		];
		expect(markDuplicates(ledger, 'a-cash', rows)).toEqual([
			'ledger',
			null,
			'file',
			'ledger',
			null
		]);
	});
});

describe('category guess', () => {
	const ledger = sampleLedger([
		'- 2026-01-01T10:00:08.000Z preset p-pizza {"from":"a-bank","name":"Pizza","note":"Pizza place","sign":"-","to":"c-eat"}',
		'- 2026-01-01T10:00:09.000Z category c-other {"kind":"expense","name":"Other"}'
	]);

	it('prefers a preset, then history, then Other', () => {
		expect(guessCounterpart(ledger, 'a-bank', 'PIZZA PLACE', -900)).toBe('c-eat');
		expect(guessCounterpart(ledger, 'a-cash', 'weekly shop', -500)).toBe('c-groc');
		expect(guessCounterpart(ledger, 'a-bank', 'unknown', -500)).toBe('c-other');
		// No "Other income" yet: the import creates it.
		expect(guessCounterpart(ledger, 'a-bank', 'unknown', 500)).toBeNull();
	});
});

describe('bank import', () => {
	it('plans rows, creates the fallback category once, and builds txs', () => {
		const ledger = sampleLedger();
		const rows = parse(
			'Statement for Bank\nDate;Text;Out;In\n03.03.2026;Pizza;8,00;\n10.03.2026;Refund;;5,00\n11.03.2026;Thing;2,00;\nbad;x;1;\n'
		);
		const mapping: BankMapping = { ...guessMapping(rows, 1), skip: 1 };
		const plan = planBankImport(ledger, 'a-bank', rows, mapping);
		expect(plan.errors).toHaveLength(1);
		expect(plan.rows.map((r) => [r.date, r.amount, r.duplicate])).toEqual([
			['2026-03-03', -800, 'ledger'],
			['2026-03-10', 500, null],
			['2026-03-11', -200, null]
		]);
		expect(plan.rows[0].ref).toBe('c-eat');
		const chosen = plan.rows.filter((r) => r.duplicate === null);
		const { creates, txs } = bankTxs(ledger, 'a-bank', plan, chosen);
		expect(creates.map((c) => c.data.name).sort()).toEqual(['Other', 'Other income']);
		expect(txs[0].data).toMatchObject({ amount: '5.00', to: 'a-bank', note: 'Refund' });
		expect(txs[1].data).toMatchObject({ amount: '2.00', from: 'a-bank' });
	});
});

describe('our own format', () => {
	it('exports names, kinds and cross-currency amounts', () => {
		const ledger = sampleLedger();
		const rows = exportRows(ledger, [...ledger.txs.values()]);
		expect(isOwnExport(rows)).toBe(true);
		expect(rows[1]).toEqual([
			'2025-12-31',
			'expense',
			'5.00',
			'USD',
			'Cash',
			'Eating out',
			'',
			't-7',
			''
		]);
		const cross = rows.find((r) => r[7] === 't-6')!;
		expect(cross).toEqual([
			'2026-03-05',
			'transfer',
			'100.00',
			'USD',
			'Bank',
			'Euro wallet',
			'',
			't-6',
			'92.00'
		]);
		expect(toCsv([['a', 'b,c', 'say "hi"', ' x']])).toBe('a,"b,c","say ""hi"""," x"\r\n');
		expect(exportFileName('My book/2', '2026-03-01')).toBe('money-My-book-2-2026-03-01.csv');
	});

	it('round-trips: export → import → same ledger', () => {
		const ledger = sampleLedger();
		const text = toCsv(exportRows(ledger, [...ledger.txs.values()]));
		const plan = planOwnImport(ledger, parse(text));
		expect(plan.errors).toEqual([]);
		expect(plan.unchanged).toBe(ledger.txs.size);
		expect(plan.txs).toEqual([]);

		// Into an empty book: everything is created by name, and comes back equal by name.
		const empty = fold([]);
		const fresh = planOwnImport(empty, parse(text));
		expect(fresh.errors).toEqual([]);
		expect(fresh.creates.map((c) => c.data.name).sort()).toEqual(
			['Bank', 'Cash', 'Eating out', 'Euro wallet', 'Groceries', 'Salary'].sort()
		);
		const imported = apply(fresh);
		const again = toCsv(exportRows(imported, [...imported.txs.values()]));
		// t-6 is cross-currency into a new account (created in the row's currency), so its
		// to_amount is dropped; every other row comes back the same.
		const strip = (csv: string) => csv.split('\r\n').filter((l) => !l.includes(',t-6,'));
		expect(strip(again)).toEqual(strip(text));
	});

	it('upserts by id and reports bad rows', () => {
		const ledger = sampleLedger();
		const rows = parse(
			[
				'date,type,amount,currency,from,to,note,id,to_amount',
				'2026-03-02,expense,13.00,USD,cash,Groceries,Weekly shop,t-1,',
				'2026-03-06,expense,4.00,USD,Cash,Books,,,',
				'2026-03-06,expense,0,USD,Cash,Books,,,',
				'03/06/2026,expense,4.00,USD,Cash,Books,,,'
			].join('\n')
		);
		const plan = planOwnImport(ledger, rows);
		expect(plan.updates).toBe(1);
		expect(plan.errors.map((e) => e.line)).toEqual([4, 5]);
		expect(plan.creates).toEqual([
			{ key: 'new:category:0', kind: 'category', data: { name: 'Books', kind: 'expense' } }
		]);
		expect(plan.txs).toEqual([
			{
				id: 't-1',
				data: {
					date: '2026-03-02',
					amount: '13.00',
					from: 'a-cash',
					to: 'c-groc',
					note: 'Weekly shop'
				}
			},
			{ data: { date: '2026-03-06', amount: '4.00', from: 'a-cash', to: 'new:category:0' } }
		]);
	});

	it('rejects rows whose CSV currency disagrees with an existing account currency', () => {
		const ledger = sampleLedger();
		const rows = parse(
			[
				'date,type,amount,currency,from,to,note,id,to_amount',
				'2026-03-06,expense,500.00,USD,Yen,NewCat,Mismatch,,'
			].join('\n')
		);
		const plan = planOwnImport(ledger, rows);
		expect(plan.txs).toEqual([]);
		expect(plan.creates).toEqual([]);
		expect(plan.errors).toEqual([{ line: 2, error: 'Account “Yen” uses JPY, not USD' }]);
	});
});

describe('csv reader', () => {
	it('reads quotes, doubled quotes, line breaks in quotes and CRLF', () => {
		expect(parseCsv('a,"b,c","say ""hi""","x\ny"\r\n1,2,3,4\r\n\r\n')).toEqual([
			['a', 'b,c', 'say "hi"', 'x\ny'],
			['1', '2', '3', '4']
		]);
		expect(parseCsv('﻿a;b\n1;"2"')).toEqual([
			['a', 'b'],
			['1', '2']
		]);
		expect(parseCsv('a, "b"')).toEqual([['a', 'b']]);
	});

	it('detects the delimiter past a title line', () => {
		expect(detectDelimiter('Statement, March\nDate;Text;Out;In\n1;2;3;4\n5;6;7;8')).toBe(';');
		expect(detectDelimiter('a\tb\tc\n1,5\t2\t3')).toBe('\t');
		expect(detectDelimiter('a,b\n1,2')).toBe(',');
		expect(detectDelimiter('just text')).toBe(',');
	});

	it('round-trips toCsv', () => {
		const rows = [['x', 'a,b', ' lead', 'q"q', 'multi\nline']];
		expect(parseCsv(toCsv(rows))).toEqual(rows);
	});
});
