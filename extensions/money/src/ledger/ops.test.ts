import { describe, expect, it } from 'vitest';
import { LOG_HEADER, newId, newLog, opLine, parseLog, type Op } from './ops';

// Same tag pattern as the host tag indexer (`src/main/tags.ts`), kept local so
// the extension never imports host internals.
const HOST_TAG_RE = /(?:^|\s)#(\p{L}[\p{L}\p{M}\p{N}_-]*(?:\/[\p{L}\p{M}\p{N}_-]+)*)/gu;

describe('newLog and newId', () => {
	it('builds the versioned log header and collapses newlines in device label', () => {
		expect(newLog('Laptop')).toBe(`${LOG_HEADER}\n# Money log · Laptop\n\n`);
		expect(newLog('My\nPhone\r\nPro')).toBe(`${LOG_HEADER}\n# Money log · My Phone Pro\n\n`);
		expect(newLog('   ')).toBe(`${LOG_HEADER}\n# Money log\n\n`);
	});

	it('generates ids in <prefix>-<device>-<base36 ms><2 random base36> format', () => {
		const ts = Date.UTC(2026, 11, 6, 10, 21, 3, 120);
		const expectedMs = ts.toString(36);
		const id = newId('t', 'k3f9', ts);
		expect(id.startsWith(`t-k3f9-${expectedMs}`)).toBe(true);
		const suffix = id.slice(`t-k3f9-${expectedMs}`.length);
		expect(suffix).toMatch(/^[0-9a-z]{2}$/);
	});
});

