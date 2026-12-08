/**
 * Shared, versioned contract between the fr5a host and installable extensions.
 * Types only (plus `EXT_API`), with no renderer imports so extensions can `import type` it.
 */

/** Current installable-extension API version supported by this host. */
export const EXT_API = 1;

/** Optional host capabilities an extension manifest may request. */
export type ExtPermission = 'widget';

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

/** Value that `main.js` passes to `globalThis.__fr5a.define(...)`. */
export interface ExtDefinition {
	/** Optional primary views added to the title bar switcher. */
	views?: ExtViewDef[];
	/** Optional Settings sections listed after built-in sections. */
	settings?: ExtSettingsDef[];
	/** Optional startup hook; may return a cleanup function run on uninstall/unload. */
	activate?(host: ExtensionHost): void | (() => void);
	/** Optional AI tools offered to the chat's model (when the provider takes tools). */
	tools?: ExtToolDef[];
	/**
	 * What the AI should know about this extension's data: where it lives, what it means, what
	 * it may and may not do. The host offers it as an `<id>_docs` tool next to `tools`. Called
	 * per request, so it can describe live state (which books exist, which are read-only).
	 */
	docs?(ai: ExtAiContext): string | Promise<string>;
	/**
	 * Views a tool can draw in the chat: a tool returns `{ text, view: { kind, data } }` and the
	 * transcript calls `chatViews[kind](el, data, host)`. The text is all the model sees; `data` is
	 * kept with the chat on this device. Return a teardown function.
	 */
	chatViews?: Record<string, ExtChatViewMount>;
}

/** Draw a tool's view into `el` (in the chat transcript); return a teardown function. */
export type ExtChatViewMount = (el: HTMLElement, data: unknown, host: ExtensionHost) => () => void;

/** What a tool may do, for the user's per-extension AI access setting. */
export type ExtToolAccess = 'read' | 'write';

/** The user's choice of what an extension's AI tools may do (Settings → Extensions). */
export type ExtAiAccess = 'all' | 'read' | 'none';

/** A tool's answer: text for the model, and optionally a view drawn in the chat. */
export interface ExtToolResult {
	text: string;
	view?: { kind: string; data: unknown };
}

/**
 * An AI tool contributed by an installed extension. The host hands it to the model next to its
 * own tools; the text `run` resolves with goes back to the model. A tool that changes data asks
 * the user first (e.g. `host.ui.confirm`): the host does not review extension tool calls.
 */
export interface ExtToolDef {
	/** `<extension id>_<name>` (dashes in the id as `_`), lowercase letters, digits and `_`. */
	name: string;
	/** What the tool does and when to use it, for the model. */
	description: string;
	/** JSON Schema of the arguments object (`{ type: 'object', properties, required }`). */
	parameters: Record<string, unknown>;
	/**
	 * `read` tools only look; anything else counts as `write`. With the user's AI access set to
	 * "Read only" the host offers only `read` tools, with "Off" none at all.
	 */
	access?: ExtToolAccess;
	/** Run one call with the model's arguments. */
	run(args: Record<string, unknown>, ai: ExtAiContext): Promise<string | ExtToolResult>;
}

/**
 * What this chat may read, for an extension tool. Both go through the host's own guarded
 * `list_notes` / `read_note`, so "hidden from cloud AI", encrypted-note rules and the chat's
 * mentions apply, and reading an encrypted note keeps the chat on the device.
 */
export interface ExtAiContext {
	/** Ids of the notes under `folder` this chat may read. */
	readable(folder: string): Promise<string[]>;
	/** A readable note's text, or `null` when this chat may not read it. */
	read(id: string): Promise<string | null>;
	/** What the user lets this extension's tools do: `all` or `read` (with `none` no tool runs). */
	access: ExtAiAccess;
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
	/** AI boundaries the extension sets on its own data. */
	ai: {
		/**
		 * Keep these workspace folders out of every AI chat, local models included: no listing,
		 * reading, mentioning or attaching. Replaces the previous list. Unlike "hidden from AI" it
		 * doesn't encrypt; the data stays plain on disk and in sync. The extension's own tools
		 * can't read them through the AI context either.
		 */
		block(folders: string[]): void;
		/** The user's AI access setting for this extension. */
		access(): ExtAiAccess;
	};
	/** Run another JS file from this package; resolves with the value passed to `define()`. Cached. */
	load<T = unknown>(file: string): Promise<T>;
}
