import { hostPlatform, isMobile, platform } from '../platform';
import { isDesktop } from '../platform/desktop';
import type {
	GitChange,
	GitOpResponse,
	GitStash,
	NoteMeta,
	TagNode,
	SidebarState,
	SyncStatus
} from '../../../../shared/types';
import { uiStack, editorStack } from '../fonts';
import { accentById, applyPalette, DEFAULT_ACCENT } from '../accents';
import {
	docToText,
	isTitleOnly,
	replaceLines,
	setPinned,
	setLocked,
	setAiLocal,
	titleFromContent
} from '../editor/markdown';
import { mergeText } from '../editor/mergeText';
import { ASSETS_DIR, assetName, relativeLink } from '../editor/images';
import type { HighlightColor } from '../editor/highlights';
import { syncErrorMessage, type SyncOutcome } from '../sync';
import { AutoSync } from '../autoSync';
import { isEncryptedNote } from '../../../../shared/encrypted';
import type { StoragePlan, StorageResult } from '../../../../shared/storageMigration';
import { getAiSettings } from '../harness/config.svelte';
import { folderPrivacy, hideBlockedReason, isHidden } from '../harness/privacy';
import {
	APP_CHATS_DIR,
	baseOf,
	cleanName,
	isAppNotePath,
	isCsvPath,
	isImagePath,
	joinPath,
	noteStem,
	parentOf,
	remapPath,
	withNoteExt
} from '../../../../shared/paths';
import type { Layout } from '../layout';
import { spotOf, type BarItem, type BarPlacement, type BarSpot } from '../noteBar';
import { settingsPages, type SettingsEntry, type SettingsPageEntry } from '../settingsNav';
import { resolveNoteHref } from '../linkedNotes';
import type { Editor } from '@tiptap/core';
import type { MenuItem } from '../components/ActionMenu.svelte';
import type { Vault } from '../vault/vault.svelte';
import { LIST_PAGES, type SettingsSection } from '../settingsSections';
import { createSubscriber } from 'svelte/reactivity';
import { buildTagTree } from '../../../../main/tags';
import {
	extensions,
	type ChatViewMount,
	type ExtensionShell,
	type ExtensionSidePanel,
	type ExtensionView
} from '../extensions/registry';

/**
 * Auto-save after this long without typing. Mobile: 5 s, since each save
 * re-indexes and refreshes over the Capacitor bridge, which a tablet feels
 * mid-typing; leaving the app, switching notes or syncing still save at once.
 */
const saveDebounce = () => (isMobile ? 5000 : 500);
/**
 * A new note's file is named after its title on the first save, so a title still
 * being typed gets a longer pause: saved sooner, the file keeps half of it.
 */
const TITLE_PAUSE = 2000;
const THEME_KEY = 'fr5a-theme';
const SETTINGS_KEY = 'fr5a-settings';
/** Pending-save id for a draft note that has no file yet. */
const DRAFT_ID = '\0draft';
/**
 * The notes sync by themselves unless told otherwise: on a phone and the web, where only the app
 * connects them. A folder on a computer may be someone's own git repo, so there it's asked once.
 */
const SYNCS_BY_DEFAULT = !isDesktop();

/**
 * A queued save: the text, the note it was typed into (DRAFT_ID for a draft,
 * with where the draft lands), the file's text it was made from, and the editor
 * session that typed it. Fixed at queue time, so a note opened meanwhile can't
 * redirect it.
 */
type Pending = {
	id: string;
	content: string;
	base: string;
	session: number;
	draft?: { folder: string; encrypted: boolean };
};

const DEFAULT_SIDEBAR: SidebarState = {
	foldersOpen: true,
	tagsOpen: true,
	folderExpanded: {},
	tagExpanded: {}
};

export type View = 'editor' | 'settings' | 'changes' | 'graph';
export type Pane = 'nav' | 'list' | 'editor' | 'harness';
/** How a note opens: 'auto' = view on touch devices (no keyboard pop-up), edit with a mouse. */
export type OpenIn = 'auto' | 'view' | 'edit';
/** The first screen. Chat waits in the notes until there is one (an account). */
export type StartOn = 'notes' | 'chat';

/** Resizable pane widths (px) and their limits. */
export const PANE_WIDTHS = {
	sidebar: { def: 250, min: 180, max: 420 },
	list: { def: 300, min: 220, max: 560 },
	harness: { def: 400, min: 300, max: 760 },
	sidePanel: { def: 360, min: 260, max: 620 }
} as const;
export type PaneName = keyof typeof PANE_WIDTHS;

/** Pane layout persisted with the sidebar state. */
interface PanePrefs {
	sidebarOpen: boolean;
	listOpen: boolean;
	widths: Record<PaneName, number>;
}

export interface ConfirmRequest {
	title: string;
	body?: string;
	confirm: string;
	/** Label of the safe choice (default Cancel). */
	cancel?: string;
	danger?: boolean;
	resolve(ok: boolean): void;
}

/** A one-field dialog (rename): resolves the typed text, or null on cancel. */
export interface PromptRequest {
	title: string;
	label: string;
	value: string;
	confirm: string;
	/** Why `value` can't be used (shown under the field), or null when it's fine. */
	check?(value: string): string | null;
	/** A password field (not shown, not selected, cleared afterwards). */
	secret?: boolean;
	/** Runs on submit; an error message keeps the dialog open (e.g. a wrong passphrase). */
	submit?(value: string): Promise<string | null>;
	resolve(value: string | null): void;
}

/** The "Move to…" folder picker's subject. */
export interface MoveRequest {
	kind: 'note' | 'folder';
	path: string;
}

export interface Settings {
	/** Font option ids (see fonts.ts). */
	uiFont: string;
	enFont: string;
	arFont: string;
	/** Enable Vim motions in the editor. */
	vim: boolean;
	/** "Ghost Syntax": collapse Markdown symbols until hover/caret. */
	ghost: boolean;
	/** Paint `<!-- highlight -->` comments (and Mod+Shift+H to add them). */
	highlights: boolean;
	/** The highlight color last picked: what Mod+Shift+H paints. */
	highlightColor: HighlightColor;
	/** Accent color id (see accents.ts). */
	accent: string;
	/** Slides, sheets, fades (per device: off where they stutter). The OS reduce-motion switch also stops them. */
	animations: boolean;
	/** AI harness on. Off: its code is never loaded, no button, no Mod+J. */
	ai: boolean;
	/** Note links (suggest, follow) + the automatic graph. Off: no link rules, the graph chunk is never loaded. */
	linkedNotes: boolean;
	/** Mind maps (`.fr5a/maps/*.canvas`). Off: the map chunk is never loaded and no map work runs. */
	mindMaps: boolean;
	/** The screen the app opens on. */
	startOn: StartOn;
	/** Open notes in view or edit mode. */
	openIn: OpenIn;
	/** Note tabs above the editor: every note opened (or created) gets a tab. */
	tabs: boolean;
	/** Most tabs open at once; past it a note opens in the current tab (0 = no limit). */
	maxTabs: number;
	/** Note toolbar buttons moved to / from their menu (Settings → Toolbar, `noteBar.ts`). */
	bar: BarPlacement;
	/** Encrypted notes. Off: no crypto code loaded, no key in memory, no buttons. */
	encryption: boolean;
	/** Every new note on this device is encrypted, whatever its folder (set by "Encrypt all notes"). */
	encryptNew: boolean;
	/** Lock encrypted notes after this many idle / background minutes (0 = never). */
	autoLockMinutes: number;
	/**
	 * The AI may read encrypted notes while they're unlocked. Chats that do
	 * are kept on this device (out of sync) until you sync them yourself.
	 */
	aiReadsEncrypted: boolean;
	/**
	 * Folders kept out of the sidebar, All Notes, tags and search (e.g. saved AI
	 * chats). Still on disk and synced; opened from Settings → General. Not the
	 * same as "hidden from cloud AI".
	 */
	hiddenFolders: string[];
	/** Notes folders that sync by themselves, or not; one that isn't listed was never asked about. */
	autoSync: Record<string, boolean>;
	/** Look for new versions of the app in the background (lib/updates.svelte.ts). */
	checkUpdates: boolean;
	/** The version whose "is ready" strip was closed. */
	closedUpdate: string;
	/** Official extensions update by themselves (extensions/autoUpdate.ts). */
	updateExtensions: boolean;
}

const DEFAULT_SETTINGS: Settings = {
	uiFont: 'inter',
	enFont: 'inter',
	arFont: 'naskh',
	vim: false,
	ghost: true,
	highlights: true,
	highlightColor: 'yellow',
	accent: DEFAULT_ACCENT,
	animations: true,
	ai: true,
	linkedNotes: false,
	mindMaps: false,
	startOn: 'notes',
	openIn: 'auto',
	tabs: false,
	maxTabs: 5,
	bar: {},
	encryption: false,
	encryptNew: false,
	autoLockMinutes: 15,
	aiReadsEncrypted: true,
	hiddenFolders: [],
	autoSync: {},
	checkUpdates: true,
	closedUpdate: '',
	updateExtensions: true
};

const clampWidth = (pane: PaneName, px: number) =>
	Math.round(Math.min(PANE_WIDTHS[pane].max, Math.max(PANE_WIDTHS[pane].min, px)));

/**
 * Central application state. A single instance is shared across components via
 * `getAppState()`. Uses Svelte 5 runes, so plain field reads/writes are
 * reactive in any component that touches them.
 */
class AppState {
	workspace = $state<string | null>(null);
	// Index data is only ever replaced whole (fresh from the host), never
	// mutated: raw state skips proxying every note.
	notes = $state.raw<NoteMeta[]>([]);
	private rawTags = $state.raw<TagNode[]>([]);
	/** Every workspace sub-directory (incl. empty ones), workspace-relative. */
	folders = $state.raw<string[]>([]);

	/** Right-click note menu: screen position + target note, or null when closed. */
	contextMenu = $state<{ x: number; y: number; note: NoteMeta } | null>(null);

	activeId = $state<string | null>(null);
	/** Body of the active note as last loaded from disk. */
	activeContent = $state('');
	/**
	 * A new note not yet on disk. It materialises on the first save: the first
	 * H1 typed becomes the filename (no more Untitled.md), and a draft left
	 * completely blank never touches the disk at all.
	 */
	draft = $state(false);
	/** Folder (workspace-relative, '' = root) a materialising draft lands in. */
	private draftFolder = '';
	/** The draft is saved encrypted (so it never reaches the disk in plain text). */
	draftEncrypted = $state(false);
	/** Encryption (key, lock, note I/O wrapper) while switched on; null when off. */
	vault = $state.raw<Vault | null>(null);
	/**
	 * Open note tabs (Settings → Editor; empty while off): note ids, and null
	 * for the draft. The open note is the current tab; see `placeTab`.
	 */
	tabs = $state<(string | null)[]>([]);
	/**
	 * Keys the editor component. Bumped when a *different* buffer should mount
	 * (open/create) — deliberately NOT when a draft materialises into a file, so
	 * typing isn't interrupted by a remount.
	 */
	editorSession = $state(0);

	/** Flipped once init() has restored persisted state — gates the UI fade-in. */
	booted = $state(false);

	/** Sidebar layout: section visibility + folder/tag expansion (persisted). */
	sidebar = $state<SidebarState>({ ...DEFAULT_SIDEBAR });

	search = $state('');
	selectedTag = $state<string | null>(null);
	/** Workspace-relative folder path used to filter the note list ('' = root). */
	selectedFolder = $state<string | null>(null);
	/** When true the note list shows the `.fr5a_trash` contents instead. */
	trashOpen = $state(false);
	/** Soft-deleted notes (ids carry the `.fr5a_trash/` prefix). */
	trashNotes = $state.raw<NoteMeta[]>([]);
	sidebarOpen = $state(true);
	/** Note list pane shown (desktop + tablet layouts; persisted). */
	listOpen = $state(true);
	/** Pane widths in px, resizable by dragging pane edges (persisted). */
	widths = $state<Record<PaneName, number>>({
		sidebar: PANE_WIDTHS.sidebar.def,
		list: PANE_WIDTHS.list.def,
		harness: PANE_WIDTHS.harness.def,
		sidePanel: PANE_WIDTHS.sidePanel.def
	});
	/** A pane edge is being dragged: widths track the pointer without springing. */
	resizing = $state(false);
	private paneTimer: ReturnType<typeof setTimeout> | null = null;

	/**
	 * The open note is editable. In view mode the text can't be changed and no
	 * caret / on-screen keyboard appears until Edit is tapped.
	 */
	editing = $state(true);
	/** Text of the open note when it was opened — the "since opened" diff without git. */
	baseline = $state<{ id: string | null; text: string } | null>(null);

	/** The page Settings shows, or a section on one (transient). */
	settingsSection = $state<SettingsSection>('general');
	/** Opened right at that section from elsewhere, so Back leaves Settings. */
	settingsDirect = $state(false);
	/** Phones: a page is open (else the list of pages). */
	settingsDrill = $state(false);
	/** Notes changed since the last commit; null = not a git repo (or not loaded yet). */
	changes = $state.raw<GitChange[] | null>(null);
	changesLoading = $state(false);
	/** Path the Changes view selects first. */
	changesFocus = $state<string | null>(null);
	private changesTimer: ReturnType<typeof setTimeout> | null = null;
	/** Stashes of every repo, newest first (loaded while Changes is open). */
	stashes = $state.raw<GitStash[]>([]);
	/** A stash / revert is running. */
	gitBusy = $state(false);

	/** Note card whose swipe actions are revealed (one at a time). */
	swipeOpen = $state<string | null>(null);
	/** A pending confirmation dialog. */
	confirmRequest = $state<ConfirmRequest | null>(null);
	/** A pending one-field dialog (rename). */
	promptRequest = $state<PromptRequest | null>(null);
	/** The "Move to…" picker, open for a note or a folder. */
	moveRequest = $state<MoveRequest | null>(null);
	/** Short-lived message at the bottom of the window (moves, saves, errors). */
	notice = $state<{ kind: 'ok' | 'error'; text: string } | null>(null);
	private noticeTimer: ReturnType<typeof setTimeout> | null = null;
	/** Folder context menu: screen position + folder path. */
	folderMenu = $state<{ x: number; y: number; path: string } | null>(null);
	/** Tablet AI bottom sheet: expanded to (almost) full height. */
	sheetExpanded = $state(false);

	/** Global keyboard-shortcut cheat sheet overlay (toggle with Mod+/). */
	cheatSheetOpen = $state(false);
	theme = $state<'light' | 'dark'>('light');

	/**
	 * The live TipTap instance (set by Editor.svelte's mount attachment), so the AI
	 * harness can read the buffer / caret and apply approved edits.
	 */
	editor = $state.raw<Editor | null>(null);