describe('opLine and parseLog', () => {
	it('round-trips every known op kind with sorted JSON keys', () => {
		const ops: Op[] = [
			{ ts: '2026-12-06T10:00:00.000Z', kind: 'book', id: 'book', data: { currency: 'USD' } },
			{
				ts: '2026-12-06T10:01:00.000Z',
				kind: 'account',
				id: 'a-dev-1',
				data: { name: 'Checking', kind: 'asset', currency: 'USD', opening: '1000.00' }
			},
			{
				ts: '2026-12-06T10:02:00.000Z',
				kind: 'account',
				id: 'a-dev-2',
				data: {
					name: 'Visa',
					kind: 'liability',
					currency: 'USD',
					opening: '-250.50',
					archived: true
				}
			},
			{
				ts: '2026-12-06T10:03:00.000Z',
				kind: 'category',
				id: 'c-dev-1',
				data: { name: 'Groceries', kind: 'expense' }
			},
			{
				ts: '2026-12-06T10:04:00.000Z',
				kind: 'preset',
				id: 'p-dev-1',
				data: {
					name: 'Coffee',
					sign: '-',
					amount: '3.50',
					from: 'a-dev-1',
					to: 'c-dev-1',
					note: 'Morning coffee'
				}
			},
			{
				ts: '2026-12-06T10:05:00.000Z',
				kind: 'tx',
				id: 't-dev-1',
				data: {
					date: '2026-12-06',
					amount: '42.10',
					from: 'a-dev-1',
					to: 'c-dev-1',
					note: 'Carrefour'
				}
			},
			{
				ts: '2026-12-06T10:06:00.000Z',
				kind: 'recon',
				id: 'r-dev-1',
				data: {
					account: 'a-dev-1',
					date: '2026-12-06',
					balance: '957.90',
					adjustment: 't-dev-1'
				}
			},
			{ ts: '2026-12-06T10:07:00.000Z', kind: 'del', id: 'p-dev-1', data: {} }
		];

		// Verify sorted keys on tx line.
		expect(opLine(ops[5])).toBe(
			'- 2026-12-06T10:05:00.000Z tx t-dev-1 {"amount":"42.10","date":"2026-12-06","from":"a-dev-1","note":"Carrefour","to":"c-dev-1"}'
		);

		const text = newLog('Desktop') + ops.map(opLine).join('\n') + '\n';
		const parsed = parseLog(text, 'log-dev.md');
		expect(parsed).toEqual(ops.map((op) => ({ ...op, file: 'log-dev.md' })));
	});

	it('escapes # as \\u0023 so the tag indexer sees no tags, and round-trips back to #', () => {
		const op: Op = {
			ts: '2026-12-06T10:21:03.120Z',
			kind: 'tx',
			id: 't-dev-hash',
			data: {
				date: '2026-12-06',
				amount: '15.00',
				from: 'a-1',
				to: 'c-1',
				note: 'Dinner #friends #work/team #عمل and \\#escaped'
			}
		};

		const line = opLine(op);
		expect(line).not.toContain('#');
		expect(line).toContain('\\u0023friends');
		expect(line).toContain('\\u0023work/team');
		expect([...line.matchAll(HOST_TAG_RE)]).toHaveLength(0);

		const [roundTripped] = parseLog(line, 'log-a.md');
		expect(roundTripped).toEqual({ ...op, file: 'log-a.md' });
	});

	it('collapses newlines in user text fields to spaces', () => {
		const op: Op = {
			ts: '2026-12-06T10:21:03.120Z',
			kind: 'tx',
			id: 't-dev-nl',
			data: {
				date: '2026-12-06',
				amount: '9.99',
				from: 'a-1',
				to: 'c-1',
				note: 'Line 1\nLine 2\r\n\r\nLine 3'
			}
		};

		const line = opLine(op);
		expect(line).not.toMatch(/[\r\n]/);
		const [parsed] = parseLog(line, 'log-a.md');
		expect(parsed.kind).toBe('tx');
		if (parsed.kind === 'tx') {
			expect(parsed.data.note).toBe('Line 1 Line 2 Line 3');
		}
	});

	it('preserves unknown op kinds as opaque ops and round-trips them', () => {
		const line = '- 2026-12-06T11:00:00.000Z budget b-dev-1 {"limit":"500.00","month":"2026-12"}';
		const parsed = parseLog(line, 'log-future.md');
		expect(parsed).toEqual([
			{
				ts: '2026-12-06T11:00:00.000Z',
				kind: 'budget',
				id: 'b-dev-1',
				data: { limit: '500.00', month: '2026-12' },
				file: 'log-future.md',
				opaque: true
			}
		]);
		expect(opLine(parsed[0])).toBe(line);
	});

	it('ignores garbage, malformed JSON, invalid dates/amounts, and never throws', () => {
		const log = [
			LOG_HEADER,
			'# Money log · Laptop',
			'',
			'just some prose someone typed',
			'- not enough tokens',
			'- not-a-timestamp tx t-1 {"date":"2026-12-06","amount":"10.00","from":"a-1","to":"c-1"}',
			'- 2026-12-06T10:00:00.000Z tx t-bad-json {broken',
			'- 2026-12-06T10:00:00.000Z tx t-arr [1,2,3]',
			'- 2026-12-06T10:00:00.000Z tx t-neg {"date":"2026-12-06","amount":"-5.00","from":"a-1","to":"c-1"}',
			'- 2026-12-06T10:00:00.000Z tx t-zero {"date":"2026-12-06","amount":"0.00","from":"a-1","to":"c-1"}',
			'- 2026-12-06T10:00:00.000Z tx t-baddate {"date":"2026-02-30","amount":"5.00","from":"a-1","to":"c-1"}',
			'- 2026-12-06T10:00:00.000Z account a-bad {"name":"Cash","kind":"crypto","currency":"USD","opening":"0.00"}',
			'- 2026-12-06T10:00:00.000Z account a-bad-dec {"name":"Yen","kind":"asset","currency":"JPY","opening":"10.50"}',
			'- 2026-12-06T10:00:00.000Z book wrong-id {"currency":"USD"}',
			'- 2026-12-06T10:00:00.000Z tx t-good {"amount":"12.50","date":"2026-12-06","from":"a-1","to":"c-1"}'
		].join('\n');

		const parsed = parseLog(log, 'log-dirty.md');
		expect(parsed).toHaveLength(1);
		expect(parsed[0].id).toBe('t-good');
	});
});
