import { cp, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FileService } from '../main/fileService';
import type { NoteIndex } from '../main/db';
import type { NoteMeta } from './types';
import { isHidden } from '../renderer/src/lib/harness/privacy';
import { parseNoteLinks, resolveNoteHref } from '../renderer/src/lib/linkedNotes';
import { parseCanvas, serializeCanvas } from '../renderer/src/lib/maps/canvas';

/**
 * The vault rulebook (`docs/vault-format.md`) checked against the app: the
 * fixture vault `fixtures/vault/` must read exactly as
 * `fixtures/vault.expected.json` says. The agent server runs the same
 * fixtures, so a rule change fails both sides until both are fixed.
 */

// The Android indexer (`buildMeta`) lives in the Capacitor host; its plugins are stubbed.
vi.mock('@capacitor/app', () => ({ App: { addListener: () => ({ remove() {} }) } }));
vi.mock('@capacitor/core', () => ({
	Capacitor: { getPlatform: () => 'android', convertFileSrc: (s: string) => s },
	CapacitorHttp: {},
	registerPlugin: () => ({})
}));
vi.mock('@capacitor/filesystem', () => ({
	Directory: { Data: 'DATA' },
	Encoding: { UTF8: 'utf8' },
	Filesystem: {}
}));
vi.mock('@capacitor/preferences', () => ({ Preferences: {} }));
vi.mock('@aparajita/capacitor-secure-storage', () => ({ SecureStorage: {} }));

const FIXTURES = path.resolve(__dirname, '../../fixtures');
const VAULT = path.join(FIXTURES, 'vault');

type Kind = 'note' | 'chat' | 'map' | 'ignored' | 'trash';
interface Entry {
	kind: Kind;
	agentReadable: boolean;
	title?: string;
	tags?: string[];
	pinned?: boolean;
	locked?: boolean;
	aiLocal?: boolean;
	encrypted?: boolean;
	links?: (string | null)[];
}
interface Expected {
	format: number;
	localOnlyFolders: string[];
	files: Record<string, Entry>;
}

/** In-memory stand-in for the SQLite index (as in fileService.test.ts). */
function memIndex() {
	const notes = new Map<string, NoteMeta>();
	const index = {
		upsert: (m: NoteMeta) => notes.set(m.id, m),
		remove: (id: string) => notes.delete(id),
		removeUnder: () => {},
		clear: () => notes.clear()
	};
	return { notes, index: index as unknown as NoteIndex };
}

async function filesUnder(dir: string, base = dir): Promise<string[]> {
	const out: string[] = [];
	for (const e of await readdir(dir, { withFileTypes: true })) {
		const full = path.join(dir, e.name);
		if (e.isDirectory()) out.push(...(await filesUnder(full, base)));
		else out.push(path.relative(base, full).split(path.sep).join('/'));
	}
	return out.sort();
}

const fields = (m: NoteMeta) => ({
	title: m.title,
	tags: m.tags,
	pinned: m.pinned,
	locked: m.locked,
	aiLocal: !!m.aiLocal,
	encrypted: !!m.encrypted
});

const want = (e: Entry) => ({
	title: e.title,
	tags: e.tags,
	pinned: e.pinned,
	locked: e.locked,
	aiLocal: e.aiLocal,
	encrypted: e.encrypted
});

let expected: Expected;
let root: string;
let svc: FileService;
let indexed: Map<string, NoteMeta>;
let trash: NoteMeta[];

beforeAll(async () => {
	expected = JSON.parse(await readFile(path.join(FIXTURES, 'vault.expected.json'), 'utf8'));
	root = await mkdtemp(path.join(tmpdir(), 'fr5a-vault-'));
	await cp(VAULT, root, { recursive: true });
	const mem = memIndex();
	indexed = mem.notes;
	svc = new FileService(root, mem.index, () => {});
	await svc.start();
	trash = await svc.listTrash();
});

afterAll(async () => {
	await svc?.stop();
	if (root) await rm(root, { recursive: true, force: true });
});

const entries = () => Object.entries(expected.files);
const readable = (kind: Kind) => kind === 'note' || kind === 'chat';

describe('vault rulebook conformance (format 1)', () => {
	it('is format 1 and lists every fixture file exactly once', async () => {
		expect(expected.format).toBe(1);
		expect(Object.keys(expected.files).sort()).toEqual(await filesUnder(VAULT));
	});

	it('desktop indexer: notes and saved chats, nothing else', () => {
		const ids = entries()
			.filter(([, e]) => readable(e.kind))
			.map(([p]) => p)
			.sort();
		expect([...indexed.keys()].sort()).toEqual(ids);
		for (const [p, e] of entries()) {
			if (!readable(e.kind)) continue;
			const meta = indexed.get(p);
			expect(meta && fields(meta), p).toEqual(want(e));
		}
	});

	it('desktop trash listing', () => {
		const ids = entries()
			.filter(([, e]) => e.kind === 'trash')
			.map(([p]) => p);
		expect(trash.map((m) => m.id).sort()).toEqual(ids.sort());
		for (const m of trash) expect(fields(m), m.id).toEqual(want(expected.files[m.id]));
	});

	it('Android indexer (buildMeta) reads the same', async () => {
		const { buildMeta } = await import('../renderer/src/lib/platform/api.capacitor');
		for (const [p, e] of entries()) {
			if (!readable(e.kind) && e.kind !== 'trash') continue;
			const raw = await readFile(path.join(VAULT, p), 'utf8');
			expect(fields(buildMeta(p, p, raw, 0)), p).toEqual(want(e));
		}
	});

	it('note links resolve as listed', async () => {
		const notes = [...indexed.values()];
		for (const [p, e] of entries()) {
			if (!readable(e.kind)) continue;
			const raw = await readFile(path.join(VAULT, p), 'utf8');
			const links = e.encrypted ? [] : parseNoteLinks(raw);
			expect(
				links.map((l) => resolveNoteHref(notes, l.target, p)?.id ?? null),
				p
			).toEqual(e.links);
		}
	});

	it('maps parse and round-trip byte for byte', async () => {
		for (const [p, e] of entries()) {
			if (e.kind !== 'map') continue;
			const text = await readFile(path.join(VAULT, p), 'utf8');
			const parsed = parseCanvas(text);
			expect(serializeCanvas(parsed.doc, parsed.skipped), p).toBe(text);
		}
	});

	it('agentReadable: a note or chat, not encrypted, not hidden from AI', () => {
		for (const [p, e] of entries()) {
			const meta = indexed.get(p);
			const ok =
				readable(e.kind) &&
				!!meta &&
				!meta.encrypted &&
				!isHidden(meta, expected.localOnlyFolders) &&
				!p.startsWith('.fr5a/sessions/device/');
			expect(ok, p).toBe(e.agentReadable);
		}
	});
});