	/** AI harness pane: side split (desktop), bottom sheet (tablet), own pane (phone). */
	harnessOpen = $state(false);
	/** Becomes true on first open; the pane's code is loaded lazily and then stays mounted. */
	harnessLoaded = $state(false);

	/** Bumped to force the editor to recreate (e.g. after an external rewrite). */
	editorReloadToken = $state(0);
	/** Bumped when the open note took in edits from elsewhere: views built from its text start over. */
	takenIn = $state(0);

	/**
	 * Primary view: 'notes' (the notes UI, "Labs") or an extension view's id
	 * (`extensions.views()`). Overlays (`view`) open over whichever shows.
	 */
	primaryView = $state<string>('notes');
	/** Views opened before, for Back (newest last). */
	private viewTrail = $state.raw<string[]>([]);
	/** Becomes true once a primary view shows; the views then stay mounted. */
	viewsLoaded = $state(false);
	/** Active right-side extension panel id (`extensions.sidePanels()`), or null when collapsed. */
	sidePanelId = $state<string | null>(null);
	// Re-reads the registry's views / shell when extensions register or go.
	private extTrack = createSubscriber((update) => extensions.subscribe(update));

	/** False when the shell turns the notes UI off: only the extension views show. */
	get labs(): boolean {
		this.extTrack();
		return extensions.shell()?.labs() ?? true;
	}

	/** The shell's own navigation bar; undefined = the title bar's view switcher. */
	get shellNav(): ExtensionShell['nav'] {
		this.extTrack();
		return extensions.shell()?.nav;
	}

	/** The shell's navigation is the only sidebar (see `ExtensionShell.sidebar`). */
	get shellSidebar(): boolean {
		this.extTrack();
		const shell = extensions.shell();
		return !!shell?.nav && !!shell.sidebar;
	}

	/** Settings' pages with their sections, built-in and added. */
	get settingsPages(): SettingsPageEntry[] {
		this.extTrack();
		return settingsPages(extensions.settingsSections(), { ai: this.settings.ai });
	}

	/** Where Settings is: a page, and the one section open on a page that lists them. */
	get settingsAt(): { page: SettingsPageEntry; section: SettingsEntry | null } {
		const id = this.settingsSection;
		const pages = this.settingsPages;
		const page =
			pages.find((p) => p.id === id) ??
			pages.find((p) => p.sections.some((s) => s.id === id)) ??
			pages[0];
		const section = LIST_PAGES.includes(page.id) && page.id !== id;
		return { page, section: (section && page.sections.find((s) => s.id === id)) || null };
	}

	get settingsTitle(): string {
		if (this.layout === 'phone' && !this.settingsDrill) return 'Settings';
		const { page, section } = this.settingsAt;
		return (section ?? page).label;
	}

	/** An extension's assistant, in place of the AI pane. */
	get assistant(): ReturnType<typeof extensions.assistant> {
		this.extTrack();
		return extensions.assistant();
	}

	/** There is an AI pane to open: an extension's, or the app's own while AI is on. */
	get aiPane(): boolean {
		return !!this.assistant || this.settings.ai;
	}

	/** The chat view a tool result names, while its extension is loaded (reactive). */
	chatView(kind: string): ChatViewMount | undefined {
		this.extTrack();
		return extensions.chatView(kind);
	}

	get primaryViews(): ExtensionView[] {
		this.extTrack();
		return extensions.views();
	}

	/** Dockable right-side extension tab panels. */
	get sidePanels(): ExtensionSidePanel[] {
		this.extTrack();
		return extensions.sidePanels();
	}

	/** The open extension side panel, if any. */
	get activeSidePanel(): ExtensionSidePanel | undefined {
		if (!this.sidePanelId) return undefined;
		return this.sidePanels.find((p) => p.id === this.sidePanelId);
	}

	/** Workspace folders claimed by extensions (kept out of notes UI, still synced & visible to AI). */
	ownedFolders = $derived.by((): string[] => {
		this.extTrack();
		return extensions.ownedFolders();
	});

	/** The extension view on screen, if any (with Labs off, the first one by default). */
	get activeView(): ExtensionView | undefined {
		const views = this.primaryViews;
		return views.find((v) => v.id === this.primaryView) ?? (this.labs ? undefined : views[0]);
	}

	/** An extension view (or, with Labs off, the empty shell) covers the notes UI. */
	get viewFront(): boolean {
		return !this.labs || !!this.activeView;
	}

	/** Show a primary view ('notes' = the notes UI, only while Labs is on). */
	setPrimaryView(id: string, remember = true): void {
		if (id === 'notes' ? !this.labs : !this.primaryViews.some((v) => v.id === id)) return;
		if (remember && this.view !== 'editor') this.view = 'editor';
		// Avoid showing the exact same extension in both full-screen and side dock simultaneously.
		if (this.activeSidePanel?.viewId === id) this.sidePanelId = null;
		if (id === this.primaryView) return;
		if (remember) this.viewTrail = [...this.viewTrail, this.primaryView].slice(-20);
		this.primaryView = id;
		if (id !== 'notes') {
			this.viewsLoaded = true;
			this.drawerOpen = false;
		}
	}

	/** The chat to start on isn't there yet, and nobody has pressed anything. */
	private startWaits = false;

	/** There is a chat to start on, now or once signed in. */
	get startChoice(): boolean {
		this.extTrack();
		return !!extensions.shell()?.chatView || this.aiPane;
	}

	/**
	 * Go to the chat when the app opens on it. The notes never wait for it: whoever brings it
	 * later (an account found after the start) calls this again, and a first press ends the wait.
	 */
	openStart(): void {
		if (!this.startWaits) return;
		const view = extensions.shell()?.chatView;
		if (view) {
			this.setPrimaryView(view, false);
			if (this.primaryView === view) this.startWaits = false;
		} else if (this.aiPane) {
			this.startWaits = false;
			this.openHarness();
		}
	}

	/** Open a registered extension side panel beside the current workspace. */
	openSidePanel(id: string): void {
		const panel = this.sidePanels.find((p) => p.id === id);
		if (!panel) return;
		// If this extension is currently open full-screen, step back to Notes / prior view so it docks cleanly.
		if (panel.viewId && this.primaryView === panel.viewId) {
			const prev = [...this.viewTrail]
				.reverse()
				.find(
					(v) =>
						v !== panel.viewId &&
						(v === 'notes' ? this.labs : this.primaryViews.some((pv) => pv.id === v))
				);
			const fallback =
				prev ?? (this.labs ? 'notes' : this.primaryViews.find((v) => v.id !== panel.viewId)?.id);
			if (fallback) this.setPrimaryView(fallback, false);
		}
		if (this.zen) this.zen = false;
		this.sidePanelId = id;
	}

	/** Collapse the open extension side panel back to the tab strip. */
	closeSidePanel(): void {
		this.sidePanelId = null;
	}

	/** Toggle a side panel open or closed. */
	toggleSidePanel(id: string): void {
		if (this.sidePanelId === id) this.closeSidePanel();
		else this.openSidePanel(id);
	}

	/** Which top-level view is showing in the main window. */
	view = $state<View>('editor');
	/** null opens the chooser; 'all' is the automatic graph; else a map's name (`.fr5a/maps/<name>.canvas`). */
	activeMindMap = $state<string | 'all' | null>(null);
	/** Last opened map, even after Back reaches the chooser. */
	private lastMindMap: string | null = null;
	private mapOpenRequest = 0;
	/** Lets the active graph surface dismiss transient UI before navigation. */
	graphDismiss: (() => boolean) | null = null;
	/** Zen mode hides the sidebar + note list and centres the editor. */
	zen = $state(false);
	/**
	 * Window layout. Mouse-driven windows are always 'desktop'. Touch devices:
	 * 'phone' (<600px) stacks one pane at a time (folders → list → editor, with a
	 * back button); 'tablet' (600–1023px) shows list + editor with folders in a
	 * drawer; ≥1024px uses the desktop three-pane layout with touch-sized targets.
	 */
	layout = $state<Layout>('desktop');
	/** Touch device (Android or coarse pointer): formatting toolbar, bigger targets. */
	touch = $state(false);
	/** Which pane the phone layout shows. Tracked everywhere so rotation lands sensibly. */
	pane = $state<Pane>('nav');
	/** Folders drawer on the tablet layout. */
	drawerOpen = $state(false);

	settings = $state<Settings>({ ...DEFAULT_SETTINGS });

	/** The sync that runs: `shown` when the user started it, `quiet` in the background. */
	syncing = $state<'shown' | 'quiet' | null>(null);
	private syncRun: Promise<SyncOutcome> | null = null;
	/** Where the notes sync to, and whether commits wait here. Null until known. */
	syncStatus = $state.raw<SyncStatus | null>(null);
	/** What the last sync ran into (the Sync button says it), or null. */
	syncProblem = $state<string | null>(null);
	/** When the notes last synced. */
	lastSync = $state<number | null>(null);
	/** The conflict window is open; what it settles still has to be sent. */
	private conflicted = false;
	/** Syncs by itself while the notes have a remote and the user wants it (`followSync`). */
	readonly autoSync = new AutoSync({
		sync: () => this.sync(true),
		busy: () =>
			this.syncing !== null ||
			this.gitBusy ||
			this.pending !== null ||
			this.moving !== null ||
			this.conflictOpen ||
			this.view === 'changes'
	});
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- never read reactively
	private syncListeners = new Set<(out: SyncOutcome) => void>();
	/** Bumped when a completed sync may have changed hidden map files. */
	mapSyncVersion = $state(0);
	/** Inline conflict resolver open (hosts with `conflictsInline`, i.e. Android). */
	conflictOpen = $state(false);
	/** Last sync outcome shown in the titlebar; errors stay until dismissed. */
	syncMessage = $state<{ kind: 'ok' | 'error' | 'conflict'; text: string } | null>(null);
	private syncMessageTimer: ReturnType<typeof setTimeout> | null = null;

	/** Reflects a pending debounced write, for a subtle "saving…" hint. */
	saving = $state(false);

	private saveTimer: ReturnType<typeof setTimeout> | null = null;
	/** The edit waiting for the debounce, filed under its note when it was typed (see `Pending`). */
	private pending: Pending | null = null;
	/** The write in flight: each flush chains onto it, so `await flush()` means on disk. */
	private flushing: Promise<void> | null = null;
	/** The file a draft became (and its text), by the draft's editor session: its later saves go there. */
	private drafted: { session: number; id: string; text: string } | null = null;
	/** A tab close in progress (Mod+W held down repeats). */
	private closingTab = false;
	/** A move / rename in flight: saves wait for it, then write to the new path. */
	private moving: Promise<unknown> | null = null;
	private moveListeners: ((from: string, to: string) => void)[] = [];
	/** Close functions of open menus (ActionMenu) and extension back handlers, newest last. */
	private dismissers: (() => boolean | void)[] = [];
	/** Listeners notified after each `refresh()` finishes (e.g. installed extensions). */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- never read reactively
	private refreshListeners = new Set<() => void>();
	private resolveExtensionsLoaded: (() => void) | null = null;
	/** Resolves once installed extensions (if any) have finished loading at startup. */
	extensionsLoaded: Promise<void> = new Promise<void>((resolve) => {
		this.resolveExtensionsLoaded = resolve;
	});

	/** The open note (or draft) is encrypted. */
	activeEncrypted = $derived.by(() => {
		// Encryption off: an encrypted note can't be open (switching off closes it).
		if (!this.vault) return false;
		return this.draft
			? this.draftEncrypted
			: !!this.activeId && !!this.noteMeta(this.activeId)?.encrypted;
	});
	/** Saved AI chats (`.fr5a/chats/`): notes, but listed only under the sidebar's "AI chats". */
	chatNotes = $derived(this.notes.filter((n) => isAppNotePath(n.id)));
	/** The note list shows the saved AI chats. */
	chatsOpen = $derived(this.selectedFolder !== null && isAppNotePath(this.selectedFolder));
	/** Notes and folders the sidebar shows (hidden / extension-owned folders and saved chats left out). */
	listedNotes = $derived.by(() => {
		const checkHidden = this.settings.hiddenFolders.length > 0;
		const checkOwned = this.ownedFolders.length > 0;
		return this.notes.filter((n) => {
			if (isAppNotePath(n.id)) return false;
			if (!checkHidden && !checkOwned) return true;
			const dir = parentOf(n.id);
			return !(checkHidden && this.hiddenParent(dir)) && !(checkOwned && this.ownedParent(dir));
		});
	});
	listedFolders = $derived.by(() => {
		const checkHidden = this.settings.hiddenFolders.length > 0;
		const checkOwned = this.ownedFolders.length > 0;
		if (!checkHidden && !checkOwned) return this.folders;
		return this.folders.filter(
			(f) => !(checkHidden && this.hiddenParent(f)) && !(checkOwned && this.ownedParent(f))
		);
	});
	/** Tag tree shown in the sidebar (drops tags from extension-owned folders). */
	tags = $derived.by((): TagNode[] => {
		if (!this.ownedFolders.length) return this.rawTags;
		return buildTagTree(
			this.notes
				.filter((n) => !isAppNotePath(n.id) && !this.ownedParent(parentOf(n.id)))
				.flatMap((n) => n.tags.map((tag) => ({ tag, noteId: n.id })))
		);
	});
	/** The AI may read encrypted notes now: allowed (Settings → Advanced → Encryption) and unlocked. */
	aiReadsEncrypted = $derived(!!this.vault?.unlocked && this.settings.aiReadsEncrypted);
	/** Folders extensions keep out of every AI chat (`host.ai.block`). */
	aiBlockedFolders = $derived.by((): string[] => {
		this.extTrack();
		return extensions.aiBlockedFolders();
	});
	/** True when `id` sits in a folder an extension keeps from the AI. */
	aiBlockedNote(id: string): boolean {
		return this.aiBlockedFolders.some((f) => id.startsWith(`${f}/`)) || this.aiBlockedPath(id);
	}
	/** An extension keeps this very path from the AI (`AppExtension.aiBlocksPath`). */
	aiBlockedPath(path: string): boolean {
		this.extTrack();
		return extensions.aiBlocksPath(path);
	}
	/** A chat that reads this note isn't saved in a synced one unasked. */
	aiKeepsOnDevice(id: string | null): boolean {
		this.extTrack();
		return extensions.aiKeepsOnDevice(id ?? joinPath(this.activeDir, 'draft.md'));
	}
	/** An extension's entries for a folder's menu. */
	extFolderMenu(path: string): readonly MenuItem[] {
		this.extTrack();
		return extensions.folderMenu(path);
	}
	/** An extension's mark on a folder in the sidebar. */
	extFolderBadge(path: string): ReturnType<typeof extensions.folderBadge> {
		this.extTrack();
		return extensions.folderBadge(path);
	}
	/** Notes the AI harness may see: encrypted ones only while `aiReadsEncrypted`. */
	aiNotes = $derived(
		this.notes.filter((n) => (this.aiReadsEncrypted || !n.encrypted) && !this.aiBlockedNote(n.id))
	);
	/** The open note or draft is encrypted (or blocked) and the AI may not read it. */
	aiBlocksActive = $derived(
		(this.activeEncrypted && !this.aiReadsEncrypted) ||
			((!!this.activeId || this.draft) &&
				this.aiBlockedNote(this.activeId ?? joinPath(this.activeDir, 'draft.md')))
	);
	/** The open note, unless the AI may not read it. */
	aiActiveId = $derived(this.aiBlocksActive ? null : this.activeId);

