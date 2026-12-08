/**
 * Shared, versioned contract between the fr5a host and installable extensions.
 * Types only (plus `EXT_API`), with no renderer imports so extensions can `import type` it.
 */

/** Current installable-extension API version supported by this host. */
export const EXT_API = 1;

/** Optional host capabilities an extension manifest may request. */
export type ExtPermission = 'widget';

/** Optional AI agent guide and file-matching hints shipped in a `.fr5ax` manifest. */
export interface ExtAgentMeta {
	/** Small Markdown guide (<= 16 KiB) explaining this extension's files and safe read/write rules for AI agents. */
	doc: string;
	/** Default workspace folder prefixes managed by this extension (e.g. `['NotesExt']`). */
	folders?: string[];
	/** Optional file marker identifying this extension's files (e.g. `'<!-- fr5a-ext: 1 -->'`). */
	marker?: string;
}

/** Metadata describing an installable extension inside a `.fr5ax` package. */
export interface ExtManifest {
	/** Unique slug (`/^[a-z][a-z0-9-]{1,39}$/`); registered in the host as `ext.<id>`. */
	id: string;
	/** Human-readable name shown in Settings. */
	name: string;
	/** Semantic version in `x.y.z` format. */
	version: string;
	/** `EXT_API` version this extension was built for. */
	api: 1;
	/** Entry JS file executed at startup (e.g. `'main.js'`). */
	main: string;
	/** Optional short summary shown on the install screen and in Settings. */
	description?: string;
	/** Optional host permissions requested by the extension. */
	permissions?: ExtPermission[];
	/** Optional Markdown guide and workspace hints for AI agents. */
	agent?: ExtAgentMeta;
}

/** On-disk JSON shape of a `.fr5ax` installable extension package file. */
export interface ExtPackageFile {
	/** Package format identifier. */
	format: 'fr5a-extension';
	/** Validated extension manifest. */
	manifest: ExtManifest;
	/** Map of JS filename to classic IIFE source code. */
	files: Record<string, string>;
}

/** Stored metadata for an extension installed on this device. */
export interface InstalledExt {
	/** Manifest of the installed package. */
	manifest: ExtManifest;
	/** Filenames stored in this extension's package directory. */
	files: string[];
	/** Installation timestamp (ms since Unix epoch). */
	installedAt: number;
}

/** Mounts an extension UI into a host element and returns a teardown callback. */
export type ExtMount = (el: HTMLElement, host: ExtensionHost) => () => void;

/** Primary view contributed by an installed extension. */
export interface ExtViewDef {
	/** Unique view identifier (may not be `'notes'`). */
	id: string;
	/** Accessible label shown in the title bar switcher. */
	label: string;
	/** Host icon name from `lib/icons.ts`. */
	icon: string;
	/** Mounts the view's UI into the provided container element. */
	mount: ExtMount;
}

/** Settings section contributed by an installed extension. */
export interface ExtSettingsDef {
	/** Unique section identifier (may not shadow a built-in Settings id). */
	id: string;
	/** Section title shown in Settings navigation. */
	label: string;
	/** Host icon name from `lib/icons.ts`. */
	icon: string;
	/** One-line description shown under the label on phones. */
	desc: string;
	/** Mounts the settings section UI into the provided container element. */
	mount: ExtMount;
}

/** User-approved change proposed by an extension AI tool. */
export interface ExtToolProposal {
	/** Short card title shown in the AI approval header (e.g. `'Extension · Workspace'`). */
	label: string;
	/** Human-readable bullet lines describing the change. */
	summary?: string[];
	/** Optional before/after text for the raw diff toggle (defaults to empty string). */
	before?: string;
	after?: string;
	/** Called only after the user clicks Apply. Returns the tool result string. */
	apply(): Promise<string>;
}

