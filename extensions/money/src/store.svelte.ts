import type { ExtensionHost, ExtNote, FolderPrivacy } from '../../../src/shared/extApi';
import { DEFAULT_CURRENCY, toDecimal } from './ledger/amount';
import {
	newId,
	newLog,
	opLine,
	parseLog,
	type AccountData,
	type BookData,
	type CategoryData,
	type DelOp,
	type KnownOp,
	type Op,
	type PresetData,
	type BudgetData,
	type ReconData,
	type TxData
} from './ledger/ops';
import {
	accountData,
	balance as computeBalance,
	fold,
	lastRecon,
	reconcile as reconcileOps,
	sortAccounts,
	totals as computeTotals,
	type Account,
	type Category,
	type Ledger,
	type Preset,
	type Recon,
	type Tx
} from './ledger/state';
import { budgetData } from './ledger/budgets';
import type { ImportCreate, ImportTx } from './csv/map';
import { blockedFolders, cleanBookNames, cleanRootPath, DEFAULT_ROOT } from './root';
import { defaultFilter, localDate, type TxFilter } from './ui/filters';

export { cleanRootPath, DEFAULT_ROOT };

const DEVICE_ID_RE = /^[0-9a-z]{4}$/;
const LOG_FILE_RE = /^log-.+\.md$/;
const DEVICE_SPACE = 36 ** 4;
const WRITE_FRAME_MS = 16;
const WRITE_INTERVAL_MS = 300;
const MAX_UNDO = 50;

const PLATFORM_LABELS: Readonly<Record<string, string>> = {
	linux: 'Linux',
	darwin: 'macOS',
	win32: 'Windows',
	android: 'Android',
	ios: 'iOS',
	web: 'Web'
};

/** Home-screen widget settings (per device; `widget.ts`). No `book`: the widget is off. */
export interface MoneyWidgetState {
	book?: string;
	showBalances?: boolean;
	/** Up to two account ids whose balances the widget lists after the totals. */
	accounts?: string[];
	/** The user agreed to keep an encrypted book's balances unencrypted in the widget. */
	plainBalances?: boolean;
}

function cleanWidgetState(raw: MoneyWidgetState): MoneyWidgetState {
	const w: MoneyWidgetState = {};
	if (typeof raw.book === 'string') w.book = raw.book;
	if (typeof raw.showBalances === 'boolean') w.showBalances = raw.showBalances;
	if (Array.isArray(raw.accounts))
		w.accounts = raw.accounts.filter((a) => typeof a === 'string').slice(0, 2);
	if (raw.plainBalances === true) w.plainBalances = true;
	return w;
}

/** Per-device, non-synced extension state stored via `host.state` (never holds ledger data). */
export interface MoneyDeviceState {
	device: string;
	deviceLabel: string;
	root: string;
	lastBook?: string;
	lastFrom?: string;
	widget?: MoneyWidgetState;
	/** Bank CSV column mappings, keyed `<book>/<account id>` (opaque here; `csv/map.ts` checks them). */
	csvMappings?: Record<string, unknown>;
	/** Books kept out of every AI chat on this device (`host.ai.block`), by name. */
	aiBlocked?: string[];
}

export interface BookInfo {
	/** Folder name under `root`, e.g. `'Personal'`. */
	name: string;
	/** Workspace-relative folder path, e.g. `'Money/Personal'`. */
	folder: string;
	/** Indexed `log-*.md` notes inside this book. */
	logs: ExtNote[];
	/** Effective folder encryption flag from `host.privacy.folder()`. */
	encrypted: boolean;
	/** Effective folder AI-privacy flag from `host.privacy.folder()`. */
	hiddenFromAi: boolean;
}

export interface CreateBookOptions {
	currency?: string;
	encrypted?: boolean;
	hiddenFromAi?: boolean;
}

export interface EntityDataMap {
	account: AccountData;
	category: CategoryData;
	preset: PresetData;
	tx: TxData;
	recon: ReconData;
	budget: BudgetData;
}

export type EntityKind = keyof EntityDataMap;

const ID_PREFIX: Readonly<Record<EntityKind, string>> = {
	account: 'a',
	category: 'c',
	preset: 'p',
	tx: 't',
	recon: 'r',
	budget: 'b'
};

interface FileCacheEntry {
	mtime: number;
	ops: Op[];
	text?: string;
}

type UndoOpTemplate =
	| { kind: 'book'; id: 'book'; data: BookData }
	| { kind: 'account'; id: string; data: AccountData }
	| { kind: 'category'; id: string; data: CategoryData }
	| { kind: 'preset'; id: string; data: PresetData }
	| { kind: 'tx'; id: string; data: TxData }
	| { kind: 'recon'; id: string; data: ReconData }
	| { kind: 'budget'; id: string; data: BudgetData }
	| { kind: 'del'; id: string; data: Record<string, never> };

export const DEFAULT_ACCOUNTS: readonly { name: string; kind: 'asset' | 'liability' }[] = [
	{ name: 'Cash', kind: 'asset' },
	{ name: 'Bank', kind: 'asset' },
	{ name: 'Credit card', kind: 'liability' }
];

export const DEFAULT_CATEGORIES: readonly { name: string; kind: 'expense' | 'income' }[] = [
	{ name: 'Groceries', kind: 'expense' },
	{ name: 'Eating out', kind: 'expense' },
	{ name: 'Transport', kind: 'expense' },
	{ name: 'Bills', kind: 'expense' },
	{ name: 'Shopping', kind: 'expense' },
	{ name: 'Health', kind: 'expense' },
	{ name: 'Fun', kind: 'expense' },
	{ name: 'Other', kind: 'expense' },
	{ name: 'Salary', kind: 'income' },
	{ name: 'Other income', kind: 'income' }
];

function emptyLedger(currency = DEFAULT_CURRENCY): Ledger {
	return {
		book: { currency },
		accounts: new Map(),
		categories: new Map(),
		presets: new Map(),
		txs: new Map(),
		recons: new Map(),
		budgets: new Map()
	};
}

function toIso(ms: number): string {
	return new Date(ms).toISOString();
}

function generateDeviceId(): string {
	let n: number;
	if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
		const buf = new Uint32Array(1);
		crypto.getRandomValues(buf);
		n = buf[0] % DEVICE_SPACE;
	} else {
		n = Math.floor(Math.random() * DEVICE_SPACE);
	}
	return n.toString(36).padStart(4, '0');
}

function defaultDeviceLabel(platform: string): string {
	const key = platform.trim().toLowerCase();
	if (Object.prototype.hasOwnProperty.call(PLATFORM_LABELS, key)) {
		return PLATFORM_LABELS[key];
	}
	return key ? key[0].toUpperCase() + key.slice(1) : 'Device';
}

