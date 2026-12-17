import type {
	ExtAiAccess,
	ExtensionHost,
	ExtNote,
	FolderPrivacy
} from '../../../src/shared/extApi';

export interface TestNote {
	id: string;
	text: string;
	mtime: number;
	encrypted: boolean;
	aiLocal: boolean;
}

export interface InitialTestNote {
	text: string;
	mtime?: number;
	encrypted?: boolean;
	aiLocal?: boolean;
}

export interface TestHostOptions {
	platform?: string;
	layout?: 'phone' | 'tablet' | 'desktop';
	touch?: boolean;
	encryptionReady?: boolean;
	locked?: boolean;
	initialState?: unknown;
	initialNotes?: Record<string, string | InitialTestNote>;
	encryptedFolders?: string[];
	hiddenFolders?: string[];
	writeEmitsChanged?: boolean;
}

export interface TestHost extends ExtensionHost {
	readonly notesMap: Map<string, TestNote>;
	readonly folders: Set<string>;
	owned: string[];
	readonly ownHistory: string[][];
	readonly reads: string[];
	readonly writes: { id: string; text: string }[];
	readonly creates: { folder: string; fileName: string; id: string; text: string }[];
	readonly notifications: { kind: 'ok' | 'error'; text: string }[];
	readonly stateSaves: unknown[];
	savedState: unknown;
	encryptionReady: boolean;
	isLocked: boolean;
	unlockResult: boolean;
	/** Folders the extension last kept from the AI (`host.ai.block`). */
	aiBlocked: string[];
	/** What `host.ai.access()` answers. */
	aiAccess: ExtAiAccess;
	forceReadLockedError: boolean;
	writeEmitsChanged: boolean;
	onUnlock: (() => boolean | Promise<boolean>) | null;
	onWrite: ((id: string, text: string) => void | Promise<void>) | null;
	putExternal(
		id: string,
		text: string,
		opts?: { encrypted?: boolean; aiLocal?: boolean; mtime?: number; emit?: boolean }
	): TestNote;
	removeExternal(id: string, emit?: boolean): void;
	setLocked(next: boolean, emit?: boolean): void;
	emitChanged(): void;
	setLayout(layout: 'phone' | 'tablet' | 'desktop', touch?: boolean): void;
	resetReads(): void;
}

export function createVaultLockedError(): Error {
	const err = new Error('Vault is locked');
	err.name = 'VaultLockedError';
	return err;
}

function cleanPath(path: string): string {
	return path
		.replace(/\\/g, '/')
		.replace(/^\/+|\/+$/g, '')
		.replace(/\/+/g, '/');
}

function isUnder(path: string, folder: string): boolean {
	if (!folder) return true;
	return path === folder || path.startsWith(`${folder}/`);
}

