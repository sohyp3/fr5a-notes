import { parseLog } from '../ledger/ops';
import { fold, type Ledger } from '../ledger/state';

/** A small folded ledger for the viewer tests (USD book, one EUR account). */
export function sampleLedger(extra: string[] = []): Ledger {
	const lines = [
		'- 2026-01-01T10:00:00.000Z book book {"currency":"USD"}',
		'- 2026-01-01T10:00:01.000Z account a-cash {"currency":"USD","kind":"asset","name":"Cash","opening":"100.00"}',
		'- 2026-01-01T10:00:02.000Z account a-bank {"currency":"USD","kind":"asset","name":"Bank","opening":"500.00"}',
		'- 2026-01-01T10:00:03.000Z account a-eur {"currency":"EUR","kind":"asset","name":"Euro wallet","opening":"0.00"}',
		'- 2026-01-01T10:00:04.000Z account a-jpy {"currency":"JPY","kind":"asset","name":"Yen","opening":"0"}',
		'- 2026-01-01T10:00:05.000Z category c-groc {"kind":"expense","name":"Groceries"}',
		'- 2026-01-01T10:00:06.000Z category c-eat {"kind":"expense","name":"Eating out"}',
		'- 2026-01-01T10:00:07.000Z category c-sal {"kind":"income","name":"Salary"}',
		'- 2026-03-02T10:00:00.000Z tx t-1 {"amount":"12.50","date":"2026-03-02","from":"a-cash","note":"Weekly shop","to":"c-groc"}',
		'- 2026-03-03T10:00:00.000Z tx t-2 {"amount":"8.00","date":"2026-03-03","from":"a-bank","note":"Pizza","to":"c-eat"}',
		'- 2026-03-01T10:00:00.000Z tx t-3 {"amount":"2000.00","date":"2026-03-01","from":"c-sal","to":"a-bank"}',
		'- 2026-03-04T10:00:00.000Z tx t-4 {"amount":"50.00","date":"2026-03-04","from":"a-bank","to":"a-cash"}',
		'- 2026-02-20T10:00:00.000Z tx t-5 {"amount":"30.00","date":"2026-02-20","from":"a-cash","to":"c-groc"}',
		'- 2026-03-05T10:00:00.000Z tx t-6 {"amount":"100.00","date":"2026-03-05","from":"a-bank","to":"a-eur","toAmount":"92.00"}',
		'- 2025-12-31T10:00:00.000Z tx t-7 {"amount":"5.00","date":"2025-12-31","from":"a-cash","to":"c-eat"}',
		...extra
	];
	return fold(parseLog(lines.join('\n'), 'log-a.md'));
}