export function normalizeCurrencyCode(value: string | undefined): string {
	const clean = (value ?? '').trim().toUpperCase();
	return clean || DEFAULT_CURRENCY;
}

export function validateBookName(name: string, existing: readonly BookInfo[]): string | null {
	const clean = name.trim();
	if (!clean) return 'Enter a book name.';
	if (clean.includes('/') || clean.includes('\\')) return 'Book name cannot contain slashes.';
	if (clean.startsWith('.')) return 'Book name cannot start with a dot.';
	const lower = clean.toLowerCase();
	if (existing.some((b) => b.name.toLowerCase() === lower)) {
		return 'A book with that name already exists.';
	}
	return null;
}

function isVaultLockedError(err: unknown): boolean {
	return (
		typeof err === 'object' &&
		err !== null &&
		(err as { name?: unknown }).name === 'VaultLockedError'
	);
}

function appendLines(base: string, lines: string): string {
	if (!base) return lines;
	return base.endsWith('\n') ? base + lines : `${base}\n${lines}`;
}

function baseName(id: string): string {
	const slash = id.lastIndexOf('/');
	return slash === -1 ? id : id.slice(slash + 1);
}

function snapshotEntityForUndo(
	ledger: Ledger,
	id: string
): { template: UndoOpTemplate; ts: string | null } {
	if (id === 'book') {
		return {
			template: { kind: 'book', id: 'book', data: { currency: ledger.book.currency } },
			ts: ledger.book.ts ?? null
		};
	}

	const acc = ledger.accounts.get(id);
	if (acc) {
		return { template: { kind: 'account', id, data: accountData(acc) }, ts: acc.ts };
	}

	const cat = ledger.categories.get(id);
	if (cat) {
		const data: CategoryData = { name: cat.name, kind: cat.kind };
		if (cat.archived) data.archived = true;
		return { template: { kind: 'category', id, data }, ts: cat.ts };
	}

	const preset = ledger.presets.get(id);
	if (preset) {
		const data: PresetData = { name: preset.name, sign: preset.sign };
		if (preset.amount !== undefined) data.amount = preset.amount;
		if (preset.from !== undefined) data.from = preset.from;
		if (preset.to !== undefined) data.to = preset.to;
		if (preset.note !== undefined) data.note = preset.note;
		return { template: { kind: 'preset', id, data }, ts: preset.ts };
	}

	const tx = ledger.txs.get(id);
	if (tx) {
		const fromCur = ledger.accounts.get(tx.from)?.currency ?? null;
		const toCur = ledger.accounts.get(tx.to)?.currency ?? null;
		const amountCur = fromCur ?? toCur ?? ledger.book.currency;
		const data: TxData = {
			date: tx.date,
			amount: toDecimal(tx.amount, amountCur),
			from: tx.from,
			to: tx.to
		};
		if (tx.toAmount !== undefined) {
			const toAmountCur = toCur ?? amountCur;
			data.toAmount = toDecimal(tx.toAmount, toAmountCur);
		}
		if (tx.note !== undefined) data.note = tx.note;
		if (tx.recon !== undefined) data.recon = tx.recon;
		return { template: { kind: 'tx', id, data }, ts: tx.ts };
	}

	const recon = ledger.recons.get(id);
	if (recon) {
		const cur = ledger.accounts.get(recon.account)?.currency ?? ledger.book.currency;
		const data: ReconData = {
			account: recon.account,
			date: recon.date,
			balance: toDecimal(recon.balance, cur)
		};
		if (recon.adjustment !== undefined) data.adjustment = recon.adjustment;
		return { template: { kind: 'recon', id, data }, ts: recon.ts };
	}

	const budget = ledger.budgets.get(id);
	if (budget) {
		return { template: { kind: 'budget', id, data: budgetData(budget) }, ts: budget.ts };
	}

	return { template: { kind: 'del', id, data: {} }, ts: null };
}

function buildTypedOp<K extends EntityKind>(
	kind: K,
	id: string,
	ts: string,
	data: EntityDataMap[K],
	file: string
): KnownOp {
	switch (kind) {
		case 'account':
			return { ts, kind: 'account', id, data: { ...(data as AccountData) }, file };
		case 'category':
			return { ts, kind: 'category', id, data: { ...(data as CategoryData) }, file };
		case 'preset':
			return { ts, kind: 'preset', id, data: { ...(data as PresetData) }, file };
		case 'tx':
			return { ts, kind: 'tx', id, data: { ...(data as TxData) }, file };
		case 'recon':
			return { ts, kind: 'recon', id, data: { ...(data as ReconData) }, file };
		case 'budget': {
			const b = data as BudgetData;
			return { ts, kind: 'budget', id, data: { ...b, categories: [...b.categories] }, file };
		}
	}
}

function instantiateUndoOp(template: UndoOpTemplate, ts: string, file: string): KnownOp {
	switch (template.kind) {
		case 'book':
			return { ts, kind: 'book', id: 'book', data: { ...template.data }, file };
		case 'account':
			return { ts, kind: 'account', id: template.id, data: { ...template.data }, file };
		case 'category':
			return { ts, kind: 'category', id: template.id, data: { ...template.data }, file };
		case 'preset':
			return { ts, kind: 'preset', id: template.id, data: { ...template.data }, file };
		case 'tx':
			return { ts, kind: 'tx', id: template.id, data: { ...template.data }, file };
		case 'recon':
			return { ts, kind: 'recon', id: template.id, data: { ...template.data }, file };
		case 'budget':
			return {
				ts,
				kind: 'budget',
				id: template.id,
				data: { ...template.data, categories: [...template.data.categories] },
				file
			};
		case 'del':
			return { ts, kind: 'del', id: template.id, data: {}, file };
	}
}

export class MoneyStore {
	readonly #host: ExtensionHost;

	/** True once device state has loaded and the initial book (if any) has been opened. */
	ready = $state(false);
	/** True while reading logs for the active book. */
	loading = $state(false);
	/** Discovered books under `root`. */
	books = $state.raw<BookInfo[]>([]);
	/** Currently selected book name (folder name under `root`), or `null` when none exist. */
	activeBook = $state<string | null>(null);
	/** Folded ledger of the active book (empty while locked or when no book is open). */
	ledger = $state.raw<Ledger>(emptyLedger());
	/** Per-currency net totals of non-archived accounts in the active book. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain snapshot replaced via $state.raw
	totals = $state.raw<Map<string, number>>(new Map());
	/** True when the active book is encrypted and the host vault is locked. */
	locked = $state(false);
	/** Effective privacy of the active book folder (`host.privacy.folder`). */
	activePrivacy = $state.raw<FolderPrivacy>({ encrypted: false, hiddenFromAi: false });
	/** True when host encryption is enabled with a key ready. */
	encryptionReady = $state(false);
	/** True when `undoLast()` has an entry to undo in the active book. */
	canUndo = $state(false);
	/** Most recent user-visible error message, if any. */
	error = $state<string | null>(null);