function titleOf(id: string, text: string, encrypted: boolean): string {
	if (encrypted) {
		return id.replace(/^.*\//, '').replace(/\.md$/i, '');
	}
	for (const line of text.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith('<!--')) continue;
		return trimmed.replace(/^#+\s*/, '');
	}
	return id.replace(/^.*\//, '').replace(/\.md$/i, '');
}

function addParentFolders(folders: Set<string>, path: string): void {
	const segs = cleanPath(path).split('/').filter(Boolean);
	for (let i = 1; i < segs.length; i++) {
		folders.add(segs.slice(0, i).join('/'));
	}
}

function cloneJson<T>(value: T): T {
	if (value === undefined || value === null) return value;
	return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * In-memory `ExtensionHost` test double mirroring `installed.svelte.ts`
 * semantics (notes map, mtimes, folder privacy, encryption, lock/unlock, state).
 */
export function createTestHost(opts: TestHostOptions = {}): TestHost {
	let clock = 1;
	const files = new Map<string, TestNote>();
	const folders = new Set<string>();
	const encryptedFolders = new Set<string>(
		(opts.encryptedFolders ?? []).map(cleanPath).filter(Boolean)
	);
	const hiddenFolders = new Set<string>((opts.hiddenFolders ?? []).map(cleanPath).filter(Boolean));
	const changeListeners = new Set<() => void>();
	const layoutListeners = new Set<() => void>();
	const backListeners = new Set<() => boolean>();

	let curLayout: 'phone' | 'tablet' | 'desktop' = opts.layout ?? 'desktop';
	let curTouch = opts.touch ?? false;

	const isFolderHidden = (dir: string): boolean => {
		const clean = cleanPath(dir);
		for (const f of hiddenFolders) {
			if (isUnder(clean, f)) return true;
		}
		return false;
	};

	const isFolderPendingEncrypted = (dir: string): boolean => {
		const clean = cleanPath(dir);
		for (const f of encryptedFolders) {
			if (isUnder(clean, f)) return true;
		}
		return false;
	};

	const notesUnder = (dir: string): TestNote[] => {
		const clean = cleanPath(dir);
		const out: TestNote[] = [];
		for (const note of files.values()) {
			const lastSlash = note.id.lastIndexOf('/');
			const parent = lastSlash === -1 ? '' : note.id.slice(0, lastSlash);
			if (clean === '' || isUnder(parent, clean)) out.push(note);
		}
		return out;
	};

	const isFolderEncrypted = (dir: string): boolean => {
		const clean = cleanPath(dir);
		const under = notesUnder(clean);
		if (under.length > 0) return under.every((n) => n.encrypted);
		return isFolderPendingEncrypted(clean);
	};

	if (opts.initialNotes) {
		for (const [rawId, entry] of Object.entries(opts.initialNotes)) {
			const id = cleanPath(rawId);
			const init = typeof entry === 'string' ? { text: entry } : entry;
			const lastSlash = id.lastIndexOf('/');
			const parent = lastSlash === -1 ? '' : id.slice(0, lastSlash);
			const mtime = init.mtime ?? ++clock;
			if (mtime > clock) clock = mtime;
			files.set(id, {
				id,
				text: init.text,
				mtime,
				encrypted: init.encrypted ?? isFolderPendingEncrypted(parent),
				aiLocal: init.aiLocal ?? isFolderHidden(parent)
			});
			addParentFolders(folders, id);
		}
	}

	const emitChanged = (): void => {
		for (const cb of [...changeListeners]) cb();
	};

	const testHost: TestHost = {
		api: 1,
		extId: 'money',
		platform: opts.platform ?? 'linux',
		notesMap: files,
		folders,
		owned: [],
		ownHistory: [],
		reads: [],
		writes: [],
		creates: [],
		notifications: [],
		stateSaves: [],
		savedState: opts.initialState !== undefined ? cloneJson(opts.initialState) : null,
		encryptionReady: opts.encryptionReady ?? true,
		isLocked: opts.locked ?? false,
		unlockResult: true,
		aiBlocked: [],
		aiAccess: 'all',
		forceReadLockedError: false,
		writeEmitsChanged: opts.writeEmitsChanged ?? true,
		onUnlock: null,
		onWrite: null,

		notes: {
			list(): ExtNote[] {
				return [...files.values()].map((n) => ({
					id: n.id,
					title: titleOf(n.id, n.text, n.encrypted),
					mtime: n.mtime,
					encrypted: n.encrypted,
					aiLocal: n.aiLocal
				}));
			},

			async read(id: string): Promise<string> {
				const clean = cleanPath(id);
				testHost.reads.push(clean);
				const note = files.get(clean);
				if (!note) throw new Error(`Note not found: ${clean}`);
				if (testHost.forceReadLockedError || (testHost.isLocked && note.encrypted)) {
					throw createVaultLockedError();
				}
				return note.text;
			},

			async write(id: string, text: string): Promise<void> {
				const clean = cleanPath(id);
				if (testHost.onWrite) await testHost.onWrite(clean, text);
				const note = files.get(clean);
				if (!note) throw new Error(`Note not found: ${clean}`);
				note.text = text;
				note.mtime = ++clock;
				testHost.writes.push({ id: clean, text });
				if (testHost.writeEmitsChanged) emitChanged();
			},

			async create(folder: string, fileName: string, text: string): Promise<string> {
				const dir = cleanPath(folder);
				const stem = fileName.replace(/\.md$/i, '').trim() || 'Untitled';
				const id = dir ? `${dir}/${stem}.md` : `${stem}.md`;
				const hidden = isFolderHidden(dir);
				const encrypted = isFolderEncrypted(dir) || isFolderPendingEncrypted(dir);
				if (encrypted && !testHost.encryptionReady) {
					throw new Error('Encryption key is required to create a note in an encrypted folder.');
				}
				if (dir) {
					addParentFolders(folders, `${dir}/x`);
					folders.add(dir);
				}
				const storedText =
					hidden && !/^<!-- ai: local -->$/m.test(text) ? `<!-- ai: local -->\n${text}` : text;
				const note: TestNote = {
					id,
					text: storedText,
					mtime: ++clock,
					encrypted,
					aiLocal: hidden
				};
				files.set(id, note);
				for (const f of [...encryptedFolders]) {
					if (isUnder(dir, f)) encryptedFolders.delete(f);
				}
				testHost.creates.push({ folder: dir, fileName, id, text });
				emitChanged();
				return id;
			},

			async createFolder(path: string): Promise<void> {
				const clean = cleanPath(path);
				if (!clean) return;
				const segs = clean.split('/');
				let prefix = '';
				for (const seg of segs) {
					prefix = prefix ? `${prefix}/${seg}` : seg;
					folders.add(prefix);
				}
			},

			onChanged(cb: () => void): () => void {
				changeListeners.add(cb);
				return () => {
					changeListeners.delete(cb);
				};
			},

			own(next: string[]): void {
				const cleaned = next.map(cleanPath).filter(Boolean);
				testHost.owned = cleaned;
				testHost.ownHistory.push(cleaned);
			}
		},

		privacy: {
			folder(path: string): FolderPrivacy {
				const clean = cleanPath(path);
				return {
					encrypted: isFolderEncrypted(clean),
					hiddenFromAi: isFolderHidden(clean)
				};
			},

			async setEncrypted(path: string, on: boolean): Promise<boolean> {
				const clean = cleanPath(path);
				if (!testHost.encryptionReady) return false;
				if (!on && testHost.isLocked) {
					const unlocked = await testHost.privacy.unlock();
					if (!unlocked) return false;
				}
				const under = notesUnder(clean);
				for (const n of under) {
					n.encrypted = on;
					n.mtime = ++clock;
				}
				if (on) {
					if (under.length === 0) encryptedFolders.add(clean);
				} else {
					encryptedFolders.delete(clean);
				}
				emitChanged();
				return true;
			},

			async setHiddenFromAi(path: string, on: boolean): Promise<boolean> {
				const clean = cleanPath(path);
				if (on) {
					if (!testHost.encryptionReady) return false;
					hiddenFolders.add(clean);
					const under = notesUnder(clean);
					for (const n of under) {
						n.aiLocal = true;
						n.encrypted = true;
						n.mtime = ++clock;
					}
					if (under.length === 0) encryptedFolders.add(clean);
					emitChanged();
					return true;
				}
				hiddenFolders.delete(clean);
				for (const n of notesUnder(clean)) {
					n.aiLocal = false;
					n.mtime = ++clock;
				}
				emitChanged();
				return true;
			},

			encryptionReady(): boolean {
				return testHost.encryptionReady;
			},

			locked(): boolean {
				return testHost.isLocked;
			},

			async unlock(): Promise<boolean> {
				const ok = testHost.onUnlock ? await testHost.onUnlock() : testHost.unlockResult;
				if (ok) testHost.isLocked = false;
				return ok;
			}
		},

		state: {
			async load<T>(): Promise<T | null> {
				return testHost.savedState === null ? null : cloneJson(testHost.savedState as T);
			},
			async save(value: unknown): Promise<void> {
				const copy = value === null ? null : cloneJson(value);
				testHost.savedState = copy;
				testHost.stateSaves.push(copy);
			}
		},

		ai: {
			block(folders: string[]): void {
				testHost.aiBlocked = [...folders];
			},
			access() {
				return testHost.aiAccess;
			}
		},

		ui: {
			notify(kind: 'ok' | 'error', text: string): void {
				testHost.notifications.push({ kind, text });
			},
			async confirm(): Promise<boolean> {
				return true;
			},
			async prompt(): Promise<string | null> {
				return null;
			},
			layout(): 'phone' | 'tablet' | 'desktop' {
				return curLayout;
			},
			touch(): boolean {
				return curTouch;
			},
			onLayout(cb: () => void): () => void {
				layoutListeners.add(cb);
				return () => {
					layoutListeners.delete(cb);
				};
			},
			onBack(cb: () => boolean): () => void {
				backListeners.add(cb);
				return () => {
					backListeners.delete(cb);
				};
			},
			showView(): void {
				// No-op in headless test host.
			}
		},

		files: {
			async save(): Promise<'saved' | 'downloaded' | null> {
				return 'saved';
			},
			async pick(): Promise<{ name: string; text: string } | null> {
				return null;
			}
		},

		async load<T = unknown>(): Promise<T> {
			throw new Error('Dynamic extension module loading is not configured in testHost');
		},

		putExternal(
			rawId: string,
			text: string,
			noteOpts: { encrypted?: boolean; aiLocal?: boolean; mtime?: number; emit?: boolean } = {}
		): TestNote {
			const id = cleanPath(rawId);
			const lastSlash = id.lastIndexOf('/');
			const parent = lastSlash === -1 ? '' : id.slice(0, lastSlash);
			const mtime = noteOpts.mtime ?? ++clock;
			if (mtime > clock) clock = mtime;
			const existing = files.get(id);
			const note: TestNote = {
				id,
				text,
				mtime,
				encrypted: noteOpts.encrypted ?? existing?.encrypted ?? isFolderPendingEncrypted(parent),
				aiLocal: noteOpts.aiLocal ?? existing?.aiLocal ?? isFolderHidden(parent)
			};
			files.set(id, note);
			addParentFolders(folders, id);
			if (noteOpts.emit !== false) emitChanged();
			return note;
		},

		removeExternal(rawId: string, emit = true): void {
			const id = cleanPath(rawId);
			files.delete(id);
			if (emit) emitChanged();
		},

		setLocked(next: boolean, emit = true): void {
			testHost.isLocked = next;
			if (emit) emitChanged();
		},

		emitChanged,

		setLayout(layout: 'phone' | 'tablet' | 'desktop', touch = curTouch): void {
			curLayout = layout;
			curTouch = touch;
			for (const cb of [...layoutListeners]) cb();
		},

		resetReads(): void {
			testHost.reads.length = 0;
		}
	};

	return testHost;
}