	/** Notes filtered by the selected folder, tag and search box. */
	filtered = $derived.by(() => {
		const q = this.search.trim().toLowerCase();
		// Trash is its own list — folder/tag filters don't apply, only search.
		if (this.trashOpen) {
			return this.trashNotes.filter(
				(n) =>
					!q ||
					n.id.toLowerCase().includes(q) ||
					n.title.toLowerCase().includes(q) ||
					n.snippet.toLowerCase().includes(q)
			);
		}
		// Browsing into a hidden folder (from Settings) shows it; everything else leaves it out.
		// Extension-owned folders are never browsable here.
		const browsing = this.selectedFolder ? this.hiddenParent(this.selectedFolder) : null;
		const checkHidden = this.settings.hiddenFolders.length > 0;
		const checkOwned = this.ownedFolders.length > 0;
		const chats = this.chatsOpen;
		return this.notes.filter((n) => {
			// Saved chats show only under "AI chats" (and nothing else does there).
			if (isAppNotePath(n.id) !== chats) return false;
			const dir = parentOf(n.id);
			if (checkOwned && this.ownedParent(dir)) return false;
			if (checkHidden) {
				const hiddenIn = this.hiddenParent(dir);
				if (hiddenIn && hiddenIn !== browsing) return false;
			}
			if (this.selectedFolder !== null) {
				const folder = this.selectedFolder;
				const dir = n.id.includes('/') ? n.id.slice(0, n.id.lastIndexOf('/')) : '';
				// A note belongs to the folder if it sits in it or any descendant.
				const inFolder = folder === '' ? true : dir === folder || dir.startsWith(`${folder}/`);
				if (!inFolder) return false;
			}
			if (this.selectedTag) {
				const t = this.selectedTag;
				const match = n.tags.some((tag) => tag === t || tag.startsWith(`${t}/`));
				if (!match) return false;
			}
			if (q) {
				return (
					n.id.toLowerCase().includes(q) ||
					n.title.toLowerCase().includes(q) ||
					n.snippet.toLowerCase().includes(q)
				);
			}
			return true;
		});
	});

	async init(): Promise<void> {
		// Theme: electron-store, else the old localStorage copy, else the OS.
		const storedTheme = ((await platform.getState<string>('theme')) ??
			localStorage.getItem(THEME_KEY)) as 'light' | 'dark' | null;
		this.theme =
			storedTheme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
		this.applyTheme();

		// Settings: electron-store first, localStorage as a one-time migration.
		try {
			const stored = await platform.getState<Partial<Settings>>('settings');
			const copy = localStorage.getItem(SETTINGS_KEY);
			const found = stored ?? (JSON.parse(copy ?? 'null') as Partial<Settings> | null);
			if (found) this.settings = { ...DEFAULT_SETTINGS, ...found };
			if (!stored && found) await platform.setState('settings', found);
			// Not kept: localStorage is shared by every space on this device.
			if (copy) localStorage.removeItem(SETTINGS_KEY);
		} catch {
			/* ignore malformed settings */
		}
		this.applyFonts();
		this.applyGhost();
		this.applyMotion();
		this.applyAccent();
		if (this.settings.encryption) await this.startVault();

		// Sidebar layout (section visibility + expanded folders/tags).
		const sidebar = await platform.getState<Partial<SidebarState>>('sidebar');
		if (sidebar) this.sidebar = { ...DEFAULT_SIDEBAR, ...sidebar };
		const panes = this.sidebar.panes as Partial<PanePrefs> | undefined;
		if (panes) {
			this.sidebarOpen = panes.sidebarOpen ?? true;
			this.listOpen = panes.listOpen ?? true;
			for (const p of Object.keys(PANE_WIDTHS) as PaneName[]) {
				const w = panes.widths?.[p];
				if (typeof w === 'number') this.widths[p] = clampWidth(p, w);
			}
		}

		this.workspace = await platform.getWorkspace();
		// Folder privacy (hidden from cloud AI) shows in the sidebar and list.
		if (this.settings.ai) void getAiSettings().load();
		await this.refresh();
		// Remember the last opened map separately from the current chooser location.
		const lastMap = await platform.getState<string>('lastMindMap');
		if (typeof lastMap === 'string' && lastMap) this.lastMindMap = lastMap;

		if (this.settings.tabs) {
			const tabs = (await platform.getState<string[]>('tabs')) ?? [];
			this.tabs = tabs.filter((id) => this.notes.some((n) => n.id === id));
			this.limitTabs();
		}
		// Re-open the note from the previous session, if it still exists.
		// An encrypted one only when already unlocked (no passphrase prompt at launch).
		const last = await platform.getState<string>('lastOpenFile');
		if (last && this.notes.some((n) => n.id === last && (!n.encrypted || this.vault?.unlocked))) {
			await this.openNote(last);
		}

		// Live updates from the filesystem watcher.
		platform.onNotesChanged(() => this.refresh());
		// Android can kill a backgrounded app before the save debounce fires.
		document.addEventListener('visibilitychange', () => {
			if (document.hidden) void this.flush();
		});
		// Closing the window / quitting (desktop), or the app's pause (mobile).
		// The host keeps one callback: it runs every registered flush (`beforeLeave`).
		// allSettled + async wrappers: a failing hook neither stops the others nor
		// settles the callback early (the host closes the window once it settles).
		platform.onLeave?.(async () => {
			await Promise.allSettled([this.flush(), ...[...this.leaveHooks].map(async (f) => f())]);
			await this.autoSync.leave();
		});
		// Git sync: reload from disk once notes came in; surface conflicts.
		platform.onSyncDone(() => {
			const settled = this.conflicted;
			this.conflicted = false;
			this.conflictOpen = false;
			this.mapSyncVersion++;
			void (async () => {
				await this.reloadFromDisk();
				// The conflict window closed: send what it settled.
				if (settled) await this.sync(true);
				else await this.refreshChanges(true);
			})();
		});
		platform.onSyncConflict((files) => {
			this.conflicted = true;
			this.showSyncMessage(
				'conflict',
				`Conflicts in ${files.length} ${files.length === 1 ? 'file' : 'files'}. Resolve them in the conflict window.`
			);
			if (platform.conflictsInline) this.conflictOpen = true;
		});
		// Hardware back (Android) walks the stacked layout; at the root it exits.
		platform.onBackButton?.(() => this.back());
		// Touch devices have no hover: ghost syntax is revealed at the caret only.
		if (isMobile || matchMedia('(hover: none)').matches)
			document.documentElement.setAttribute('data-hover', 'none');
		// The stacked layout opens on the folders pane, whatever note was restored.
		this.pane = 'nav';
		// An extension shell may start on one of its views (after the note restore,
		// which would otherwise switch back to the notes).
		const start = extensions.shell()?.startView() ?? 'notes';
		if (start !== 'notes') this.setPrimaryView(start, false);
		else if (!this.labs) this.viewsLoaded = true;
		this.startWaits = this.settings.startOn === 'chat';
		for (const press of ['pointerdown', 'keydown'])
			addEventListener(press, () => (this.startWaits = false), { capture: true, once: true });
		this.openStart();
		this.booted = true;
		void this.refreshChanges();
		void this.loadSyncStatus();
		void this.loadInstalledExtensions();
	}

	/** Load any installed extension packages after first paint (zero cost when none are installed). */
	private async loadInstalledExtensions(): Promise<void> {
		try {
			const installed = await platform.listExtensions?.();
			if (installed?.length) {
				const { loadAllInstalled } = await import('../extensions/installed.svelte');
				await loadAllInstalled(installed);
			}
		} catch (err) {
			console.error('[fr5a] failed to load installed extensions:', err);
		} finally {
			this.resolveExtensionsLoaded?.();
			this.resolveExtensionsLoaded = null;
		}
	}

	// --- changes (git status) -------------------------------------------------

	/** Re-read git status now (Changes view, after a sync). `synced`: what that sync left isn't news. */
	async refreshChanges(synced = false): Promise<void> {
		if (!platform.gitChanges || !this.workspace) {
			this.changes = null;
			return;
		}
		if (this.changesTimer) clearTimeout(this.changesTimer);
		this.changesTimer = null;
		this.changesLoading = true;
		try {
			// A title being typed waits: saved now, its file would keep half of it.
			if (!this.titling()) await this.flush();
			if (this.settings.mindMaps) {
				const { guardMapRead, savedAll } = await import('../maps/files');
				if (this.activeMindMap && this.activeMindMap !== 'all')
					await guardMapRead(this.activeMindMap);
				await savedAll();
			}
			this.changes = await platform.gitChanges();
			if (this.changes?.length && !synced) this.autoSync.edited();
		} catch (err) {
			console.error('[changes]', err);
		} finally {
			this.changesLoading = false;
		}
	}

	/** Coalesce status refreshes while typing / while files change. */
	private scheduleChanges(): void {
		if (!platform.gitChanges || this.changes === null) return;
		if (this.changesTimer) clearTimeout(this.changesTimer);
		this.changesTimer = setTimeout(() => void this.refreshChanges(), 1500);
	}

	/** Open the Changes view, optionally on one note's diff. */
	showChanges(path: string | null = null): void {
		this.changesFocus = path;
		this.setView('changes');
		void this.refreshChanges();
		void this.refreshStashes();
	}

	async refreshStashes(): Promise<void> {
		if (!platform.gitStashes || !this.workspace) {
			this.stashes = [];
			return;
		}
		try {
			this.stashes = await platform.gitStashes();
		} catch (err) {
			console.error('[stashes]', err);
		}
	}

	/**
	 * Run a stash / revert: pending edits reach disk first, and afterwards the
	 * open note is re-read (the op may have rewritten it). Returns the error or
	 * conflict text to show, or null when it went through cleanly.
	 */
	private async gitOp(op: () => Promise<GitOpResponse>): Promise<string | null> {
		this.gitBusy = true;
		let outcome: string | null;
		try {
			await this.flush();
			const res = await op();
			outcome = !res.ok
				? res.error
				: res.conflicts?.length
					? `Applied, but ${res.conflicts.join(', ')} had changed too: look for the <<<<<<< conflict markers. The stash was kept.`
					: null;
		} catch (err) {
			outcome = err instanceof Error ? err.message : String(err);
		}
		try {
			await this.reloadFromDisk();
			await Promise.all([this.refreshChanges(), this.refreshStashes()]);
		} finally {
			this.gitBusy = false;
		}
		return outcome;
	}

	/** Set these changed notes aside (one stash per repo) and revert them. */
	stashChanges(paths: string[], message: string): Promise<string | null> {
		return this.gitOp(() => platform.gitStash!(paths, message));
	}

	/** Bring a stash back; `drop` removes it once it applied cleanly. */
	applyStash(s: GitStash, drop: boolean): Promise<string | null> {
		return this.gitOp(() => platform.gitStashApply!(s.repo, s.id, drop));
	}

	dropStash(s: GitStash): Promise<string | null> {
		return this.gitOp(() => platform.gitStashDrop!(s.repo, s.id));
	}

	/** Put notes back to the last commit; new notes go to the trash. */
	revertChanges(paths: string[]): Promise<string | null> {
		return this.gitOp(() => platform.gitRevert!(paths));
	}

	/** git status of one note, if it differs from the last commit. */
	changeFor(id: string | null): GitChange | null {
		return (id && this.changes?.find((c) => c.path === id)) || null;
	}

	async refresh(): Promise<void> {
		if (!this.workspace) {
			this.notes = [];
			this.rawTags = [];
			this.folders = [];
			return;
		}
		const [notes, tags, trash, folders] = await Promise.all([
			platform.listNotes(),
			platform.listTags(),
			platform.listTrash(),
			platform.listFolders()
		]);
		this.notes = notes;
		this.rawTags = tags;
		this.trashNotes = trash;
		this.folders = folders;
		// The open note was deleted under us (a sync, another app): close it. One being
		// typed in stays, and its save brings the file back: no text gets lost.
		if (
			this.activeId &&
			!this.moving &&
			this.pending?.id !== this.activeId &&
			!notes.some((n) => n.id === this.activeId)
		)
			this.closeEditor();
		// Tabs of notes gone from disk close (mid-move, `pathMoved` re-points them instead).
		const gone = (t: string | null) =>
			t !== null && t !== this.activeId && !notes.some((n) => n.id === t);
		if (!this.moving && this.tabs.some(gone)) this.setTabs(this.tabs.filter((t) => !gone(t)));
		this.scheduleChanges();
		for (const cb of [...this.refreshListeners]) cb();
	}

	async pickWorkspace(): Promise<void> {
		// Note ids are relative: an edit still queued would land in the new folder.
		await this.flush();
		let path: string | null;
		try {
			path = await platform.pickWorkspace();
		} catch (err) {
			// Another space keeps its notes there.
			this.notify('error', err instanceof Error ? err.message : String(err));
			return;
		}
		if (path) {
			this.workspace = path;
			this.closeEditor();
			this.selectedTag = null;
			this.setTabs([]);
			this.syncProblem = this.lastSync = null;
			await this.refresh();
			await Promise.all([this.refreshChanges(), this.loadSyncStatus()]);
		}
	}

	/** Open a note: in its tab when it has one, else in a new tab after the current one. */
	async openNote(id: string, reload = false): Promise<void> {
		this.swipeOpen = null;
		this.setPrimaryView('notes');
		if (id === this.activeId && !reload) {
			this.view = 'editor';
			this.pane = 'editor';
			return;
		}
		if (this.noteMeta(id)?.encrypted && !(await this.ensureUnlocked())) return;
		const slot = this.tabIndex;
		await this.flush(); // persist any pending edits before switching
		// Load the body BEFORE flipping activeId. The editor is keyed on
		// editorSession, so its content must already be in place when the new
		// instance mounts — otherwise it mounts with stale/empty text.
		let content: string;
		try {
			content = await platform.readNote(id);
		} catch (err) {
			this.notify('error', this.vault?.errorText(err) ?? String(err));
			return;
		}
		this.draft = false; // a blank draft is simply discarded
		this.draftEncrypted = false;
		this.view = 'editor';
		this.pane = 'editor';
		this.activeContent = content;
		this.activeId = id;
		this.baseline = { id, text: content.replace(/\r\n?/g, '\n') };
		this.editing = this.defaultEditing();
		this.editorSession++;
		this.placeTab(id, slot);
		void platform.setState('lastOpenFile', id);
	}