/** Per-run privacy and approval context handed by the host to an extension AI tool. */
export interface ExtToolContext {
	/** True when the active AI provider runs locally on the user's hardware. */
	localProvider: boolean;
	/** True when the user allows AI to read unlocked encrypted notes in this session. */
	aiReadsEncrypted: boolean;
	/**
	 * Check whether the active AI run may read/write data in workspace folder `path`.
	 * Returns `null` when allowed, or a human-readable refusal reason (hidden from cloud AI,
	 * vault locked, or encrypted notes blocked for AI).
	 */
	canAccessFolder(path: string): string | null;
	/** Mark this chat session as sensitive (keep on device / encrypt if saved) when reading encrypted data. */
	markSensitive(): void;
	/** Show the host's native approval card and run `proposal.apply()` only if the user approves. */
	propose(proposal: ExtToolProposal): Promise<string>;
}

/** AI tool contributed by an installed extension. */
export interface ExtToolDef {
	/** Tool name matching `/^[a-z][a-z0-9_-]{1,63}$/`, prefixed with `<extId>_` (hyphens as `_`). */
	name: string;
	description: string;
	parameters: Record<string, unknown>;
	run(args: Record<string, unknown>, ctx: ExtToolContext, host: ExtensionHost): Promise<string>;
}

/** Slash-command mode contributed by an installed extension. */
export interface ExtModeDef {
	/** Slash-command name (without leading `/`). */
	name: string;
	description: string;
	/** Allowed tool names, or `null`/omitted for all tools. */
	tools?: string[] | null;
	prompt: string;
}

/** Value that `main.js` passes to `globalThis.__fr5a.define(...)`. */
export interface ExtDefinition {
	/** Optional primary views added to the title bar switcher. */
	views?: ExtViewDef[];
	/** Optional Settings sections listed after built-in sections. */
	settings?: ExtSettingsDef[];
	/** Optional AI tools registered into the harness (prefixed `<extId>_`). */
	tools?: ExtToolDef[];
	/** Optional slash-command modes registered into the harness skill picker. */
	modes?: ExtModeDef[];
	/** Optional startup hook; may return a cleanup function run on uninstall/unload. */
	activate?(host: ExtensionHost): void | (() => void);
}

/** Summary metadata of a workspace note exposed to extensions. */
export interface ExtNote {
	/** Workspace-relative path of the note (e.g. `'Money/Personal/log-1.md'`). */
	id: string;
	/** Indexed note title. */
	title: string;
	/** Last-modified timestamp (ms since Unix epoch). */
	mtime: number;
	/** Whether the note body is encrypted with OpenPGP. */
	encrypted: boolean;
	/** Whether the note is marked hidden from cloud AI (`<!-- ai: local -->`). */
	aiLocal: boolean;
}

/** Effective encryption and AI-privacy state of a workspace folder. */
export interface FolderPrivacy {
	/** True when every note in the folder is encrypted. */
	encrypted: boolean;
	/** True when the folder (or an ancestor) is hidden from cloud AI. */
	hiddenFromAi: boolean;
}

/** Structured content rendered by a host home-screen widget (Android). */
export interface WidgetContent {
	/** Heading displayed at the top of the widget. */
	title: string;
	/** Key-value summary lines shown in the widget body. */
	lines: { label: string; value: string }[];
	/** Primary action button on the widget. */
	button: { label: string; action: string };
}

/**
 * Outcome of saving an exported file: `'saved'` where the host normally saves (desktop: the
 * picked path; Android / iOS: Documents/fr5a/), `'saved-app'` in the app's own files folder
 * because Documents wasn't writable (Android/data/<app>/files/fr5a/, Android 10 and older),
 * `'downloaded'` a browser download, `null` cancelled.
 */
export type SaveFileResult = 'saved' | 'saved-app' | 'downloaded' | null;

