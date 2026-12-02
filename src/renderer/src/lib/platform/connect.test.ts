import { describe, expect, it } from 'vitest';
import { connectSrc } from '../../../../../build-info';
import { canFetchDirect, connectOrigins } from './connect';

describe('connectSrc', () => {
	it('is empty when unset or blank', () => {
		expect(connectSrc(undefined)).toBe('');
		expect(connectSrc('  ')).toBe('');
	});

	it('keeps https origins and local dev origins', () => {
		expect(
			connectSrc(' https://api.example.com  http://localhost:8787 http://127.0.0.1:3000 ')
		).toBe('https://api.example.com http://localhost:8787 http://127.0.0.1:3000');
		expect(connectSrc('https://api.example.com:8443')).toBe('https://api.example.com:8443');
	});

	it('rejects non-local http, paths, wildcards and other schemes', () => {
		for (const bad of [
			'http://api.example.com',
			'http://localhost',
			'https://api.example.com/v1',
			'https://api.example.com/',
			'https://*.example.com',
			'wss://api.example.com',
			"'unsafe-inline'",
			'*'
		]) {
			expect(() => connectSrc(bad), bad).toThrow(/FR5A_CONNECT_SRC/);
		}
	});
});

describe('canFetchDirect', () => {
	const origins = connectOrigins('https://api.example.com http://localhost:8787');

	it('matches by origin', () => {
		expect(canFetchDirect('https://api.example.com/v1/chat', origins)).toBe(true);
		expect(canFetchDirect('http://localhost:8787/stream', origins)).toBe(true);
	});

	it('refuses other origins and bad URLs', () => {
		expect(canFetchDirect('https://api.example.com.evil.test/x', origins)).toBe(false);
		expect(canFetchDirect('http://api.example.com/x', origins)).toBe(false);
		expect(canFetchDirect('http://localhost:9999/x', origins)).toBe(false);
		expect(canFetchDirect('not a url', origins)).toBe(false);
		expect(canFetchDirect('https://api.example.com/x', [])).toBe(false);
	});
});