	async createNote(): Promise<void> {
		this.setPrimaryView('notes');
		const slot = this.tabIndex;
		await this.flush(); // persist the outgoing note (or materialise a draft)
		// New notes land in the folder currently in view ('' = workspace root).
		this.draftFolder = this.trashOpen || this.chatsOpen ? '' : (this.selectedFolder ?? '');
		const sealed = this.sealsNew(this.draftFolder);
		// No file yet: open an in-memory draft on an empty H1 line. The first
		// save derives the filename from the typed title.
		this.view = 'editor';
		this.pane = 'editor';
		this.draft = true;
		this.draftEncrypted = sealed;
		this.activeId = null;
		this.activeContent = '# ';
		this.baseline = { id: null, text: '' };
		// A new note is for writing: always open it editable.
		this.editing = true;
		this.editorSession++;
		this.placeTab(null, slot);
	}

	// --- tabs (Settings → Editor) --------------------------------------------------

	/** The open note's tab, -1 for none. */
	get tabIndex(): number {
		if (this.draft) return this.tabs.indexOf(null);
		return this.activeId ? this.tabs.indexOf(this.activeId) : -1;
	}

	/** Ids of the notes open in tabs (the draft has none yet). */
	get tabIds(): string[] {
		return this.tabs.filter((t): t is string => t !== null);
	}

	private setTabs(tabs: (string | null)[]): void {
		this.tabs = tabs;
		void platform.setState('tabs', this.tabIds);
	}

	/**
	 * Give the note just opened (null: the draft) a tab: its own when it has
	 * one, else a new one right after the tab that was current (`slot`), or
	 * at the end when none was. With `maxTabs` open it takes over the current
	 * tab instead (the last one when none is current).
	 */
	private placeTab(id: string | null, slot: number): void {
		if (!this.settings.tabs) return;
		const tabs = [...this.tabs];
		const max = this.settings.maxTabs;
		if (!tabs.includes(id)) {
			if (max > 0 && tabs.length >= max) tabs[slot >= 0 ? slot : tabs.length - 1] = id;
			else tabs.splice(slot >= 0 ? slot + 1 : tabs.length, 0, id);
		}
		// A draft left blank was dropped on the way out: so is its tab.
		this.setTabs(tabs.filter((t) => t !== null || this.draft));
	}

	/** A lower limit closes the tabs past it, keeping the current one. */
	private limitTabs(): void {
		const max = this.settings.maxTabs;
		if (max <= 0 || this.tabs.length <= max) return;
		const tabs = this.tabs.slice(0, max);
		const at = this.tabIndex;
		if (at >= max) tabs[max - 1] = this.tabs[at];
		this.setTabs(tabs);
	}

	/** Close tab `i`; closing the current one opens its neighbour. */
	async closeTab(i: number): Promise<void> {
		if (i !== this.tabIndex) {
			this.setTabs(this.tabs.filter((_, k) => k !== i));
			return;
		}
		if (this.closingTab) return;
		this.closingTab = true;
		try {
			await this.flush(); // a draft with text becomes a note (and keeps its place)
			// The open note may have no tab by now (-1): its neighbour is still the one at `i`.
			const at = this.tabIndex;
			const closing = this.draft ? null : this.activeId;
			// Leftover draft tabs (null) go too: the only draft is the one closing.
			const rest = this.tabs.filter((t, k) => k !== at && t !== null);
			const next = rest[Math.min(at >= 0 ? at : i, rest.length - 1)];
			if (next) await this.openNote(next);
			// Nothing left, or the next one stayed shut (a locked note): no note open.
			if (!next || this.activeId !== next) this.closeEditor();
			// The tab goes once its neighbour is open, so the strip never shows a gap.
			this.setTabs(this.tabs.filter((t) => t !== null && t !== closing));
		} finally {
			this.closingTab = false;
		}
	}

	/** Step to the next (`1`) / previous (`-1`) tab, round the ends. */
	cycleTab(step: 1 | -1): void {
		const ids = this.tabs;
		if (ids.length < 2) return;
		const next = ids[(Math.max(this.tabIndex, 0) + step + ids.length) % ids.length];
		if (next) void this.openNote(next);
	}

	/** Turning tabs on starts with the open note's; off forgets them. */
	private tabsToggled(on: boolean): void {
		if (!on) this.setTabs([]);
		else if (this.draft || this.activeId) this.setTabs([this.draft ? null : this.activeId]);
	}

	/** No note open: an empty editor (and the phone back on the list). */
	private closeEditor(): void {
		this.cancelPending();
		this.activeId = null;
		this.activeContent = '';
		this.baseline = null;
		this.draft = false;
		this.draftEncrypted = false;
		if (this.pane === 'editor') this.pane = 'list';
		this.editorSession++;
		void platform.setState('lastOpenFile', null);
	}

	// --- view / edit mode ------------------------------------------------------

	/** Mode a note opens in, from the setting ('auto': view on touch, edit with a mouse). */
	private defaultEditing(): boolean {
		const o = this.settings.openIn;
		return o === 'edit' || (o === 'auto' && !this.touch);
	}

	setEditing(on: boolean): void {
		this.editing = on;
		if (!on) void this.flush();
	}

	toggleEditing(): void {
		this.setEditing(!this.editing);
	}

	/**
	 * Create a folder (under the selected folder if one is active, else the root)
	 * and select it so the user drops straight into the new scope.
	 */
	async createFolder(name: string): Promise<void> {
		const parent = this.chatsOpen ? '' : (this.selectedFolder ?? '');
		const rel = await platform.createFolder(name, parent);
		await this.refresh();
		if (rel) this.selectFolder(rel);
	}

	async deleteActive(): Promise<void> {
		if (this.activeId) await this.deleteNote(this.activeId);
	}

	async deleteNote(id: string): Promise<void> {
		// Locked notes are protected — the caller must unlock first.
		if (this.notes.find((n) => n.id === id)?.locked) return;
		const active = id === this.activeId;
		if (active) {
			this.cancelPending();
			if (this.pane === 'editor') this.pane = 'list';
			this.activeId = null;
			this.activeContent = '';
			void platform.setState('lastOpenFile', null);
		}
		// A write still in flight would put the file back after the delete.
		await this.settle(id);
		const tab = this.tabs.indexOf(id);
		if (tab >= 0) this.setTabs(this.tabs.filter((t) => t !== id));
		await platform.deleteNote(id);
		await this.refresh();
		// Its neighbour tab takes over, as when closing it (phones go back to the list).
		const next = this.tabs[Math.min(tab, this.tabs.length - 1)];
		if (active && tab >= 0 && next && this.layout !== 'phone') await this.openNote(next);
	}

	// --- trash operations --------------------------------------------------

	/** Move a trashed note back to its original location. */
	async restoreNote(trashId: string): Promise<void> {
		if (trashId === this.activeId) {
			this.cancelPending();
			this.activeId = null;
			this.activeContent = '';
			await this.settle(trashId);
		}
		await platform.restoreNote(trashId);
		await this.refresh();
	}

	/** Permanently delete a note from the trash — this cannot be undone. */
	async permanentDelete(trashId: string): Promise<void> {
		if (trashId === this.activeId) {
			this.cancelPending();
			this.activeId = null;
			this.activeContent = '';
			await this.settle(trashId);
		}
		await platform.permanentDelete(trashId);
		await this.refresh();
	}

	/** Permanently remove every note in Trash after one explicit confirmation. */
	async emptyTrash(): Promise<void> {
		const notes = [...this.trashNotes];
		if (!notes.length) return;
		const ok = await this.confirm({
			title: 'Delete all forever?',
			body: `${notes.length} ${notes.length === 1 ? 'note' : 'notes'} will be erased from disk. This can't be undone.`,
			confirm: 'Delete all',
			danger: true
		});
		if (!ok) return;
		for (const note of notes) await platform.permanentDelete(note.id);
		await this.refresh();
		this.notify('ok', 'Trash emptied');
	}

	// --- cheat sheet -------------------------------------------------------

	toggleCheatSheet(): void {
		this.cheatSheetOpen = !this.cheatSheetOpen;
	}

	// Folder / tag / trash are mutually-exclusive "scopes": picking one clears
	// the others so the note-list query always reflects a single active filter.
	// `filtered` is $derived, so every component re-queries the moment we flip
	// these — that's the "reactive selection" the UI needs.

	selectTag(path: string | null): void {
		this.view = 'editor';
		if (!this.listOpen) {
			this.listOpen = true;
			this.persistPanes();
		}
		this.zen = false;
		this.trashOpen = false;
		this.selectedFolder = null;
		// Touch layouts: tapping a tag always drills into it (no toggle-off).
		this.selectedTag = this.selectedTag === path && !this.touch ? null : path;
		this.pane = 'list';
		this.drawerOpen = false;
	}

	selectFolder(path: string | null): void {
		this.view = 'editor';
		this.trashOpen = false;
		this.selectedTag = null;
		this.selectedFolder = this.selectedFolder === path && !this.touch ? null : path;
		this.pane = 'list';
		this.drawerOpen = false;
	}

	/** Open the Trash view (its own note list). */
	openTrash(): void {
		this.view = 'editor';
		this.selectedTag = null;
		this.selectedFolder = null;
		this.trashOpen = true;
		this.pane = 'list';
		this.drawerOpen = false;
	}

	/** The saved AI chats (`.fr5a/chats/`), a list of their own like Trash. */
	openChats(): void {
		this.view = 'editor';
		this.trashOpen = false;
		this.selectedTag = null;
		this.selectedFolder = APP_CHATS_DIR;
		this.pane = 'list';
		this.drawerOpen = false;
	}

	/** "All Notes": clear every filter and show the whole tree. */
	showAllNotes(): void {
		this.view = 'editor';
		this.selectedTag = null;
		this.selectedFolder = null;
		this.trashOpen = false;
		this.pane = 'list';
		this.drawerOpen = false;
	}

	/** The graph / mind-map view is available: either feature is on. */
	get graphEnabled(): boolean {
		return this.settings.linkedNotes || this.settings.mindMaps;
	}

	/** What `activeMindMap` may show with the features that are on (null = the chooser). */
	private mapTarget(id: string | 'all' | null): string | 'all' | null {
		// Graph only: no chooser and no maps, Mod+G opens the graph itself.
		if (!this.settings.mindMaps) return 'all';
		if (id === 'all') return this.settings.linkedNotes ? 'all' : null;
		return id;
	}

	/** Mod+G: reopen the last map (or the graph); a missing map falls back to the chooser. */
	openGraph(): void {
		if (!this.graphEnabled) return;
		const target = this.mapTarget(this.lastMindMap);
		// The sidebar entry and Mod+G must not destroy the open canvas (undo, selection, viewport).
		if (this.view === 'graph' && this.activeMindMap === target) return;
		const request = ++this.mapOpenRequest;
		if (!target || target === 'all') {
			this.activeMindMap = target;
			this.setView('graph');
			return;
		}
		// Only load map persistence when a saved map is actually being reopened.
		// Do not show the chooser while checking: it unmounts an existing map.
		void (async () => {
			try {
				const { readMap, saved } = await import('../maps/files');
				await saved(target);
				const text = await readMap(target);
				if (request !== this.mapOpenRequest) return;
				if (text === null) {
					this.lastMindMap = null;
					void platform.setState('lastMindMap', null);
				}
				this.activeMindMap = text === null ? null : target;
				this.setView('graph');
			} catch (err) {
				if (request === this.mapOpenRequest)
					this.notify(
						'error',
						`Couldn’t open the map: ${err instanceof Error ? err.message : err}`
					);
			}
		})();
	}

	/** A successful rename keeps the last-map shortcut pointed at the same map. */
	renamedMindMap(from: string, to: string): void {
		if (this.lastMindMap !== from) return;
		++this.mapOpenRequest;
		this.lastMindMap = to;
		void platform.setState('lastMindMap', to);
	}

	/** A successful deletion clears only the remembered map it removed. */
	forgotMindMap(name: string): void {
		if (this.lastMindMap !== name) return;
		++this.mapOpenRequest;
		this.lastMindMap = null;
		void platform.setState('lastMindMap', null);
	}

	openMindMap(id: string | 'all' | null): void {
		if (!this.graphEnabled) return;
		++this.mapOpenRequest;
		this.activeMindMap = this.mapTarget(id);
		this.setView('graph');
		if (this.activeMindMap !== null) {
			this.lastMindMap = this.activeMindMap;
			void platform.setState('lastMindMap', this.lastMindMap);
		}
	}

	/**
	 * Follow a `[text](path.md)` link to a note the way the map resolves it
	 * (hidden folders left out).
	 */
	async openNoteLink(target: string): Promise<void> {
		if (!this.settings.linkedNotes) return;
		const from = this.activeId ?? joinPath(this.activeDir, '_');
		// Saved chats are linkable too (the storage move re-points links to them).
		const note = resolveNoteHref([...this.listedNotes, ...this.chatNotes], target, from);
		if (note) await this.openNote(note.id);
		else this.notify('error', `No note at “${target.trim()}”`);
	}

	/** The note a chat names: a path, with or without its extension, or a title. */
	namedNote(name: string): NoteMeta | undefined {
		const notes = [...this.listedNotes, ...this.chatNotes];
		const path = name.trim().replace(/^\/+/, '');
		const title = path.toLowerCase();
		return (
			notes.find((n) => n.id === path || n.id.replace(/\.[^./]+$/, '') === path) ??
			resolveNoteHref(notes, path, '') ??
			notes.find((n) => n.title.toLowerCase() === title)
		);
	}

	async openNamedNote(name: string): Promise<boolean> {
		const note = this.namedNote(name);
		if (note) await this.openNote(note.id);
		else this.notify('error', `No note called “${name.trim()}” here`);
		return !!note;
	}

	// --- stacked (compact) navigation ---------------------------------------

	setLayout(layout: Layout, touch: boolean): void {
		this.layout = layout;
		this.touch = touch;
		if (layout !== 'tablet') this.drawerOpen = false;
		if (touch) document.documentElement.setAttribute('data-touch', '');
		else document.documentElement.removeAttribute('data-touch');
	}

	toggleDrawer(): void {
		this.drawerOpen = !this.drawerOpen;
		// Tablets: the drawer and the AI sheet are both overlays: one at a time
		// (openHarness closes the drawer). The chat stays mounted for next time.
		if (this.drawerOpen && this.harnessOpen) this.closeHarness();
	}