/** Plain-object API passed by the host to an installed extension. */
export interface ExtensionHost {
	/** Host extension API version (`EXT_API`). */
	api: 1;
	/** Identifier of this extension (`manifest.id`). */
	extId: string;
	/** Runtime platform: `'linux' | 'darwin' | 'win32' | 'android' | 'ios' | 'web'`. */
	platform: string;
	/** Workspace note and folder operations. */
	notes: {
		/** Return every indexed note, including notes inside extension-owned folders. */
		list(): ExtNote[];
		/** Read raw text of a note; throws an error with `name: 'VaultLockedError'` while locked. */
		read(id: string): Promise<string>;
		/** Overwrite an existing note's text. */
		write(id: string, text: string): Promise<void>;
		/** Create a note in `folder` (`''` = workspace root) and return its note id. */
		create(folder: string, fileName: string, text: string): Promise<string>;
		/** Create a workspace folder (and any missing parent directories). */
		createFolder(path: string): Promise<void>;
		/** Subscribe to notifications after the host refreshes its note list; returns unsubscribe. */
		onChanged(cb: () => void): () => void;
		/** Claim workspace folders to hide from the notes UI (still synced and visible to AI). */
		own(folders: string[]): void;
	};
	/** Folder encryption and AI-privacy controls. */
	privacy: {
		/** Read the current encryption and AI-privacy status of `path`. */
		folder(path: string): FolderPrivacy;
		/** Encrypt or decrypt all notes in `path`; returns true if applied. */
		setEncrypted(path: string, on: boolean): Promise<boolean>;
		/** Hide `path` from cloud AI (always encrypts) or allow cloud AI again; returns true if applied. */
		setHiddenFromAi(path: string, on: boolean): Promise<boolean>;
		/** True when encryption is enabled and a keypair is configured on this device. */
		encryptionReady(): boolean;
		/** True when encryption is enabled and the vault is currently locked. */
		locked(): boolean;
		/** Prompt the user to unlock the vault; returns true if unlocked. */
		unlock(): Promise<boolean>;
	};
	/** Per-device, non-synced JSON state scoped to this extension. */
	state: {
		/** Load the saved JSON state for this extension, or `null` if unset. */
		load<T>(): Promise<T | null>;
		/** Save a JSON-serializable value (or `null` to clear) for this extension. */
		save(value: unknown): Promise<void>;
	};
	/** Host UI dialogs, notices, layout queries and navigation hooks. */
	ui: {
		/** Show a short toast notice. */
		notify(kind: 'ok' | 'error', text: string): void;
		/** Show a confirmation dialog; resolves to true when confirmed. */
		confirm(req: {
			title: string;
			message?: string;
			confirm?: string;
			danger?: boolean;
		}): Promise<boolean>;
		/** Show a text prompt dialog; resolves to the entered string or `null` if cancelled. */
		prompt(req: {
			title: string;
			label?: string;
			value?: string;
			placeholder?: string;
		}): Promise<string | null>;
		/** Current responsive layout mode of the host window. */
		layout(): 'phone' | 'tablet' | 'desktop';
		/** True when the host is running in touch mode. */
		touch(): boolean;
		/** Subscribe to layout or touch-mode changes; returns unsubscribe. */
		onLayout(cb: () => void): () => void;
		/** Register a Back handler (return `true` if handled); returns unsubscribe. */
		onBack(cb: () => boolean): () => void;
		/** Switch the host to one of this extension's primary views by its view id. */
		showView(id: string): void;
	};
	/** User-initiated file export and import helpers. */
	files: {
		/** Save or download a text file; see `SaveFileResult` for where it went. */
		save(name: string, text: string, mime: string): Promise<SaveFileResult>;
		/** Open a file picker matching `accept`; returns file name and text, or `null` if cancelled. */
		pick(accept: string): Promise<{ name: string; text: string } | null>;
	};
	/** Present only on hosts with a home-screen widget and when the manifest requests `'widget'`. */
	widget?: {
		/** Update the widget's displayed content, or pass `null` to clear it. */
		set(content: WidgetContent | null): Promise<void>;
		/** Subscribe to widget button actions; returns unsubscribe. */
		onAction(cb: (action: string) => void): () => void;
	};
	/** Run another JS file from this package; resolves with the value passed to `define()`. Cached. */
	load<T = unknown>(file: string): Promise<T>;
}