	/** Per-device config (mirrored in `host.state`). */
	device = $state('');
	deviceLabel = $state('');
	root = $state(DEFAULT_ROOT);
	lastFrom = $state<string | undefined>(undefined);
	/** Books kept out of every AI chat on this device, by name. */
	aiBlocked = $state.raw<string[]>([]);
	widget = $state.raw<MoneyWidgetState | undefined>(undefined);
	#csvMappings: Record<string, unknown> = {};

	/** Transactions viewer filters, kept while the view is open. */
	txFilter = $state.raw<TxFilter>(defaultFilter());

	/** Reactive host layout mirror. */
	layout = $state<'phone' | 'tablet' | 'desktop'>('desktop');
	touch = $state(false);
	/** Local calendar date (`YYYY-MM-DD`), refreshed on focus/changes so labels stay current past midnight. */
	today = $state(localDate());
	/** Increments whenever a book finishes a full load so entry forms re-initialize from the new ledger. */
	bookVersion = $state(0);

	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- internal log cache, never read directly by templates
	readonly #fileCache = new Map<string, FileCacheEntry>();
	#undoStack: UndoOpTemplate[][] = [];
	/** Batch id of the newest undo entry: commits with the same batch join that entry. */
	#undoBatch: string | null = null;
	#pendingOps: Op[] = [];
	#writeTimer: ReturnType<typeof setTimeout> | null = null;
	#writeChain: Promise<void> = Promise.resolve();
	#stateChain: Promise<void> = Promise.resolve();
	#writing = false;
	#lastWriteAt = -Infinity;
	#myLogText: string | null = null;
	#myLogExists = false;
	#lastTsMs = 0;
	#loadSeq = 0;
	#lastBook: string | undefined = undefined;
	#needsResync = false;
	#destroyed = false;
	#offChanged: (() => void) | null = null;
	#offLayout: (() => void) | null = null;
	readonly #initPromise: Promise<void>;