	// --- AI harness ----------------------------------------------------------

	openHarness(): void {
		if (!this.aiPane) return;
		this.harnessLoaded = true;
		this.harnessOpen = true;
		this.drawerOpen = false;
		if (this.layout === 'phone') {
			this.view = 'editor';
			this.pane = 'harness';
		}
	}

	closeHarness(): void {
		this.harnessOpen = false;
		if (this.pane === 'harness') this.pane = this.activeId || this.draft ? 'editor' : 'list';
	}

	toggleHarness(): void {
		// On a phone the pane is "open" only while it is the one on screen.
		const visible = this.layout === 'phone' ? this.pane === 'harness' : this.harnessOpen;
		if (visible) this.closeHarness();
		else this.openHarness();
	}

	/** Does the top bar show a back button (phone layout only)? */
	get canGoBack(): boolean {
		if (this.layout !== 'phone') return false;
		if (this.view !== 'editor') return true;
		return this.viewFront ? this.viewTrail.length > 0 : this.pane !== 'nav';
	}

	/**
	 * One step back (top-bar button / Android back): close a dialog or the
	 * revealed swipe actions, leave Settings / Changes, close the drawer, or on
	 * phones editor → list → folders. False when there's nowhere to go (the
	 * host may then exit).
	 */
	back(): boolean {
		if (this.confirmRequest) {
			this.answerConfirm(false);
			return true;
		}
		if (this.promptRequest) {
			this.answerPrompt(null);
			return true;
		}
		for (let i = this.dismissers.length - 1; i >= 0; i--) {
			if (this.dismissers[i]() !== false) return true;
		}
		if (this.moveRequest || this.folderMenu) {
			this.moveRequest = null;
			this.folderMenu = null;
			return true;
		}
		if (this.contextMenu) {
			this.closeContextMenu();
			return true;
		}
		if (this.swipeOpen) {
			this.swipeOpen = null;
			return true;
		}
		if (this.view === 'graph' && this.graphDismiss?.()) return true;
		if (this.view === 'settings' && !this.settingsDirect) {
			const { page, section } = this.settingsAt;
			if (section) {
				this.settingsSection = page.id;
				return true;
			}
			if (this.layout === 'phone' && this.settingsDrill) {
				this.settingsDrill = false;
				return true;
			}
		}
		if (this.view === 'graph' && this.activeMindMap !== null && this.settings.mindMaps) {
			this.openMindMap(null);
			return true;
		}
		if (this.view !== 'editor') {
			this.view = 'editor';
			return true;
		}
		if (this.layout === 'phone' && this.activeSidePanel) {
			this.closeSidePanel();
			return true;
		}
		// A primary view: back to the one before it, else the host may exit.
		// Never onto the notes panes while Labs is off.
		if (this.viewFront) {
			while (this.viewTrail.length) {
				const prev = this.viewTrail[this.viewTrail.length - 1];
				this.viewTrail = this.viewTrail.slice(0, -1);
				if (prev === this.primaryView) continue;
				const before = this.primaryView;
				this.setPrimaryView(prev, false);
				if (this.primaryView !== before) return true;
			}
			return false;
		}
		if (this.drawerOpen) {
			this.drawerOpen = false;
			return true;
		}
		if (this.layout === 'tablet' && this.harnessOpen) {
			this.closeHarness();
			return true;
		}
		if (this.layout !== 'phone') return false;
		if (this.pane === 'harness') {
			this.closeHarness();
			return true;
		}
		if (this.pane === 'editor') {
			void this.flush();
			this.pane = 'list';
			return true;
		}
		if (this.pane === 'list') {
			this.pane = 'nav';
			return true;
		}
		return false;
	}

	// --- sidebar layout (persisted via electron-store) ----------------------

	/** Collapse every folder and subfolder in the sidebar tree. */
	collapseFolders(): void {
		for (const path of this.folders) this.sidebar.folderExpanded[path] = false;
		this.persistSidebar();
	}

	/** Collapse every tag and subtag in the sidebar tree. */
	collapseTags(): void {
		const visit = (nodes: TagNode[]) => {
			for (const node of nodes) {
				this.sidebar.tagExpanded[node.path] = false;
				visit(node.children);
			}
		};
		visit(this.tags);
		this.persistSidebar();
	}

	/** Show/hide a whole sidebar section ("Folders" / "Tags"). */
	toggleSection(section: 'folders' | 'tags'): void {
		if (section === 'folders') this.sidebar.foldersOpen = !this.sidebar.foldersOpen;
		else this.sidebar.tagsOpen = !this.sidebar.tagsOpen;
		this.persistSidebar();
	}

	// Expansion maps hold explicit overrides; the default is "top level open".
	isFolderExpanded(path: string, depth: number): boolean {
		return this.sidebar.folderExpanded[path] ?? depth < 1;
	}

	toggleFolderExpanded(path: string, depth: number): void {
		this.sidebar.folderExpanded[path] = !this.isFolderExpanded(path, depth);
		this.persistSidebar();
	}

	isTagExpanded(path: string, depth: number): boolean {
		return this.sidebar.tagExpanded[path] ?? depth < 1;
	}

	toggleTagExpanded(path: string, depth: number): void {
		this.sidebar.tagExpanded[path] = !this.isTagExpanded(path, depth);
		this.persistSidebar();
	}

	private persistSidebar(): void {
		void platform.setState('sidebar', $state.snapshot(this.sidebar));
	}

	// --- pinning -----------------------------------------------------------

	async setPinned(id: string, pinned: boolean): Promise<void> {
		if (await this.rewriteMeta(id, (text) => setPinned(text, pinned))) await this.refresh();
	}

	/**
	 * Rewrite a note's metadata comments (`edit`: its text → the new text);
	 * false when nothing changed. The open note is edited in the editor itself,
	 * from its own text and in one step: no keystroke falls between reading the
	 * text and writing the result (a remount would drop the keys typed while it
	 * ran, and their save would drop the new comment). Its update queues the
	 * save, which the flush writes after any write in flight.
	 */
	private async rewriteMeta(id: string, edit: (text: string) => string): Promise<boolean> {
		// A CSV note has no metadata lines: a comment would be a table row.
		if (isCsvPath(id)) return false;
		const ed = this.editor;
		if (id === this.activeId && ed && !this.draft) {
			const text = docToText(ed);
			const next = edit(text);
			if (next === text) return false;
			replaceLines(ed, next);
			this.queueSave(docToText(ed), this.editorSession); // as its update did (a no-op then)
			await this.flush();
			return true;
		}
		await this.flush();
		let content = await this.readForMeta(id);
		let next: string;
		for (;;) {
			next = edit(content);
			if (next === content) return false;
			const disk = await platform.writeNote(id, next, content);
			if (disk == null) break;
			content = disk; // changed meanwhile (a sync): edit that text
		}
		if (id === this.activeId && !this.draft) {
			// Open but without an editor: the next mount reads the new text.
			this.activeContent = next;
			this.editorReloadToken++;
		}
		return true;
	}

	async togglePin(id: string): Promise<void> {
		const note = this.notes.find((n) => n.id === id);
		await this.setPinned(id, !note?.pinned);
	}

	// --- locking -----------------------------------------------------------

	/**
	 * Write the note's locked flag to its metadata. A locked note is read-only in
	 * the editor and can't be deleted; only unlocking is allowed. Mirrors
	 * `setPinned`: flush live edits, rewrite the file, recreate the editor.
	 */
	async setLocked(id: string, locked: boolean): Promise<void> {
		if (await this.rewriteMeta(id, (text) => setLocked(text, locked))) await this.refresh();
	}

	async toggleLock(id: string): Promise<void> {
		const note = this.notes.find((n) => n.id === id);
		await this.setLocked(id, !note?.locked);
	}

	// --- AI privacy (hidden from cloud AI) --------------------------------------

	/** The note may only go to local AI providers (its own marker or its folder). */
	hiddenFromAi(note: { id: string; aiLocal?: boolean }): boolean {
		return this.settings.ai && isHidden(note, getAiSettings().config.localOnlyFolders);
	}

	/** How a folder is hidden from cloud AI: itself, through a parent, or not. */
	folderHidden(path: string): ReturnType<typeof folderPrivacy> {
		return this.settings.ai ? folderPrivacy(path, getAiSettings().config.localOnlyFolders) : null;
	}

	/** Why hiding from AI is refused right now (it encrypts, which needs a key), or null. */
	aiHideBlocked(): string | null {
		return hideBlockedReason({
			encryption: this.settings.encryption,
			hasKey: !!this.vault?.hasKey
		});
	}

	/**
	 * Hide a note from AI: write its `<!-- ai: local -->` marker, then encrypt
	 * it (public key only, so it works locked). The marker stays in the clear
	 * header, so every indexer still sees it. False when refused or it failed.
	 */
	async hideFromAi(id: string, quiet = false): Promise<boolean> {
		if (isCsvPath(id)) {
			if (!quiet) this.notify('error', 'CSV files can’t be hidden from AI or encrypted');
			return false;
		}
		const blocked = this.aiHideBlocked();
		if (blocked) {
			void this.askEncryptionSetup(blocked);
			return false;
		}
		const v = this.vault!;
		await this.flush();
		try {
			await this.rewriteMeta(id, (text) => setAiLocal(text, true));
			if (!this.noteMeta(id)?.encrypted) {
				await this.flush();
				await this.convertNote(id, true, v);
			}
		} catch (err) {
			await this.refresh();
			this.notify('error', v.errorText(err));
			return false;
		}
		await this.refresh();
		if (!quiet) this.notify('ok', 'Hidden from AI and encrypted');
		return true;
	}

	/** Drop the note's marker. Its encryption stays: decrypting is a separate choice. */
	async unhideFromAi(id: string): Promise<void> {
		if (await this.rewriteMeta(id, (text) => setAiLocal(text, false))) await this.refresh();
		this.notify('ok', 'Cloud AI may read this note');
	}

	/**
	 * Hide a folder from AI: list it (per device) and mark + encrypt every note
	 * below it. The markers make it hidden on every device and to the server;
	 * the folder then counts as encrypted, so new and moved-in notes are too.
	 */
	async hideFolderFromAi(path: string): Promise<boolean> {
		this.folderMenu = null;
		const blocked = this.aiHideBlocked();
		if (blocked) {
			void this.askEncryptionSetup(blocked);
			return false;
		}
		const v = this.vault!;
		const ai = getAiSettings();
		if (!ai.config.localOnlyFolders.includes(path)) ai.setFolderHidden(path, true);
		await this.flush();
		// The root ('', "Everything" in Settings → AI) holds every note.
		const notes = path ? this.notesUnder(path) : this.notes.filter((n) => !isCsvPath(n.id));
		let failed = 0;
		for (const n of notes) {
			try {
				if (!n.aiLocal) await this.rewriteMeta(n.id, (text) => setAiLocal(text, true));
			} catch {
				failed++;
			}
		}
		failed += await this.convertAll(
			notes.filter((n) => !n.encrypted).map((n) => n.id),
			true,
			v
		);
		await this.refresh();
		const count = `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`;
		if (failed) this.notify('error', `${failed} of ${count} couldn’t be hidden and encrypted`);
		else this.notify('ok', `“${baseOf(path)}” hidden from AI: ${count} encrypted`);
		return !failed;
	}

	/** Hiding from AI encrypts: without a key, offer to set one up (Settings → Encryption). */
	private async askEncryptionSetup(reason: string): Promise<void> {
		const ok = await this.confirm({
			title: 'Encryption needed',
			body: `Hiding from AI encrypts the note. ${reason}`,
			confirm: 'Set up encryption'
		});
		if (ok) this.openSettings('encryption');
	}

	/**
	 * Notes hidden from AI (their marker or a listed folder) that are still
	 * plain text: hidden before hiding encrypted. Encrypted only on request.
	 */
	plainHiddenNotes(): NoteMeta[] {
		const folders = getAiSettings().config.localOnlyFolders;
		return this.notes.filter((n) => !n.encrypted && isHidden(n, folders));
	}

	/** "Encrypt them" (Settings → Encryption): hide + encrypt each plain hidden note. */
	async encryptPlainHidden(): Promise<void> {
		const ids = this.plainHiddenNotes().map((n) => n.id);
		let failed = 0;
		for (const [i, id] of ids.entries()) {
			this.notify('ok', `Encrypting ${i + 1} of ${ids.length}…`);
			if (!(await this.hideFromAi(id, true))) failed++;
			if (this.aiHideBlocked()) return;
		}
		const count = `${ids.length} ${ids.length === 1 ? 'note' : 'notes'}`;
		if (failed) this.notify('error', `${failed} of ${count} couldn’t be encrypted`);
		else this.notify('ok', `${count} hidden from AI encrypted`);
	}

	/** Add the marker to notes that moved into a hidden folder (refreshes when any changed). */
	private async markHidden(ids: string[]): Promise<void> {
		let changed = false;
		for (const id of ids) {
			try {
				changed = (await this.rewriteMeta(id, (text) => setAiLocal(text, true))) || changed;
			} catch {
				// Locked away or gone meanwhile: the folder still hides it on this device.
			}
		}
		if (changed) await this.refresh();
	}

	/** Unlist the folder and drop its notes' markers. Their encryption stays. */
	async unhideFolderFromAi(path: string): Promise<void> {
		const ai = getAiSettings();
		if (ai.config.localOnlyFolders.includes(path)) ai.setFolderHidden(path, false);
		this.folderMenu = null;
		await this.flush();
		for (const n of path ? this.notesUnder(path) : this.notes) {
			if (!n.aiLocal) continue;
			try {
				await this.rewriteMeta(n.id, (text) => setAiLocal(text, false));
			} catch {
				// Gone meanwhile: nothing to unmark.
			}
		}
		await this.refresh();
		this.notify('ok', `Cloud AI may read “${baseOf(path)}”`);
	}

	// --- encryption ------------------------------------------------------------------

	/** A note of the list or the trash. */
	noteMeta(id: string): NoteMeta | undefined {
		return this.notes.find((n) => n.id === id) ?? this.trashNotes.find((n) => n.id === id);
	}

	/**
	 * Text for a metadata-line edit (pin / lock / AI). An encrypted note that
	 * can't be read right now is edited as file text: its metadata lines sit
	 * outside the ciphertext, and writing armored text passes straight through.
	 */
	private readForMeta(id: string): Promise<string> {
		const raw = this.noteMeta(id)?.encrypted && !this.vault?.unlocked;
		return (raw ? hostPlatform : platform).readNote(id);
	}

	/** Load the encryption code and key (switched on, or on at launch). */
	private async startVault(): Promise<void> {
		if (this.vault) return;
		const { Vault } = await import('../vault/vault.svelte');
		if (this.vault || !this.settings.encryption) return; // toggled meanwhile
		this.vault = await Vault.start({
			beforeLock: () => this.closeDecrypted(),
			changed: () => void this.vaultChanged(),
			autoLockMinutes: () => this.settings.autoLockMinutes
		});
		await this.vaultChanged();
	}

	/** Switched off: lock, unhook the wrapper, drop the key. */
	private async stopVault(): Promise<void> {
		const v = this.vault;
		if (!v) return;
		await v.lock();
		v.dispose();
		this.vault = null;
		await this.vaultChanged();
	}

	/** Before the key goes: pending edits reach disk (encrypted), decrypted text leaves the UI. */
	private async closeDecrypted(): Promise<void> {
		await this.flush();
		if (!this.activeEncrypted) return;
		// A new editor instance: the decrypted text and its undo history go with the old one.
		this.closeEditor();
	}

	/** Titles, tags and diffs of encrypted notes read differently now. */
	private async vaultChanged(): Promise<void> {
		await this.refresh();
		if (this.changes !== null) void this.refreshChanges();
		if (this.view === 'changes') void this.refreshStashes();
	}

	/** Ask for the passphrase if needed. False when encryption is off, has no key, or the user cancels. */
	async ensureUnlocked(): Promise<boolean> {
		const v = this.vault;
		if (!v) {
			this.notify('error', 'This note is encrypted. Turn on encryption in Settings to read it.');
			return false;
		}
		if (!v.hasKey) {
			this.notify('error', 'Add your encryption key in Settings to read encrypted notes.');
			this.openSettings('encryption');
			return false;
		}
		if (v.unlocked || (await v.unlockSaved())) return true;
		const pass = await this.prompt({
			title: 'Unlock encrypted notes',
			label: 'Key passphrase',
			value: '',
			confirm: 'Unlock',
			secret: true,
			check: (p) => (p ? null : 'Enter your passphrase.'),
			submit: (p) => v.unlock(p)
		});
		return pass !== null && v.unlocked;
	}

	lockVault(): void {
		void this.vault?.lock();
	}

	/** Encrypt a note, or turn it back into plain text (needs the unlocked key). */
	async setEncrypted(id: string, on: boolean): Promise<void> {
		const v = this.vault;
		if (!v) return;
		if (on && isCsvPath(id)) {
			this.notify('error', 'CSV files can’t be encrypted');
			return;
		}
		if (!v.hasKey) {
			this.notify('error', 'Create or import a key first.');
			this.openSettings('encryption');
			return;
		}
		const title = this.noteMeta(id)?.title ?? baseOf(id);
		if (on) {
			const ok = await this.confirm({
				title: 'Encrypt this note?',
				body: `“${title}” will be saved and synced as ciphertext that only your key opens. Its file name stays readable, and versions already pushed to git stay readable in the repository’s history.`,
				confirm: 'Encrypt'
			});
			if (!ok) return;
		} else if (!(await this.ensureUnlocked())) return;
		if (id === this.activeId) await this.flush();
		try {
			await this.convertNote(id, on, v);
		} catch (err) {
			this.notify('error', v.errorText(err));
			return;
		}
		await this.refresh();
		this.notify('ok', on ? 'Encrypted' : 'Saved as plain text');
	}

	/** Rewrite a note encrypted (public key only) or as plain text (needs the unlocked key). */
	private async convertNote(id: string, on: boolean, v: Vault): Promise<void> {
		if (on && isCsvPath(id)) throw new Error('CSV files can’t be encrypted.');
		for (;;) {
			const raw = await hostPlatform.readNote(id);
			if (isEncryptedNote(raw) === on) return;
			// Written only over the text it was made from: a note that changed meanwhile starts over.
			const disk = on
				? await platform.writeNote(id, await v.encrypt(raw), raw)
				: await hostPlatform.writeNote(id, await platform.readNote(id), raw);
			if (disk == null) return;
		}
	}

	/** Convert notes one by one; returns how many failed (e.g. encrypted with another key). */
	private async convertAll(
		ids: string[],
		on: boolean,
		v: Vault,
		onProgress?: (n: number) => void
	): Promise<number> {
		if (this.activeId && ids.includes(this.activeId)) await this.flush();
		let failed = 0;
		for (const [i, id] of ids.entries()) {
			onProgress?.(i + 1);
			try {
				await this.convertNote(id, on, v);
			} catch {
				failed++;
			}
		}
		return failed;
	}

	/** Notes in folder `path` and below that can carry metadata and encryption (not CSV files). */
	private notesUnder(path: string): NoteMeta[] {
		return path ? this.notes.filter((n) => n.id.startsWith(`${path}/`) && !isCsvPath(n.id)) : [];
	}

	/**
	 * Every note in the folder (and below) is encrypted. Such a folder stays
	 * that way: new notes and notes moved into it are encrypted too. It's read
	 * off the files, so it holds on every device.
	 */
	folderEncrypted(path: string): boolean {
		const notes = this.notesUnder(path);
		return notes.length > 0 && notes.every((n) => n.encrypted);
	}

	/**
	 * A note made in (or moved into) `folder` is encrypted: every note is
	 * (Settings → Encryption), or every note of that folder. Needs a key.
	 */
	sealsNew(folder: string): boolean {
		return !!this.vault?.hasKey && (this.settings.encryptNew || this.folderEncrypted(folder));
	}

	/** Some note in the folder is (`encrypted`) / isn't (`!encrypted`) encrypted. */
	folderHas(path: string, encrypted: boolean): boolean {
		return this.notesUnder(path).some((n) => n.encrypted === encrypted);
	}

	/** Encrypt every note in a folder (and below), or turn them all back into plain text. */
	async setFolderEncrypted(path: string, on: boolean): Promise<boolean> {
		this.folderMenu = null;
		const v = this.vault;
		if (!v) return false;
		if (!v.hasKey) {
			this.notify('error', 'Create or import a key first.');
			this.openSettings('encryption');
			return false;
		}
		const ids = this.notesUnder(path)
			.filter((n) => n.encrypted !== on)
			.map((n) => n.id);
		if (!ids.length) return true;
		const name = baseOf(path);
		const count = `${ids.length} ${ids.length === 1 ? 'note' : 'notes'}`;
		if (!on && !(await this.ensureUnlocked())) return false;
		const ok = await this.confirm(
			on
				? {
						title: `Encrypt everything in “${name}”?`,
						body: `${count} will be saved and synced as ciphertext that only your key opens, and new notes here will be too. File names stay readable, and versions already pushed to git stay readable in the repository’s history.`,
						confirm: 'Encrypt all'
					}
				: {
						title: `Remove encryption in “${name}”?`,
						body: `${count} will be saved as plain text again, readable by anyone with the files or the repository.`,
						confirm: 'Remove encryption',
						danger: true
					}
		);
		if (!ok) return false;
		const failed = await this.convertAll(ids, on, v);
		await this.refresh();
		if (failed)
			this.notify(
				'error',
				`${failed} of ${count} couldn’t be ${on ? 'encrypted' : 'decrypted'} (encrypted with another key?)`
			);
		else this.notify('ok', on ? `Encrypted ${count} in “${name}”` : `${count} saved as plain text`);
		return !failed;
	}

	/** The notes "Encrypt all notes" would encrypt: every plain one, except CSV tables. */
	plainNotes(): NoteMeta[] {
		return this.notes.filter((n) => !n.encrypted && !isCsvPath(n.id));
	}

	/** "Encrypt all notes" (Settings → Encryption): every note now, and every new one. */
	async encryptAllNotes(): Promise<void> {
		const v = this.vault;
		if (!v?.hasKey) return;
		const ids = this.plainNotes().map((n) => n.id);
		const count = `${ids.length} ${ids.length === 1 ? 'note' : 'notes'}`;
		const ok = await this.confirm({
			title: 'Encrypt all notes?',
			body: `${ids.length ? `${count}, and every new one on this device,` : 'Every new note on this device'} will be readable only with your key. Without the key and its passphrase they’re gone for good, so copy the key somewhere safe first. Titles and search need an unlock, and AI that runs on a server can’t read them. File names, pictures, CSV tables, mind maps and versions already in git stay readable.`,
			confirm: 'Encrypt all'
		});
		if (!ok) return;
		// First, so a note made meanwhile is encrypted as well.
		this.updateSettings({ encryptNew: true });
		if (this.draft) this.draftEncrypted = true;
		const failed = await this.convertAll(ids, true, v, (n) =>
			this.notify('ok', `Encrypting ${n} of ${ids.length}…`)
		);
		await this.refresh();
		if (failed) this.notify('error', `${failed} of ${count} couldn’t be encrypted`);
		else this.notify('ok', ids.length ? `Encrypted ${count}` : 'New notes are encrypted');
	}

	/** The open draft will be written encrypted from its first save. */
	toggleDraftEncrypted(): void {
		if (!this.vault?.hasKey) {
			this.notify('error', 'Create or import a key first.');
			this.openSettings('encryption');
			return;
		}
		this.draftEncrypted = !this.draftEncrypted;
	}

	// --- delete / hide folders ---------------------------------------------------------

	/** Move a folder and everything in it to the trash, after asking. */
	async deleteFolder(path: string): Promise<void> {
		this.folderMenu = null;
		const inside = (id: string) => id === path || id.startsWith(`${path}/`);
		const count = this.notes.filter((n) => inside(n.id)).length;
		const ok = await this.confirm({
			title: `Delete “${baseOf(path)}”?`,
			body: count
				? `The folder and its ${count} ${count === 1 ? 'note' : 'notes'} move to the Trash. Notes can be restored from there one by one.`
				: 'The empty folder is removed.',
			confirm: 'Move to Trash',
			danger: true
		});
		if (!ok) return;
		const activeInside = !!this.activeId && inside(this.activeId);
		if (activeInside) await this.flush();
		// Saves typed meanwhile wait for the delete (as for a move): then they're dropped, not written back.
		const run = platform.deleteFolder(path);
		this.moving = run;
		try {
			await run;
			if (activeInside) this.cancelPending();
		} catch (err) {
			this.notify('error', err instanceof Error ? err.message : String(err));
			return;
		} finally {
			if (this.moving === run) this.moving = null;
		}
		if (activeInside) {
			this.activeId = null;
			this.activeContent = '';
			this.baseline = null;
			if (this.pane === 'editor') this.pane = 'list';
			void platform.setState('lastOpenFile', null);
		}
		if (this.selectedFolder !== null && inside(this.selectedFolder)) this.selectedFolder = null;
		const expanded = Object.entries(this.sidebar.folderExpanded).filter(([k]) => !inside(k));
		if (expanded.length !== Object.keys(this.sidebar.folderExpanded).length) {
			this.sidebar.folderExpanded = Object.fromEntries(expanded);
			this.persistSidebar();
		}
		if (this.settings.hiddenFolders.some(inside))
			this.updateSettings({ hiddenFolders: this.settings.hiddenFolders.filter((f) => !inside(f)) });
		await this.refresh();
		this.notify('ok', `Moved “${baseOf(path)}” to the Trash`);
	}

	/** The hidden folder that keeps `path` (a folder, '' = root) out of the lists, or null. */
	hiddenParent(path: string): string | null {
		if (!path) return null;
		return this.settings.hiddenFolders.find((f) => path === f || path.startsWith(`${f}/`)) ?? null;
	}

	/** The extension-owned folder that keeps `path` (a folder, '' = root) out of the notes UI, or null. */
	ownedParent(path: string): string | null {
		if (!path) return null;
		return this.ownedFolders.find((f) => path === f || path.startsWith(`${f}/`)) ?? null;
	}

	/** Keep a folder out of the sidebar / All Notes, or bring it back. */
	setFolderListed(path: string, listed: boolean): void {
		this.folderMenu = null;
		const rest = this.settings.hiddenFolders.filter((f) => f !== path);
		this.updateSettings({ hiddenFolders: listed ? rest : [...rest, path].sort() });
		if (!listed && this.selectedFolder !== null && this.hiddenParent(this.selectedFolder))
			this.selectedFolder = null;
		this.notify(
			'ok',
			listed
				? `“${baseOf(path)}” is back in the sidebar`
				: `“${baseOf(path)}” hidden. Settings → General shows it again.`
		);
	}

	/** Open a hidden folder's notes (from Settings): the list shows them while it's selected. */
	openHiddenFolder(path: string): void {
		if (this.ownedParent(path)) return;
		this.view = 'editor';
		this.trashOpen = false;
		this.selectedTag = null;
		this.selectedFolder = path;
		this.pane = 'list';
		this.drawerOpen = false;
	}

	// --- move / rename -----------------------------------------------------------

	openMove(kind: MoveRequest['kind'], path: string): void {
		this.contextMenu = null;
		this.folderMenu = null;
		this.moveRequest = { kind, path };
	}

	/**
	 * An open menu or extension back handler, run by Back before anything else.
	 * Returning `false` lets Back fall through; returns an unregister.
	 */
	onDismiss(close: () => boolean | void): () => void {
		this.dismissers.push(close);
		return () => {
			this.dismissers = this.dismissers.filter((x) => x !== close);
		};
	}

	/** Subscribe to note-list refreshes (fires after each `refresh()` finishes); returns unsubscribe. */
	onRefreshed(cb: () => void): () => void {
		this.refreshListeners.add(cb);
		return () => this.refreshListeners.delete(cb);
	}

	/** Subscribe to moves (`from` → `to`, a note or a folder); returns an unsubscribe. */
	onMoved(cb: (from: string, to: string) => void): () => void {
		this.moveListeners.push(cb);
		return () => {
			this.moveListeners = this.moveListeners.filter((x) => x !== cb);
		};
	}

	folderExists(path: string): boolean {
		const p = path.toLowerCase();
		return (
			this.folders.some((f) => f.toLowerCase() === p) ||
			this.notes.some((n) => n.id.toLowerCase().startsWith(`${p}/`))
		);
	}

	async renameNote(id: string): Promise<void> {
		const dir = parentOf(id);
		const target = (v: string) => joinPath(dir, withNoteExt(cleanName(v), id));
		const name = await this.prompt({
			title: 'Rename note',
			label: 'File name',
			value: noteStem(id),
			confirm: 'Rename',
			check: (v) => {
				if (!cleanName(v)) return 'Enter a name.';
				const to = target(v).toLowerCase();
				return to !== id.toLowerCase() && this.notes.some((n) => n.id.toLowerCase() === to)
					? 'A note with that name is already in this folder.'
					: null;
			}
		});
		if (name !== null) await this.relocateNote(id, target(name));
	}