	constructor(host: ExtensionHost) {
		this.#host = host;
		this.layout = host.ui.layout();
		this.touch = host.ui.touch();
		this.encryptionReady = host.privacy.encryptionReady();

		// Claim the default root folder immediately so Money notes stay out of the sidebar from tick 0.
		host.notes.own([this.root]);

		this.#offChanged = host.notes.onChanged(() => {
			void this.#handleNotesChanged();
		});
		this.#offLayout = host.ui.onLayout(() => {
			this.layout = host.ui.layout();
			this.touch = host.ui.touch();
		});

		this.#initPromise = this.#init();
	}

	/** Re-check the local calendar date (called on focus/visibility changes). */
	refreshToday(): void {
		const next = localDate();
		if (next !== this.today) this.today = next;
	}

	/** Wait for initial device state loading and first book open to finish. */
	whenReady(): Promise<void> {
		return this.#initPromise;
	}

	get activeFolder(): string | null {
		return this.activeBook ? this.bookFolder(this.activeBook) : null;
	}

	get activeBookInfo(): BookInfo | null {
		if (!this.activeBook) return null;
		return this.books.find((b) => b.name === this.activeBook) ?? null;
	}

	get currency(): string {
		return this.ledger.book.currency;
	}

	get myLogFileName(): string {
		return `log-${this.device}.md`;
	}

	/** Accounts in display order (see `moveAccount`). */
	get accounts(): Account[] {
		return sortAccounts(this.ledger.accounts.values());
	}

	get categories(): Category[] {
		return [...this.ledger.categories.values()];
	}

	get presets(): Preset[] {
		return [...this.ledger.presets.values()];
	}

	get txs(): Tx[] {
		return [...this.ledger.txs.values()];
	}

	get recons(): Recon[] {
		return [...this.ledger.recons.values()];
	}

	/** Current minor-unit balance of `accountId`, optionally up to `YYYY-MM-DD`. */
	balanceOf(accountId: string, upTo?: string): number {
		return computeBalance(this.ledger, accountId, upTo);
	}

	/** Workspace-relative folder path for a book name under `root`. */
	bookFolder(name: string): string {
		return `${this.root}/${name}`;
	}

	/** Effective privacy of a book folder from the host. */
	bookPrivacy(bookName: string): FolderPrivacy {
		return this.#host.privacy.folder(this.bookFolder(bookName));
	}

	async #init(): Promise<void> {
		const saved = await this.#host.state.load<Partial<MoneyDeviceState>>();
		if (this.#destroyed) return;

		let dirtyState = false;

		if (typeof saved?.device === 'string' && DEVICE_ID_RE.test(saved.device)) {
			this.device = saved.device;
		} else {
			this.device = generateDeviceId();
			dirtyState = true;
		}

		if (typeof saved?.deviceLabel === 'string' && saved.deviceLabel.trim()) {
			this.deviceLabel = saved.deviceLabel.trim();
		} else {
			this.deviceLabel = defaultDeviceLabel(this.#host.platform);
			dirtyState = true;
		}

		const nextRoot = cleanRootPath(saved?.root);
		if (nextRoot !== this.root) {
			this.root = nextRoot;
			this.#host.notes.own([this.root]);
		}

		if (typeof saved?.lastBook === 'string' && saved.lastBook.trim()) {
			this.#lastBook = saved.lastBook.trim();
		}
		if (typeof saved?.lastFrom === 'string' && saved.lastFrom.trim()) {
			this.lastFrom = saved.lastFrom.trim();
		}
		if (saved?.widget && typeof saved.widget === 'object' && !Array.isArray(saved.widget)) {
			this.widget = cleanWidgetState(saved.widget);
		}

		if (
			saved?.csvMappings &&
			typeof saved.csvMappings === 'object' &&
			!Array.isArray(saved.csvMappings)
		) {
			this.#csvMappings = { ...saved.csvMappings };
		}

		this.aiBlocked = cleanBookNames(saved?.aiBlocked);
		this.#applyAiBlock();

		if (dirtyState) {
			await this.#saveDeviceState();
			if (this.#destroyed) return;
		}

		this.#scanBooks();
		const target =
			(this.#lastBook && this.books.some((b) => b.name === this.#lastBook)
				? this.#lastBook
				: this.books[0]?.name) ?? null;

		if (target) {
			this.activeBook = target;
			await this.#loadActiveBook({ force: true });
		} else {
			this.activeBook = null;
			this.#clearLoadedBook();
		}

		if (this.#destroyed) return;
		this.ready = true;

		if (this.#needsResync) {
			this.#needsResync = false;
			await this.#handleNotesChanged();
		}
	}

	#buildDeviceState(): MoneyDeviceState {
		const data: MoneyDeviceState = {
			device: this.device,
			deviceLabel: this.deviceLabel,
			root: this.root
		};
		const lastBook = this.activeBook ?? this.#lastBook;
		if (lastBook) data.lastBook = lastBook;
		if (this.lastFrom) data.lastFrom = this.lastFrom;
		if (this.widget) data.widget = cleanWidgetState(this.widget);
		if (Object.keys(this.#csvMappings).length > 0) data.csvMappings = { ...this.#csvMappings };
		if (this.aiBlocked.length) data.aiBlocked = [...this.aiBlocked];
		return data;
	}

	#saveDeviceState(): Promise<void> {
		const snapshot = this.#buildDeviceState();
		const run = this.#stateChain.then(() => this.#host.state.save(snapshot));
		this.#stateChain = run.catch(() => {});
		return run;
	}

	#findHostNote(id: string): ExtNote | undefined {
		return this.#host.notes.list().find((n) => n.id === id);
	}

	#scanBooks(): BookInfo[] {
		const notes = this.#host.notes.list();
		const prefix = `${this.root}/`;
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local temporary grouping map
		const grouped = new Map<string, ExtNote[]>();

		for (const note of notes) {
			if (!note.id.startsWith(prefix)) continue;
			const rest = note.id.slice(prefix.length);
			const slash = rest.indexOf('/');
			if (slash <= 0) continue;
			const bookName = rest.slice(0, slash);
			const fileName = rest.slice(slash + 1);
			if (bookName.startsWith('.') || fileName.includes('/') || !LOG_FILE_RE.test(fileName)) {
				continue;
			}
			let list = grouped.get(bookName);
			if (!list) {
				list = [];
				grouped.set(bookName, list);
			}
			list.push(note);
		}

		const nextBooks: BookInfo[] = [...grouped.entries()]
			.sort(
				([a], [b]) => a.localeCompare(b, undefined, { sensitivity: 'base' }) || (a < b ? -1 : 1)
			)
			.map(([name, logs]) => {
				const folder = this.bookFolder(name);
				const priv = this.#host.privacy.folder(folder);
				const sortedLogs = [...logs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
				return {
					name,
					folder,
					logs: sortedLogs,
					encrypted: priv.encrypted,
					hiddenFromAi: priv.hiddenFromAi
				};
			});

		this.books = nextBooks;
		this.encryptionReady = this.#host.privacy.encryptionReady();
		if (this.activeBook) {
			this.activePrivacy = this.#host.privacy.folder(this.bookFolder(this.activeBook));
		} else {
			this.activePrivacy = { encrypted: false, hiddenFromAi: false };
		}
		return nextBooks;
	}

	#clearLoadedBook(): void {
		this.#fileCache.clear();
		this.#undoStack = [];
		this.#undoBatch = null;
		this.canUndo = false;
		this.#myLogText = null;
		this.#myLogExists = false;
		this.locked = false;
		this.ledger = emptyLedger();
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain snapshot replaced via $state.raw
		this.totals = new Map();
		this.activePrivacy = { encrypted: false, hiddenFromAi: false };
		this.bookVersion++;
	}

	#enterLockedState(): void {
		if (this.#writeTimer !== null) {
			clearTimeout(this.#writeTimer);
			this.#writeTimer = null;
		}
		this.#pendingOps = [];
		// Drop all decrypted data from memory whenever the book is locked.
		this.#fileCache.clear();
		this.#undoStack = [];
		this.#undoBatch = null;
		this.canUndo = false;
		this.#myLogText = null;
		this.#myLogExists = false;
		this.ledger = emptyLedger();
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain snapshot replaced via $state.raw
		this.totals = new Map();
		this.locked = true;
		this.loading = false;
		if (this.activeBook) {
			this.activePrivacy = this.#host.privacy.folder(this.bookFolder(this.activeBook));
		}
	}

	#rebuildLedger(): void {
		const allOps: Op[] = [];
		for (const entry of this.#fileCache.values()) {
			const ops = entry.ops;
			for (let i = 0; i < ops.length; i++) {
				allOps.push(ops[i]);
			}
		}
		const next = fold(allOps);
		this.ledger = next;
		this.totals = computeTotals(next);
	}

	async #loadActiveBook(opts: { force?: boolean } = {}): Promise<void> {
		const bookName = this.activeBook;
		if (!bookName) {
			this.#clearLoadedBook();
			return;
		}

		const seq = ++this.#loadSeq;
		const force = Boolean(opts.force);
		if (force) {
			this.#fileCache.clear();
			this.#undoStack = [];
			this.#undoBatch = null;
			this.canUndo = false;
			this.#myLogText = null;
			this.#myLogExists = false;
		}

		const folder = this.bookFolder(bookName);
		const book = this.books.find((b) => b.name === bookName);
		const logs = book?.logs ?? [];
		const priv = this.#host.privacy.folder(folder);
		this.activePrivacy = priv;
		this.encryptionReady = this.#host.privacy.encryptionReady();

		const hasEncrypted = priv.encrypted || logs.some((n) => n.encrypted);
		if (this.#host.privacy.locked() && hasEncrypted) {
			this.#enterLockedState();
			return;
		}

		const myLogId = `${folder}/${this.myLogFileName}`;
		const preserveOwn = this.#pendingOps.length > 0 || this.#writing;

		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local set of current log ids
		const presentIds = new Set(logs.map((n) => n.id));
		let changed = false;
		for (const id of [...this.#fileCache.keys()]) {
			if (presentIds.has(id)) continue;
			if (id === myLogId && preserveOwn) continue;
			this.#fileCache.delete(id);
			if (id === myLogId) {
				this.#myLogExists = false;
				this.#myLogText = null;
			}
			changed = true;
		}

		if (!presentIds.has(myLogId) && !preserveOwn) {
			this.#myLogExists = false;
			this.#myLogText = null;
		}

		const toRead: ExtNote[] = [];
		for (const note of logs) {
			if (note.id === myLogId && preserveOwn) continue;
			const cached = this.#fileCache.get(note.id);
			if (!force && cached && cached.mtime === note.mtime) continue;
			toRead.push(note);
		}

		if (toRead.length === 0 && !changed && !force && !this.locked) {
			return;
		}

		if (toRead.length > 0) this.loading = true;

		try {
			const results = await Promise.all(
				toRead.map(async (note) => ({
					note,
					text: await this.#host.notes.read(note.id)
				}))
			);
			if (seq !== this.#loadSeq || this.#destroyed || this.activeBook !== bookName) return;

			for (const { note, text } of results) {
				if (note.id === myLogId && (this.#pendingOps.length > 0 || this.#writing)) {
					continue;
				}
				const file = baseName(note.id);
				const ops = parseLog(text, file);
				const isOwn = note.id === myLogId;
				this.#fileCache.set(note.id, {
					mtime: note.mtime,
					ops,
					text: isOwn ? text : undefined
				});
				if (isOwn) {
					this.#myLogExists = true;
					this.#myLogText = text;
				}
			}

			this.locked = false;
			this.error = null;
			this.#rebuildLedger();
			if (force) this.bookVersion++;
		} catch (err) {
			if (seq !== this.#loadSeq || this.#destroyed || this.activeBook !== bookName) return;
			if (isVaultLockedError(err)) {
				this.#enterLockedState();
				return;
			}
			const msg = err instanceof Error ? err.message : 'Failed to load book.';
			this.error = msg;
			this.#host.ui.notify('error', msg);
		} finally {
			if (seq === this.#loadSeq) this.loading = false;
		}
	}

	async #handleNotesChanged(): Promise<void> {
		if (this.#destroyed) return;
		this.refreshToday();
		if (!this.ready) {
			this.#needsResync = true;
			return;
		}

		const books = this.#scanBooks();
		const active = this.activeBook;

		if (active && !books.some((b) => b.name === active)) {
			if (this.#pendingOps.length > 0 || this.#writing) {
				// Our own pending write is about to create or update this book's log.
				return;
			}
			const fallback = books[0]?.name ?? null;
			this.activeBook = fallback;
			this.#lastBook = fallback ?? undefined;
			if (fallback) {
				await this.#loadActiveBook({ force: true });
			} else {
				this.#clearLoadedBook();
			}
			return;
		}

		if (!active && books.length > 0) {
			const pick =
				this.#lastBook && books.some((b) => b.name === this.#lastBook)
					? this.#lastBook
					: books[0].name;
			this.activeBook = pick;
			await this.#loadActiveBook({ force: true });
			return;
		}

		if (active) {
			await this.#loadActiveBook({ force: false });
		}
	}

	/** Create a new book under `root`, setting privacy before creating the first log file. */
	async createBook(name: string, opts: CreateBookOptions = {}): Promise<string | null> {
		await this.whenReady();
		if (this.#destroyed) return null;

		this.#scanBooks();
		const nameError = validateBookName(name, this.books);
		if (nameError) {
			this.error = nameError;
			this.#host.ui.notify('error', nameError);
			return null;
		}

		const cleanName = name.trim();
		const currency = normalizeCurrencyCode(opts.currency);
		const wantHidden = Boolean(opts.hiddenFromAi);
		const wantEncrypted = wantHidden || Boolean(opts.encrypted);
		const folder = this.bookFolder(cleanName);

		await this.flush();
		await this.#host.notes.createFolder(folder);

		// Set privacy BEFORE creating the first file so plaintext never lands on disk.
		if (wantHidden) {
			const ok = await this.#host.privacy.setHiddenFromAi(folder, true);
			if (!ok) {
				const msg = 'Set up an encryption key before hiding a book from AI.';
				this.error = msg;
				this.#host.ui.notify('error', msg);
				return null;
			}
			if (!this.#host.privacy.folder(folder).encrypted) {
				const encOk = await this.#host.privacy.setEncrypted(folder, true);
				if (!encOk) {
					const msg = 'Set up an encryption key before encrypting a book.';
					this.error = msg;
					this.#host.ui.notify('error', msg);
					return null;
				}
			}
		} else if (wantEncrypted) {
			const ok = await this.#host.privacy.setEncrypted(folder, true);
			if (!ok) {
				const msg = 'Set up an encryption key before encrypting a book.';
				this.error = msg;
				this.#host.ui.notify('error', msg);
				return null;
			}
		}

		const baseMs = Math.max(Date.now(), this.#lastTsMs + 1);
		const ts = toIso(baseMs);
		this.#lastTsMs = baseMs;
		const file = this.myLogFileName;
		const zero = toDecimal(0, currency);
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local uniqueness guard
		const usedIds = new Set<string>(['book']);
		let seq = 0;
		const uniqueId = (prefix: string): string => {
			let id: string;
			do {
				id = newId(prefix, this.device, baseMs + seq++);
			} while (usedIds.has(id));
			usedIds.add(id);
			return id;
		};

		const initialOps: KnownOp[] = [{ ts, kind: 'book', id: 'book', data: { currency }, file }];
		for (const acc of DEFAULT_ACCOUNTS) {
			initialOps.push({
				ts,
				kind: 'account',
				id: uniqueId('a'),
				data: { name: acc.name, kind: acc.kind, currency, opening: zero },
				file
			});
		}
		for (const cat of DEFAULT_CATEGORIES) {
			initialOps.push({
				ts,
				kind: 'category',
				id: uniqueId('c'),
				data: { name: cat.name, kind: cat.kind },
				file
			});
		}

		const text = `${newLog(this.deviceLabel)}${initialOps.map(opLine).join('\n')}\n`;
		await this.#host.notes.create(folder, file, text);

		this.#scanBooks();
		this.activeBook = cleanName;
		this.#lastBook = cleanName;
		this.error = null;
		this.ledger = emptyLedger(currency);
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain snapshot replaced via $state.raw
		this.totals = new Map();
		await this.#loadActiveBook({ force: true });
		await this.#saveDeviceState();
		return cleanName;
	}

	/** Switch to another book by name, flushing any pending writes first. */
	async openBook(name: string): Promise<boolean> {
		await this.whenReady();
		if (this.#destroyed) return false;

		this.#scanBooks();
		if (!this.books.some((b) => b.name === name)) return false;

		if (this.activeBook === name && !this.locked && this.#fileCache.size > 0) {
			return true;
		}

		await this.flush();
		if (this.activeBook !== name) {
			this.ledger = emptyLedger();
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain snapshot replaced via $state.raw
			this.totals = new Map();
		}
		this.activeBook = name;
		this.#lastBook = name;
		await this.#loadActiveBook({ force: true });
		await this.#saveDeviceState();
		return true;
	}

	/** Prompt the host to unlock the vault and reload the active book if unlocked. */
	async unlock(): Promise<boolean> {
		const ok = await this.#host.privacy.unlock();
		if (!ok || this.#destroyed) return false;
		this.#scanBooks();
		if (this.activeBook) {
			await this.#loadActiveBook({ force: true });
		}
		return !this.locked;
	}

	/** Toggle folder encryption for `bookName`, flushing pending writes first. */
	async setEncrypted(bookName: string, on: boolean): Promise<boolean> {
		await this.whenReady();
		if (this.#destroyed) return false;
		if (bookName === this.activeBook) await this.flush();
		const ok = await this.#host.privacy.setEncrypted(this.bookFolder(bookName), on);
		this.#scanBooks();
		if (this.activeBook === bookName) {
			// Force re-reading our own log even when the write lands in the same mtime tick.
			this.#fileCache.delete(`${this.bookFolder(bookName)}/${this.myLogFileName}`);
			await this.#loadActiveBook({ force: false });
		}
		return ok;
	}

	/** Toggle hiding `bookName` from cloud AI (hiding always encrypts), flushing pending writes first. */
	async setHiddenFromAi(bookName: string, on: boolean): Promise<boolean> {
		await this.whenReady();
		if (this.#destroyed) return false;
		if (bookName === this.activeBook) await this.flush();
		const ok = await this.#host.privacy.setHiddenFromAi(this.bookFolder(bookName), on);
		this.#scanBooks();
		if (this.activeBook === bookName) {
			// Force re-reading our own log so `<!-- ai: local -->` stays reflected in `#myLogText`.
			this.#fileCache.delete(`${this.bookFolder(bookName)}/${this.myLogFileName}`);
			await this.#loadActiveBook({ force: false });
		}
		return ok;
	}

	#applyAiBlock(): void {
		this.#host.ai?.block(blockedFolders(this.root, this.aiBlocked));
	}

	/** True when `book` is kept out of every AI chat on this device. */
	isAiBlocked(book: string): boolean {
		return this.aiBlocked.includes(book);
	}

	/**
	 * Keep a book out of every AI chat on this device (local models too), or let the AI read it
	 * again. Plain folder rule: nothing is encrypted or rewritten, and other devices decide for
	 * themselves.
	 */
	async setAiBlocked(book: string, on: boolean): Promise<void> {
		const next = this.aiBlocked.filter((b) => b !== book);
		if (on) next.push(book);
		this.aiBlocked = next;
		this.#applyAiBlock();
		await this.#saveDeviceState();
	}

	/** Change the workspace root folder holding all Money books. */
	async setRoot(nextRoot: string): Promise<void> {
		await this.whenReady();
		if (this.#destroyed) return;
		const cleaned = cleanRootPath(nextRoot);
		if (cleaned === this.root) return;

		await this.flush();
		this.root = cleaned;
		this.#host.notes.own([this.root]);
		this.#applyAiBlock();
		this.#scanBooks();
		const nextBook =
			(this.#lastBook && this.books.some((b) => b.name === this.#lastBook)
				? this.#lastBook
				: this.books[0]?.name) ?? null;
		this.activeBook = nextBook;
		if (nextBook) {
			this.ledger = emptyLedger();
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain snapshot replaced via $state.raw
			this.totals = new Map();
			await this.#loadActiveBook({ force: true });
		} else {
			this.#clearLoadedBook();
		}
		await this.#saveDeviceState();
	}

	/** Persist the last-used `from` id for fast entry (per device). */
	setLastFrom(id: string | undefined): void {
		const clean = id?.trim() || undefined;
		if (this.lastFrom === clean) return;
		this.lastFrom = clean;
		void this.#saveDeviceState();
	}

	/** Persist a custom device label for future device log headers. */
	setDeviceLabel(label: string): void {
		const clean = label.trim() || defaultDeviceLabel(this.#host.platform);
		if (this.deviceLabel === clean) return;
		this.deviceLabel = clean;
		void this.#saveDeviceState();
	}

	/** The bank CSV mapping saved for `account` in the active book (unchecked), if any. */
	csvMapping(account: string): unknown {
		return this.activeBook ? this.#csvMappings[`${this.activeBook}/${account}`] : undefined;
	}

	/** Remember a bank CSV mapping for `account` in the active book (per device). */
	setCsvMapping(account: string, mapping: unknown): void {
		if (!this.activeBook) return;
		this.#csvMappings = { ...this.#csvMappings, [`${this.activeBook}/${account}`]: mapping };
		void this.#saveDeviceState();
	}

	/** Persist widget preferences (per device). */
	setWidget(widget: MoneyWidgetState | undefined): void {
		this.widget = widget ? cleanWidgetState(widget) : undefined;
		void this.#saveDeviceState();
	}

	#nextTs(afterTs?: string | null): string {
		let minMs = Math.max(Date.now(), this.#lastTsMs + 1);
		if (afterTs) {
			const parsed = Date.parse(afterTs);
			if (!Number.isNaN(parsed) && parsed >= minMs) {
				minMs = parsed + 1;
			}
		}
		this.#lastTsMs = minMs;
		return toIso(minMs);
	}

	#uniqueEntityId(kind: EntityKind): string {
		const prefix = ID_PREFIX[kind];
		const map =
			kind === 'account'
				? this.ledger.accounts
				: kind === 'category'
					? this.ledger.categories
					: kind === 'preset'
						? this.ledger.presets
						: kind === 'tx'
							? this.ledger.txs
							: kind === 'budget'
								? this.ledger.budgets
								: this.ledger.recons;
		let id: string;
		let bump = 0;
		do {
			id = newId(prefix, this.device, Date.now() + bump++);
		} while (map.has(id));
		return id;
	}

	/**
	 * Optimistically apply `ops` to the active book and queue them for coalesced
	 * append to this device's log file.
	 */
	commit(ops: readonly Op[], opts: { recordUndo?: boolean; batch?: string } = {}): void {
		if (ops.length === 0) return;
		if (!this.activeBook) throw new Error('No active book.');
		if (this.locked) throw new Error('Book is locked.');

		const file = this.myLogFileName;
		const myLogId = `${this.bookFolder(this.activeBook)}/${file}`;

		if (opts.recordUndo !== false) {
			// A commit in the same batch as the newest undo entry extends it, so one undo
			// reverts the whole batch; ids it already holds keep their pre-batch version.
			const joined =
				opts.batch !== undefined && opts.batch === this.#undoBatch && this.#undoStack.length > 0
					? this.#undoStack[this.#undoStack.length - 1]
					: null;
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local dedup set
			const seenIds = new Set<string>(joined?.map((t) => t.id) ?? []);
			const inverse: UndoOpTemplate[] = [];
			for (const op of ops) {
				if (seenIds.has(op.id)) continue;
				seenIds.add(op.id);
				inverse.push(snapshotEntityForUndo(this.ledger, op.id).template);
			}
			if (joined) {
				joined.push(...inverse);
			} else if (inverse.length > 0) {
				this.#undoStack.push(inverse);
				this.#undoBatch = opts.batch ?? null;
				if (this.#undoStack.length > MAX_UNDO) {
					this.#undoStack.shift();
				}
				this.canUndo = true;
			}
		}

		const tagged: Op[] = ops.map((op) => ({ ...op, file: op.file ?? file }));

		let entry = this.#fileCache.get(myLogId);
		if (!entry) {
			entry = { mtime: 0, ops: [] };
			this.#fileCache.set(myLogId, entry);
		}
		for (let i = 0; i < tagged.length; i++) {
			entry.ops.push(tagged[i]);
			this.#pendingOps.push(tagged[i]);
		}

		this.#rebuildLedger();
		this.#scheduleWrite();
	}

	/** Add a new entity of any ledger kind and return its generated id. */
	add<K extends EntityKind>(
		kind: K,
		data: EntityDataMap[K],
		opts: { batch?: string } = {}
	): string {
		if (!this.activeBook) throw new Error('No active book.');
		if (this.locked) throw new Error('Book is locked.');
		const id = this.#uniqueEntityId(kind);
		const op = buildTypedOp(kind, id, this.#nextTs(), data, this.myLogFileName);
		this.commit([op], opts);
		return id;
	}

	/** Append a new op with the same `id` to update an existing entity. */
	edit<K extends EntityKind>(
		kind: K,
		id: string,
		data: EntityDataMap[K],
		opts: { batch?: string } = {}
	): void {
		if (!this.activeBook) throw new Error('No active book.');
		if (this.locked) throw new Error('Book is locked.');
		const prevTs = snapshotEntityForUndo(this.ledger, id).ts;
		const op = buildTypedOp(kind, id, this.#nextTs(prevTs), data, this.myLogFileName);
		this.commit([op], opts);
	}

	/** Append a `del` tombstone op for `id`. */
	remove(id: string): void {
		if (!this.activeBook) throw new Error('No active book.');
		if (this.locked) throw new Error('Book is locked.');
		const prevTs = snapshotEntityForUndo(this.ledger, id).ts;
		const op: DelOp = {
			ts: this.#nextTs(prevTs),
			kind: 'del',
			id,
			data: {},
			file: this.myLogFileName
		};
		this.commit([op]);
	}

	/** Update book-level settings (currency). */
	editBook(data: BookData): void {
		if (!this.activeBook) throw new Error('No active book.');
		if (this.locked) throw new Error('Book is locked.');
		const currency = normalizeCurrencyCode(data.currency);
		this.commit([
			{
				ts: this.#nextTs(this.ledger.book.ts),
				kind: 'book',
				id: 'book',
				data: { currency },
				file: this.myLogFileName
			}
		]);
	}

	addAccount(data: AccountData): string {
		return this.add('account', data);
	}
	editAccount(id: string, data: AccountData): void {
		this.edit('account', id, data);
	}
	removeAccount(id: string): void {
		this.remove(id);
	}

	/**
	 * Move an account one place up (`-1`) or down (`1`) in the display order.
	 * Writes an `order` for every account whose position changes, as one commit
	 * (one undo step). Returns false at either end.
	 */
	moveAccount(id: string, delta: -1 | 1): boolean {
		if (!this.activeBook) throw new Error('No active book.');
		if (this.locked) throw new Error('Book is locked.');
		const list = this.accounts;
		const from = list.findIndex((a) => a.id === id);
		const to = from + delta;
		if (from < 0 || to < 0 || to >= list.length) return false;
		[list[from], list[to]] = [list[to], list[from]];
		const file = this.myLogFileName;
		const ops: Op[] = [];
		list.forEach((acc, order) => {
			if (acc.order === order) return;
			ops.push({
				ts: this.#nextTs(acc.ts),
				kind: 'account',
				id: acc.id,
				data: { ...accountData(acc), order },
				file
			});
		});
		this.commit(ops);
		return true;
	}

	addCategory(data: CategoryData): string {
		return this.add('category', data);
	}
	editCategory(id: string, data: CategoryData): void {
		this.edit('category', id, data);
	}
	removeCategory(id: string): void {
		this.remove(id);
	}

	addPreset(data: PresetData): string {
		return this.add('preset', data);
	}
	editPreset(id: string, data: PresetData): void {
		this.edit('preset', id, data);
	}
	removePreset(id: string): void {
		this.remove(id);
	}

	addTx(data: TxData): string {
		return this.add('tx', data);
	}
	editTx(id: string, data: TxData): void {
		this.edit('tx', id, data);
	}
	removeTx(id: string): void {
		this.remove(id);
	}
	/** Delete multiple transactions in one commit (one fold, one write, one undo step). */
	removeTxs(ids: readonly string[]): number {
		if (!this.activeBook) throw new Error('No active book.');
		if (this.locked) throw new Error('Book is locked.');
		const file = this.myLogFileName;
		const ops: DelOp[] = [];
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local dedup set
		const seen = new Set<string>();
		for (const id of ids) {
			if (seen.has(id) || !this.ledger.txs.has(id)) continue;
			seen.add(id);
			const prevTs = snapshotEntityForUndo(this.ledger, id).ts;
			ops.push({ ts: this.#nextTs(prevTs), kind: 'del', id, data: {}, file });
		}
		if (ops.length > 0) this.commit(ops);
		return ops.length;
	}

	addRecon(data: ReconData): string {
		return this.add('recon', data);
	}
	editRecon(id: string, data: ReconData): void {
		this.edit('recon', id, data);
	}
	removeRecon(id: string): void {
		this.remove(id);
	}

	addBudget(data: BudgetData): string {
		return this.add('budget', data);
	}
	editBudget(id: string, data: BudgetData): void {
		this.edit('budget', id, data);
	}
	removeBudget(id: string): void {
		this.remove(id);
	}

	/** The latest reconciliation of `accountId`, if any. */
	lastReconOf(accountId: string): Recon | undefined {
		return lastRecon(this.ledger, accountId);
	}

	/**
	 * Reconcile `accountId` to its real balance (`actualMinor`, signed minor units) as of
	 * `date`: one adjustment tx when the books differ, plus a recon record. One undo step.
	 * Returns the signed difference that was adjusted.
	 */
	reconcile(accountId: string, actualMinor: number, date: string): number {
		if (!this.activeBook) throw new Error('No active book.');
		if (this.locked) throw new Error('Book is locked.');
		const result = reconcileOps(this.ledger, accountId, actualMinor, date, {
			recon: this.#uniqueEntityId('recon'),
			tx: this.#uniqueEntityId('tx'),
			ts: this.#nextTs()
		});
		this.commit(result.ops);
		return result.diff;
	}

	/**
	 * Commit an import: create the planned accounts / categories, then write every
	 * transaction (new ids for new ones, upserts for given ids), `from` / `to` placeholders
	 * swapped for the created ids. One write, one undo step (`batch`). Returns the count.
	 */
	importTxs(
		plan: { creates: readonly ImportCreate[]; txs: readonly ImportTx[] },
		batch = `import-${Date.now()}`
	): number {
		if (!this.activeBook) throw new Error('No active book.');
		if (this.locked) throw new Error('Book is locked.');
		const file = this.myLogFileName;
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local id map
		const ids = new Map<string, string>();
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- ids handed out in this batch
		const taken = new Set<string>();
		const fresh = (kind: EntityKind): string => {
			let id = this.#uniqueEntityId(kind);
			let bump = 1;
			while (taken.has(id)) id = newId(ID_PREFIX[kind], this.device, Date.now() + bump++);
			taken.add(id);
			return id;
		};
		const ops: Op[] = [];
		for (const c of plan.creates) {
			const id = fresh(c.kind);
			ids.set(c.key, id);
			ops.push(
				c.kind === 'account'
					? { ts: this.#nextTs(), kind: 'account', id, data: { ...c.data }, file }
					: { ts: this.#nextTs(), kind: 'category', id, data: { ...c.data }, file }
			);
		}
		for (const t of plan.txs) {
			const data: TxData = {
				...t.data,
				from: ids.get(t.data.from) ?? t.data.from,
				to: ids.get(t.data.to) ?? t.data.to
			};
			const id = t.id ?? fresh('tx');
			const prevTs = t.id ? snapshotEntityForUndo(this.ledger, t.id).ts : null;
			ops.push({ ts: this.#nextTs(prevTs), kind: 'tx', id, data, file });
		}
		this.commit(ops, { batch });
		return plan.txs.length;
	}

	/** Undo the last committed change by appending previous versions or `del` tombstones. */
	undoLast(): boolean {
		if (!this.activeBook || this.locked || this.#undoStack.length === 0) return false;
		const templates = this.#undoStack.pop()!;
		this.#undoBatch = null;
		this.canUndo = this.#undoStack.length > 0;
		const file = this.myLogFileName;
		const ops = templates.map((tmpl) => {
			const curTs = snapshotEntityForUndo(this.ledger, tmpl.id).ts;
			return instantiateUndoOp(tmpl, this.#nextTs(curTs), file);
		});
		this.commit(ops, { recordUndo: false });
		return true;
	}

	#scheduleWrite(): void {
		if (
			this.#destroyed ||
			this.#writing ||
			this.#writeTimer !== null ||
			this.#pendingOps.length === 0
		) {
			return;
		}
		const elapsed = Date.now() - this.#lastWriteAt;
		const delay = elapsed >= WRITE_INTERVAL_MS ? WRITE_FRAME_MS : WRITE_INTERVAL_MS - elapsed;
		this.#writeTimer = setTimeout(() => {
			this.#writeTimer = null;
			void this.#drainWrites(false);
		}, delay);
	}

	#drainWrites(allNow: boolean): Promise<void> {
		const run = this.#writeChain.then(async () => {
			while (this.#pendingOps.length > 0) {
				const book = this.activeBook;
				if (!book || this.locked) {
					this.#pendingOps = [];
					return;
				}
				const batch = this.#pendingOps.splice(0, this.#pendingOps.length);
				const lines = `${batch.map(opLine).join('\n')}\n`;
				const folder = this.bookFolder(book);
				const fileName = this.myLogFileName;
				const myLogId = `${folder}/${fileName}`;

				this.#writing = true;
				this.#lastWriteAt = Date.now();
				try {
					if (!this.#myLogExists) {
						const existing = this.#findHostNote(myLogId);
						if (existing) {
							const base = this.#myLogText ?? (await this.#host.notes.read(myLogId));
							const nextText = appendLines(base, lines);
							await this.#host.notes.write(myLogId, nextText);
							this.#myLogExists = true;
							this.#myLogText = nextText;
						} else {
							const nextText = `${newLog(this.deviceLabel)}${lines}`;
							await this.#host.notes.create(folder, fileName, nextText);
							this.#myLogExists = true;
							// Read back when hidden from AI so `<!-- ai: local -->` added by the host is preserved.
							this.#myLogText = this.#host.privacy.folder(folder).hiddenFromAi
								? await this.#host.notes.read(myLogId).catch(() => nextText)
								: nextText;
						}
					} else {
						const base = this.#myLogText ?? (await this.#host.notes.read(myLogId));
						const nextText = appendLines(base, lines);
						await this.#host.notes.write(myLogId, nextText);
						this.#myLogText = nextText;
					}

					const updated = this.#findHostNote(myLogId);
					const cached = this.#fileCache.get(myLogId);
					if (updated && cached) {
						cached.mtime = updated.mtime;
						cached.text = this.#myLogText ?? undefined;
					}
					this.error = null;
				} catch (err) {
					this.#pendingOps.unshift(...batch);
					const msg = err instanceof Error ? err.message : 'Failed to save changes.';
					this.error = msg;
					this.#host.ui.notify('error', msg);
					if (allNow) throw err;
					return;
				} finally {
					this.#writing = false;
				}

				if (!allNow) {
					if (this.#pendingOps.length > 0) this.#scheduleWrite();
					return;
				}
			}
		});
		this.#writeChain = run.catch(() => {});
		return run;
	}

	/** Immediately flush all queued writes through the serialized write queue. */
	async flush(): Promise<void> {
		if (this.#writeTimer !== null) {
			clearTimeout(this.#writeTimer);
			this.#writeTimer = null;
		}
		await this.#drainWrites(true);
	}

	/** Flush pending writes and unsubscribe from host listeners. */
	async destroy(): Promise<void> {
		if (this.#destroyed) return;
		this.#destroyed = true;
		if (this.#writeTimer !== null) {
			clearTimeout(this.#writeTimer);
			this.#writeTimer = null;
		}
		this.#offChanged?.();
		this.#offLayout?.();
		this.#offChanged = null;
		this.#offLayout = null;
		try {
			await this.#drainWrites(true);
		} catch {
			// Already reported via host.ui.notify and store.error.
		}
	}
}

/** Create a reactive Money books store backed by `ExtensionHost`. */
export function createMoney(host: ExtensionHost): MoneyStore {
	return new MoneyStore(host);
}

let shared: { store: MoneyStore; refs: number } | null = null;

/**
 * The one store of this runtime. The view and AI tool calls share it: each store appends to
 * this device's log from its own cached copy, so two stores would write over each other.
 * Pair every call with `releaseMoney`.
 */
export function acquireMoney(host: ExtensionHost): MoneyStore {
	shared ??= { store: createMoney(host), refs: 0 };
	shared.refs++;
	return shared.store;
}

/** The live shared store, if the view or a tool call holds it. */
export function sharedMoney(): MoneyStore | null {
	return shared?.store ?? null;
}

/** Drop one hold on the shared store; the last one flushes and destroys it. */
export async function releaseMoney(store: MoneyStore): Promise<void> {
	if (shared?.store !== store) return;
	if (--shared.refs > 0) return;
	shared = null;
	await store.destroy();
}