	/** Move a note into `folder` ('' = workspace root). */
	async moveNoteTo(id: string, folder: string): Promise<void> {
		if (parentOf(id) !== folder) await this.relocateNote(id, joinPath(folder, baseOf(id)));
	}

	async renameFolder(path: string): Promise<void> {
		const parent = parentOf(path);
		const name = await this.prompt({
			title: 'Rename folder',
			label: 'Folder name',
			value: baseOf(path),
			confirm: 'Rename',
			check: (v) => {
				const c = cleanName(v);
				if (!c) return 'Enter a name.';
				const to = joinPath(parent, c);
				return to.toLowerCase() !== path.toLowerCase() && this.folderExists(to)
					? 'A folder with that name is already here.'
					: null;
			}
		});
		if (name !== null) await this.relocateFolder(path, joinPath(parent, cleanName(name)));
	}

	/** Move a folder into `parent` ('' = workspace root). */
	async moveFolderTo(path: string, parent: string): Promise<void> {
		if (parentOf(path) === parent) return;
		if (parent === path || parent.startsWith(`${path}/`)) {
			this.notify('error', 'A folder can’t move into itself.');
			return;
		}
		await this.relocateFolder(path, joinPath(parent, baseOf(path)));
	}

	private async relocateNote(id: string, to: string): Promise<void> {
		const note = this.notes.find((n) => n.id === id);
		if (note && !(await this.keepsPrivacy(note.title, note.aiLocal ? null : id, to))) return;
		if (note && !(await extensions.noteMoving(id, to))) return;
		// Into a folder whose notes are all encrypted: this one is encrypted too.
		const v = this.vault;
		const seal = !!note && !note.encrypted && !isCsvPath(id) && this.sealsNew(parentOf(to));
		if (id === this.activeId) await this.flush();
		const next = await this.runMove(() => platform.moveNote(id, to));
		if (next === null) return;
		this.pathMoved(id, next);
		const sealed = seal && !(await this.convertAll([next], true, v!));
		await this.refresh();
		// Into a folder hidden from AI: the note carries the marker too.
		if (note && !note.aiLocal && this.folderHidden(parentOf(next)) !== null)
			await this.markHidden([next]);
		this.notify(
			'ok',
			parentOf(next) === parentOf(id)
				? `Renamed to ${baseOf(next)}`
				: `Moved to ${parentOf(next) || 'Notes'}${sealed ? ' and encrypted' : ''}`
		);
	}

	private async relocateFolder(from: string, to: string): Promise<void> {
		// A folder listed itself stays hidden (the setting moves along); only an inherited one can lapse.
		const self = getAiSettings().config.localOnlyFolders.includes(from);
		if (!self && !(await this.keepsPrivacy(baseOf(from), from, to))) return;
		const v = this.vault;
		const seal = this.sealsNew(parentOf(to));
		await this.flush();
		const next = await this.runMove(async () => {
			await extensions.folderMoving(from, to);
			return platform.moveFolder(from, to);
		});
		if (next === null) return;
		// Re-point first: a save waiting on the move writes as soon as it ends.
		this.pathMoved(from, next);
		await extensions
			.folderMoved(from, next)
			.catch((err) => this.notify('error', err instanceof Error ? err.message : String(err)));
		await getAiSettings().folderMoved(from, next);
		await this.refresh();
		// Now inside (or itself) a folder hidden from AI: its notes carry the marker too.
		if (this.folderHidden(next) !== null)
			await this.markHidden(
				this.notesUnder(next)
					.filter((n) => !n.aiLocal)
					.map((n) => n.id)
			);
		// Into an encrypted folder: its plain notes are encrypted too.
		const plain = seal ? this.notesUnder(next).filter((n) => !n.encrypted) : [];
		if (plain.length) {
			await this.convertAll(
				plain.map((n) => n.id),
				true,
				v!
			);
			await this.refresh();
		}
		this.notify(
			'ok',
			parentOf(next) === parentOf(from)
				? `Renamed to ${baseOf(next)}`
				: `Moved to ${parentOf(next) || 'Notes'}`
		);
	}

	/**
	 * Run a storage plan (Settings → Advanced → Folders & storage, `lib/storage.ts`):
	 * saves wait for it, then moved notes are re-pointed like any move and the
	 * open note is re-read (its links may have been rewritten).
	 */
	async migrateStorage(plan: StoragePlan): Promise<StorageResult> {
		if (!platform.migrateStorage) throw new Error('Not available on this device.');
		await this.flush();
		const run = platform.migrateStorage(plan);
		this.moving = run;
		try {
			const res = await run;
			for (const m of plan.moves) if (!isImagePath(m.from)) this.pathMoved(m.from, m.to);
			return res;
		} finally {
			if (this.moving === run) this.moving = null;
			await this.reloadFromDisk();
		}
	}

	/** Run a host move; saves queued meanwhile wait for it. Null (and a notice) on failure. */
	private async runMove(op: () => Promise<string>): Promise<string | null> {
		const run = op();
		this.moving = run;
		try {
			return await run;
		} catch (err) {
			this.notify('error', err instanceof Error ? err.message : String(err));
			return null;
		} finally {
			if (this.moving === run) this.moving = null;
		}
	}

	/**
	 * Moving out of a folder hidden from cloud AI would expose the note/folder
	 * at `path` (null = it stays hidden anyway): ask first.
	 */
	private async keepsPrivacy(name: string, path: string | null, to: string): Promise<boolean> {
		if (path === null || !this.settings.ai) return true;
		const folders = getAiSettings().config.localOnlyFolders;
		const now = folderPrivacy(parentOf(path), folders) ?? folderPrivacy(path, folders);
		if (!now || folderPrivacy(parentOf(to), folders)) return true;
		return this.confirm({
			title: 'Let cloud AI read it?',
			body: `“${name}” is hidden from cloud AI because it’s in “${now.folder || 'Notes'}”. Moved to “${parentOf(to) || 'Notes'}”, cloud providers could read it.`,
			confirm: 'Move anyway'
		});
	}

	/** Re-point everything that names a moved note / folder (open note, filters, expansion…). */
	private pathMoved(from: string, to: string): void {
		// Mind maps name notes by path: re-point them (the open map patches itself via onMoved).
		if (this.settings.mindMaps) {
			const open = this.view === 'graph' ? this.activeMindMap : null;
			void import('../maps/files').then((m) => m.rewriteMapsOnMove(from, to, open ?? undefined));
		}
		const active = this.activeId && remapPath(this.activeId, from, to);
		if (active) {
			// The editor is keyed on the session, not the id: no remount, caret stays.
			this.activeId = active;
			if (this.baseline) this.baseline = { ...this.baseline, id: active };
			void platform.setState('lastOpenFile', active);
		}
		if (this.pending) this.pending.id = remapPath(this.pending.id, from, to) ?? this.pending.id;
		if (this.drafted) this.drafted.id = remapPath(this.drafted.id, from, to) ?? this.drafted.id;
		if (this.tabs.some((t) => t !== null && remapPath(t, from, to) !== null))
			this.setTabs(this.tabs.map((t) => (t === null ? t : (remapPath(t, from, to) ?? t))));
		if (this.selectedFolder)
			this.selectedFolder = remapPath(this.selectedFolder, from, to) ?? this.selectedFolder;
		const expanded: Record<string, boolean> = {};
		let changed = false;
		for (const [k, v] of Object.entries(this.sidebar.folderExpanded)) {
			const nk = remapPath(k, from, to);
			if (nk !== null) changed = true;
			expanded[nk ?? k] = v;
		}
		if (changed) {
			this.sidebar.folderExpanded = expanded;
			this.persistSidebar();
		}
		const hidden = this.settings.hiddenFolders;
		if (hidden.some((f) => remapPath(f, from, to) !== null))
			this.updateSettings({ hiddenFolders: hidden.map((f) => remapPath(f, from, to) ?? f) });
		for (const cb of this.moveListeners) cb(from, to);
	}

	// --- images -------------------------------------------------------------------

	/** Folder of the open note, or the one the draft will be saved in. */
	get activeDir(): string {
		return this.activeId ? parentOf(this.activeId) : this.draftFolder;
	}

	private warnedPlainImage = false;

	/**
	 * Save an image pasted / dropped / picked into the open note under
	 * `.fr5a/assets/`. Resolves to its link from the note's folder,
	 * or null when it couldn't be saved (already told).
	 */
	async saveImage(file: File): Promise<string | null> {
		if (!platform.saveAsset) {
			this.notify('error', 'Images can’t be saved on this device.');
			return null;
		}
		try {
			const data = new Uint8Array(await file.arrayBuffer());
			const own = extensions.imageFolder(this.activeDir);
			const path = await platform.saveAsset(
				joinPath(own ?? ASSETS_DIR, assetName(file.name, file.type)),
				data
			);
			if (this.activeEncrypted && !own && !this.warnedPlainImage) {
				this.warnedPlainImage = true;
				this.notify('ok', `Image saved in ${ASSETS_DIR}/ — images aren’t encrypted.`);
			}
			return relativeLink(this.activeDir, path);
		} catch (err) {
			this.notify('error', `Couldn’t save the image: ${err instanceof Error ? err.message : err}`);
			return null;
		}
	}

	// --- notices + prompt dialog ---------------------------------------------------

	notify(kind: 'ok' | 'error', text: string): void {
		if (this.noticeTimer) clearTimeout(this.noticeTimer);
		this.notice = { kind, text };
		this.noticeTimer = setTimeout(() => (this.notice = null), kind === 'ok' ? 2400 : 5000);
	}

	prompt(req: Omit<PromptRequest, 'resolve'>): Promise<string | null> {
		this.promptRequest?.resolve(null);
		return new Promise((resolve) => (this.promptRequest = { ...req, resolve }));
	}

	answerPrompt(value: string | null): void {
		const r = this.promptRequest;
		this.promptRequest = null;
		r?.resolve(value);
	}

	// --- note context menu -------------------------------------------------

	openContextMenu(x: number, y: number, note: NoteMeta): void {
		this.contextMenu = { x, y, note };
	}

	closeContextMenu(): void {
		this.contextMenu = null;
	}

	// --- navigation / modes ------------------------------------------------

	setView(view: View): void {
		if (view !== 'graph') ++this.mapOpenRequest;
		this.view = view;
		this.drawerOpen = false;
		this.swipeOpen = null;
	}

	toggleSettings(): void {
		if (this.view === 'settings') this.setView('editor');
		else this.openSettings();
	}

	/** A page or section picked in Settings' own lists, or in the sidebar's. */
	showSettingsSection(id: SettingsSection): void {
		this.settingsDirect = false;
		this.settingsSection = id;
		this.settingsDrill = true;
	}

	/** Where a note toolbar button sits on this device (Settings → Toolbar). */
	barSpot(id: BarItem): BarSpot {
		return spotOf(this.settings.bar, id, this.layout === 'phone', this.touch);
	}

	setBarSpot(id: BarItem, spot: BarSpot): void {
		this.updateSettings({ bar: { ...this.settings.bar, [id]: spot } });
	}

	openSettings(section?: SettingsSection): void {
		if (section) this.settingsSection = section;
		this.settingsDirect = !!section;
		this.settingsDrill = !!section;
		this.setView('settings');
	}

	// --- confirmation dialog ---------------------------------------------------

	/** Ask before something irreversible; resolves false on cancel / back / Escape. */
	confirm(req: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> {
		this.confirmRequest?.resolve(false);
		return new Promise((resolve) => (this.confirmRequest = { ...req, resolve }));
	}

	answerConfirm(ok: boolean): void {
		const r = this.confirmRequest;
		this.confirmRequest = null;
		r?.resolve(ok);
	}

	// --- pane layout (persisted) ---------------------------------------------

	toggleList(): void {
		this.listOpen = !this.listOpen;
		this.persistPanes();
	}

	setWidth(pane: PaneName, px: number): void {
		this.widths[pane] = clampWidth(pane, px);
		this.persistPanes();
	}

	resetWidth(pane: PaneName): void {
		this.setWidth(pane, PANE_WIDTHS[pane].def);
	}

	private persistPanes(): void {
		if (this.paneTimer) clearTimeout(this.paneTimer);
		this.paneTimer = setTimeout(() => {
			const panes: PanePrefs = {
				sidebarOpen: this.sidebarOpen,
				listOpen: this.listOpen,
				widths: { ...this.widths }
			};
			this.sidebar.panes = panes;
			this.persistSidebar();
		}, 300);
	}

	toggleZen(): void {
		this.zen = !this.zen;
	}

	// --- settings ----------------------------------------------------------

	updateSettings(patch: Partial<Settings>): void {
		this.settings = { ...this.settings, ...patch };
		// Turning AI off unmounts the pane, so nothing of it stays alive.
		if (patch.ai === false) {
			this.closeHarness();
			this.harnessLoaded = false;
		}
		// The graph view owns every graph allocation and listener. Leaving it
		// unmounts the component immediately; the disabled feature has no runtime work.
		if (this.view === 'graph' && (patch.linkedNotes === false || patch.mindMaps === false)) {
			if (this.mapTarget(this.activeMindMap) !== this.activeMindMap || !this.graphEnabled)
				this.setView('editor');
		}
		if (patch.encryption !== undefined)
			void (patch.encryption ? this.startVault() : this.stopVault());
		if (patch.autoLockMinutes !== undefined) this.vault?.rearm();
		if (patch.tabs !== undefined) this.tabsToggled(patch.tabs);
		if (patch.maxTabs !== undefined) this.limitTabs();
		if (patch.autoSync !== undefined) this.followSync();
		void platform.setState('settings', $state.snapshot(this.settings));
		this.applyFonts();
		this.applyGhost();
		this.applyMotion();
		this.applyAccent();
	}

	private applyAccent(): void {
		// Full theming: the accent drives --accent plus tinted window surfaces
		// (--bg-primary / --bg-secondary / --text-main), so the whole app follows.
		applyPalette(accentById(this.settings.accent), this.theme);
	}

	private applyFonts(): void {
		const root = document.documentElement;
		root.style.setProperty('--font-ui', uiStack(this.settings.uiFont, this.settings.arFont));
		// One mixed-script stack drives the editor: English first (Latin), Arabic
		// next (fallback for Arabic glyphs) — applied in both LTR and RTL.
		root.style.setProperty(
			'--font-editor',
			editorStack(this.settings.enFont, this.settings.arFont)
		);
	}

	private applyGhost(): void {
		document.documentElement.setAttribute('data-ghost', this.settings.ghost ? 'on' : 'off');
	}

	/** `html[data-motion=off]` zeroes the CSS durations; `reducedMotion()` reads it for JS ones. */
	private applyMotion(): void {
		const root = document.documentElement;
		if (this.settings.animations) delete root.dataset.motion;
		else root.dataset.motion = 'off';
	}

	// --- auto-save (debounced 500ms) --------------------------------------

	/** Queue an edit from the editor of `session`; one from an editor already replaced is dropped. */
	queueSave(content: string, session: number): void {
		if (session !== this.editorSession) return;
		const prior = this.pending;
		if (prior && prior.session !== session) {
			// An older editor's last edit, not taken yet (a write was in flight): it
			// goes to its own note first, rather than being replaced or cancelled here.
			this.pending = null;
			void this.flush(prior);
		}
		if (!this.activeId && !this.draft) return;
		// Only write real edits. Opening a note can emit editor updates without
		// changing the text; writing then would bump the file's mtime and float
		// the note to the top of the list. (activeContent mirrors the disk; the
		// editor normalises CRLF, so compare against the normalised form.)
		if (this.activeId && content === this.activeContent.replace(/\r\n?/g, '\n')) {
			this.cancelPending();
			return;
		}
		const base = this.activeContent;
		this.pending = this.activeId
			? { id: this.activeId, content, base, session }
			: {
					id: DRAFT_ID,
					content,
					base,
					session,
					draft: { folder: this.draftFolder, encrypted: this.draftEncrypted }
				};
		this.saving = true;
		if (this.saveTimer) clearTimeout(this.saveTimer);
		const wait = this.titling() ? Math.max(TITLE_PAUSE, saveDebounce()) : saveDebounce();
		this.saveTimer = setTimeout(() => this.flush(), wait);
	}

	/** The queued edit is a new note's unfinished title (its file doesn't exist yet). */
	private titling(): boolean {
		const p = this.pending;
		return !!p?.draft && this.drafted?.session !== p.session && isTitleOnly(p.content);
	}

	/**
	 * Replace the open note's whole text from another view of it (an
	 * extension tab such as the CSV grid). The hidden editor takes the new
	 * lines, so the Note tab shows them, and the save is queued for the current
	 * editor session (debounced like typing) with `text` exactly as given, line
	 * endings included. Ignored for drafts and when no note is open.
	 */
	replaceActiveContent(text: string): void {
		if (!this.activeId || this.draft) return;
		const ed = this.editor;
		if (ed && !ed.isDestroyed && docToText(ed) !== text.replace(/\r\n?/g, '\n'))
			replaceLines(ed, text); // its update queues the LF text; the line below replaces it
		this.queueSave(text, this.editorSession);
	}

	/** Other writers' pending saves (an open mind map), flushed with the note's on leave. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- never read reactively
	private leaveHooks = new Set<() => Promise<void>>();

	/** Run `flush` too before the window closes / the app quits or pauses. Returns the unregister. */
	beforeLeave(flush: () => Promise<void>): () => void {
		this.leaveHooks.add(flush);
		return () => this.leaveHooks.delete(flush);
	}

	/**
	 * Write any pending edit to disk. Flushes run one at a time, each after the
	 * one before it, so awaiting one waits for every edit queued before it.
	 */
	flush(handed?: Pending): Promise<void> {
		const prev = this.flushing;
		// Always a tick later: called from an editor's teardown, reads of state
		// still see the values from before the switch that removed the editor.
		const run = (async () => {
			await prev;
			await this.writePending(handed);
		})();
		const done = run.then(
			() => {},
			() => {}
		);
		this.flushing = done;
		void done.then(() => {
			if (this.flushing === done) this.flushing = null;
		});
		return run;
	}

	private async writePending(handed?: Pending): Promise<void> {
		// Mid-move the old path is going away: write once the new one is known.
		if (this.moving) await this.moving.catch(() => {});
		const p = handed ?? this.pending;
		if (!handed) {
			if (this.saveTimer) clearTimeout(this.saveTimer);
			this.saveTimer = null;
			this.pending = null;
		}
		if (!p) return;
		let { id, base } = p;
		if (id === DRAFT_ID) {
			// The draft's file exists already (created by an earlier flush): write there.
			if (this.drafted?.session !== p.session) return this.materializeDraft(p);
			({ id, text: base } = this.drafted);
		}
		const open = () => p.session === this.editorSession && id === this.activeId;
		// Half an emoji can't be saved: keep the text as the file will have it.
		const content = p.content.replace(/\p{Cs}/gu, '\uFFFD');
		// Keep the in-memory copy in sync so re-derived UI (and a later reopen)
		// reflect what we just wrote without a round-trip.
		if (open()) this.activeContent = content;
		const text = await this.writeMerged(id, content, base);
		if (text !== content && open()) this.takeIn(text);
		this.saving = this.pending !== null;
		this.autoSync.edited();
	}

	/**
	 * Write a note whose text was made from `base`. When the file changed meanwhile (a sync,
	 * another app), both edits are merged. Resolves with the text it has now.
	 */
	async writeMerged(id: string, text: string, base: string): Promise<string> {
		for (;;) {
			const disk = await platform.writeNote(id, text, base);
			if (disk == null) return text;
			text = mergeText(base, text, disk);
			base = disk;
		}
	}

	/**
	 * The open note's file has `text` now, with edits from elsewhere: bring them into the editor.
	 * Only lines that differ change, so the caret, the undo history and what is being typed stay.
	 */
	private takeIn(text: string): void {
		const before = this.activeContent;
		this.activeContent = text;
		const ed = this.editor;
		if (!ed || ed.isDestroyed)
			this.editorReloadToken++; // the next mount reads it
		// Its update queues what was typed since, if anything.
		else replaceLines(ed, mergeText(before, docToText(ed), text));
		this.takenIn++;
	}

	/**
	 * First save of a draft: derive the filename from the first H1 typed and
	 * create the file. The editor instance is left alone (its key is
	 * editorSession, not the id), so typing continues uninterrupted. Runs inside
	 * a flush, so a second flush can't create the file again.
	 */
	private async materializeDraft(p: Pending): Promise<void> {
		const title = titleFromContent(p.content);
		if (title === null || !p.draft) {
			// Still blank (just the empty H1 scaffold) — keep it off the disk.
			this.saving = this.pending !== null;
			return;
		}
		const { folder, encrypted } = p.draft;
		// In a folder hidden from AI: the note carries the marker from its first save.
		const marked = this.folderHidden(folder) !== null;
		const content = p.content.replace(/\p{Cs}/gu, '\uFFFD');
		const text = marked ? setAiLocal(content, true) : content;
		const body = encrypted && this.vault ? await this.vault.encrypt(text) : text;
		const meta = await platform.createNote(title, folder, body);
		this.drafted = { session: p.session, id: meta.id, text };
		this.autoSync.edited();
		this.saving = this.pending !== null;
		// Still the open buffer: the draft becomes the open note. Left meanwhile
		// (another note opened), its text just lands in its own file.
		if (p.session === this.editorSession && this.draft) {
			this.draft = false;
			this.draftEncrypted = false;
			this.activeId = meta.id;
			this.activeContent = text;
			// The buffer gets the marker too, or its next save would drop it.
			const ed = this.editor;
			if (marked && ed) replaceLines(ed, setAiLocal(docToText(ed), true));
			if (this.tabs.includes(null)) this.setTabs(this.tabs.map((t) => t ?? meta.id));
			void platform.setState('lastOpenFile', meta.id);
		}
		await this.refresh();
	}

	private cancelPending(): void {
		if (this.saveTimer) clearTimeout(this.saveTimer);
		this.saveTimer = null;
		this.pending = null;
		this.saving = false;
	}

	/**
	 * Before note `id`'s file is deleted: drop its queued edit and wait out the
	 * write in flight. Another note's queued edit is written, not dropped.
	 */
	private async settle(id: string): Promise<void> {
		if (this.pending?.id === id) this.cancelPending();
		await this.flush();
	}

	// --- git sync ---------------------------------------------------------

	/**
	 * Sync with the remote, both ways. Pending edits are saved first, so git sees them. `quiet`: in
	 * the background. It shows and opens nothing; what it ran into waits on the Sync button.
	 */
	async sync(quiet = false): Promise<SyncOutcome> {
		if (!this.syncing) {
			this.syncing = quiet ? 'quiet' : 'shown';
			if (!quiet) this.showSyncMessage(null);
			return (this.syncRun = this.runSync(quiet));
		}
		if (quiet || this.syncing === 'shown') return { status: 'busy' };
		// Sync pressed while one runs in the background: that one shows from here on.
		this.syncing = 'shown';
		this.showSyncMessage(null);
		const out = await this.syncRun!;
		return out.status === 'blocked' ? this.sync() : out;
	}

	private async runSync(quiet: boolean): Promise<SyncOutcome> {
		const ended = this.autoSync.began();
		let out: SyncOutcome;
		let problem: string | null = null;
		try {
			// A title being typed names its file: its own save comes once the typing stops.
			while (this.titling()) await new Promise((r) => setTimeout(r, 100));
			await this.flush();
			// Let the open canvas land its debounced edits before Git snapshots the tree.
			await Promise.all([...this.leaveHooks].map((flush) => flush()));
			// A closed canvas no longer owns a leave hook, but its teardown save may
			// still be in flight. Keep the map module lazy until sync is requested.
			if (this.settings.mindMaps) {
				const { savedAll } = await import('../maps/files');
				await savedAll();
			}
			await extensions.beforeSync(quiet);
			const res = await platform.syncNow(quiet);
			if (!res.ok) {
				const { code } = res.error;
				out = code === 'busy' ? { status: 'busy' } : { status: 'error', code };
				problem = syncErrorMessage(res.error);
			} else if (res.result.status === 'ok') out = res.result;
			else {
				// 'conflict' is reported through the onSyncConflict event.
				out = { status: res.result.status };
				if (out.status === 'blocked')
					problem = 'Some notes changed here and on another device. Press Sync to choose.';
			}
		} catch (err) {
			const offline = (err as { code?: unknown } | null)?.code === 'network';
			out = { status: 'error', ...(offline ? { code: 'network' as const } : {}) };
			problem = err instanceof Error ? err.message : String(err);
		}
		const shown = this.syncing === 'shown';
		this.syncing = null;
		ended(out);
		if (shown && out.status === 'ok')
			this.showSyncMessage('ok', out.received || out.sent ? 'Synced' : 'Up to date');
		else if (shown && problem && out.status !== 'blocked') this.showSyncMessage('error', problem);
		if (out.status === 'busy') return out;

		// Offline is no news: the dot says whether something waits here.
		this.syncProblem = out.status === 'error' && out.code === 'network' ? null : problem;
		if (out.status === 'ok') this.lastSync = Date.now();
		// Once notes came in, `onSyncDone` does this after it reloaded them.
		if (!(out.status === 'ok' && out.received) && this.changes?.length !== 0)
			void this.refreshChanges(true);
		for (const cb of [...this.syncListeners]) cb(out);
		void this.loadSyncStatus().then(() => {
			if (shown && out.status === 'ok') void this.offerAutoSync();
		});
		return out;
	}

	/** Called after each sync with how it ended; returns an unsubscribe. */
	onSynced(cb: (out: SyncOutcome) => void): () => void {
		this.syncListeners.add(cb);
		return () => this.syncListeners.delete(cb);
	}

	/** Something here hasn't reached the remote yet, or the last sync ran into a problem. */
	syncWaits = $derived(
		!!this.syncStatus?.remote &&
			(this.syncStatus.unsent || !!this.changes?.length || this.syncProblem !== null)
	);

	/** Read where these notes sync to, and start or stop background syncs to match. */
	async loadSyncStatus(): Promise<void> {
		const folder = this.workspace;
		const status = folder ? await platform.syncStatus?.().catch(() => null) : null;
		if (folder !== this.workspace) return;
		this.syncStatus = status ?? null;
		this.followSync();
	}

	/** The open folder's notes sync by themselves (once they have a remote). */
	get syncsItself(): boolean {
		return this.settings.autoSync[this.workspace ?? ''] ?? SYNCS_BY_DEFAULT;
	}

	setSyncsItself(on: boolean): void {
		if (this.workspace)
			this.updateSettings({ autoSync: { ...this.settings.autoSync, [this.workspace]: on } });
	}

	private followSync(): void {
		if (this.syncStatus?.remote && this.syncsItself) this.autoSync.start();
		else this.autoSync.stop();
	}

	/**
	 * A folder that syncs through git set up outside the app: ask once, after a sync that worked,
	 * since background syncs commit and send by themselves.
	 */
	private async offerAutoSync(): Promise<void> {
		const folder = this.workspace;
		if (!folder || !this.syncStatus?.remote || SYNCS_BY_DEFAULT) return;
		if (this.settings.autoSync[folder] !== undefined) return;
		const on = await this.confirm({
			title: 'Sync these notes automatically?',
			body: 'fr5a commits and sends your edits shortly after you stop typing, and gets new ones every few minutes. You can change this in Settings → Sync.',
			confirm: 'Sync automatically',
			cancel: 'Not now'
		});
		if (folder === this.workspace) this.setSyncsItself(on);
	}

	showSyncMessage(kind: 'ok' | 'error' | 'conflict' | null, text = ''): void {
		if (this.syncMessageTimer) clearTimeout(this.syncMessageTimer);
		this.syncMessageTimer = null;
		this.syncMessage = kind ? { kind, text } : null;
		if (kind === 'ok') this.syncMessageTimer = setTimeout(() => (this.syncMessage = null), 2500);
	}

	/** Files may have changed under us (a sync, a conflict settled): re-read the open note. */
	async reloadFromDisk(): Promise<void> {
		if (this.syncMessage?.kind === 'conflict') this.showSyncMessage(null);
		await this.refresh();
		const id = this.activeId;
		if (!id || this.draft || !this.notes.some((n) => n.id === id)) return;
		// An edit that waits, or is being written: its save finds what came in, and merges.
		await this.flushing;
		const known = this.activeContent;
		const busy = () => this.pending || id !== this.activeId || known !== this.activeContent;
		if (busy()) return;
		const text = await platform.readNote(id).catch(() => null);
		if (text !== null && text !== known && !busy()) this.takeIn(text);
	}

	// --- theme ------------------------------------------------------------

	toggleTheme(): void {
		this.setTheme(this.theme === 'light' ? 'dark' : 'light');
	}

	setTheme(theme: 'light' | 'dark'): void {
		this.theme = theme;
		localStorage.setItem(THEME_KEY, this.theme);
		void platform.setState('theme', this.theme);
		this.applyTheme();
	}

	private applyTheme(): void {
		document.documentElement.setAttribute('data-theme', this.theme);
		// Accent hex differs per theme, so re-resolve it whenever the theme flips.
		this.applyAccent();
	}

	toggleSidebar(): void {
		this.sidebarOpen = !this.sidebarOpen;
		this.persistPanes();
	}
}

let instance: AppState | null = null;

export function getAppState(): AppState {
	return (instance ??= new AppState());
}

export type { AppState };
