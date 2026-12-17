/**
 * Shared, versioned contract between the fr5a host and installable extensions.
 * Types only (plus `EXT_API`), with no renderer imports so extensions can `import type` it.
 */

/** Current installable-extension API version supported by this host. */
export const EXT_API = 1;

/** Optional host capabilities an extension manifest may request. */
export type ExtPermission = 'widget' | 'network';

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
	/**
	 * When true, this view may also be opened in the host's right-side tab dock alongside
	 * Notes / Chat (using `sideMount`, or `mount` if omitted).
	 */
	side?: boolean;
	/** Optional compact UI mount when opened in the side tab dock; defaults to `mount`. */
	sideMount?: ExtMount;
	/** Preferred side panel width in pixels when `side` is true (clamped by host). */
	sideWidth?: number;
}

/** Dedicated side-tab panel contributed by an installed extension. */
export interface ExtSidePanelDef {
	/** Unique side-panel identifier within this extension. */
	id: string;
	/** Label shown on the side tab and panel header. */
	label: string;
	/** Host icon name from `lib/icons.ts`. */
	icon: string;
	/** Optional preferred width in pixels (clamped by host). */
	width?: number;
	/** Optional view id in the same extension that "Expand" switches to. */
	viewId?: string;
	/** Mounts the side panel's UI into the provided container element. */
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
export interface ExtRunContext {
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

/** Slash-command mode contributed by an installed extension. */
export interface ExtModeDef {
	/** Slash-command name (without leading `/`). */
	name: string;
	description: string;
	/** Allowed tool names, or `null`/omitted for all tools. */
	tools?: string[] | null;
	prompt: string;
}

/** Everything an extension AI tool gets about the run: what it may read, and how to ask first. */
export type ExtToolContext = ExtRunContext & ExtAiContext;

/** Value that `main.js` passes to `globalThis.__fr5a.define(...)`. */
export interface ExtDefinition {
	/** Optional primary views added to the title bar switcher / side nav. */
	views?: ExtViewDef[];
	/** Optional right-side dockable tab panels that stay open alongside Notes / Chat. */
	sidePanels?: ExtSidePanelDef[];
	/** Optional Settings sections listed after built-in sections. */
	settings?: ExtSettingsDef[];
	/** Optional slash-command modes registered into the harness skill picker. */
	modes?: ExtModeDef[];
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
 * the user first: `ctx.propose` shows the host's approval card, or use `host.ui.confirm`.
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
	run(
		args: Record<string, unknown>,
		ctx: ExtToolContext,
		host: ExtensionHost
	): Promise<string | ExtToolResult>;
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

/** Live metadata describing an AI agent known to the host. */
export interface ExtAgentInfo {
	/** Stable identifier (e.g. `'main'`, `'coder'`, or local tab/provider id). */
	id: string;
	/** Human-readable display name. */
	name: string;
	/** Optional short role or description. */
	role?: string;
	/** Optional full instructions/system prompt (`AGENT.md` or skill body), may include inline `pixel-hq` config. */
	instructions?: string;
	/** Optional model name. */
	model?: string;
	/** Optional permission level (`'read'` or `'write'`). */
	access?: 'read' | 'write';
	/** Optional list of enabled tool names. */
	tools?: string[];
	/** Optional connected app names. */
	apps?: string[];
	/** Optional company/group label. */
	company?: string;
	/** Optional company summary (`about`). */
	companyAbout?: string;
	/** Where this agent runs: `'cloud'` (server teammate) or `'local'` (on-device harness). */
	source: 'cloud' | 'local';
}

/** Activity event types emitted by running agents. */
export type ExtAgentEventKind =
	| 'run.started'
	| 'text.delta'
	| 'tool.started'
	| 'tool.finished'
	| 'tool.error'
	| 'spawn.started'
	| 'spawn.finished'
	| 'approval.requested'
	| 'approval.decided'
	| 'question.asked'
	| 'question.answered'
	| 'task.log'
	| 'task.output'
	| 'run.finished';

/** A single live agent activity event observed by the host. */
export interface ExtAgentEvent {
	kind: ExtAgentEventKind;
	/** Run id this event belongs to. */
	runId: string;
	/** Parent run id when this run was spawned by another agent. */
	parentRunId?: string;
	/** Agent id performing the action. */
	agentId: string;
	/** Optional display name of the agent. */
	agentName?: string;
	/** Child agent id when `kind` is `spawn.started` or `spawn.finished`. */
	childAgentId?: string;
	/** Child run id when `kind` is `spawn.started` or `spawn.finished`. */
	childRunId?: string;
	/** Tool name for tool/approval events. */
	tool?: string;
	/** Short preview text (task summary, question, log line, or error). */
	text?: string;
	/** Terminal status for `run.finished` / `spawn.finished`. */
	status?: string;
	/** Event timestamp in ms since Unix epoch. */
	at: number;
}

/** Live feed of host agents and their activity events, and a way to message them. */
export interface ExtensionHostAgents {
	/** Snapshot of all known agents across active runtimes. */
	list(): ExtAgentInfo[];
	/** Snapshot of recent agent activity events (oldest first). */
	recentEvents(): ExtAgentEvent[];
	/** Subscribe to agent roster changes; returns unsubscribe. */
	onRoster(cb: (agents: ExtAgentInfo[]) => void): () => void;
	/** Subscribe to live agent activity events; returns unsubscribe. */
	onEvent(cb: (event: ExtAgentEvent) => void): () => void;
	/**
	 * Open the user's AI chat and send `text` in it, as if they typed it there. `agentId` (from
	 * `list()`) starts a chat with that agent when the open one is with another. Resolves to
	 * false when nothing was sent: no AI set up, it is still answering, or the user cancelled.
	 */
	ask?(text: string, agentId?: string): Promise<boolean>;
}

/** A request made through `host.http`. */
export interface ExtHttpRequest {
	/** `https://`, or `http://` on this computer (localhost). */
	url: string;
	method?: 'GET' | 'POST';
	headers?: Record<string, string>;
	body?: string;
	/** Give up after this many ms (default 20 s). */
	timeoutMs?: number;
}

/** Non-2xx answers come back as data too; only a failed connection rejects. */
export interface ExtHttpResponse {
	status: number;
	/** Lowercase names. */
	headers: Record<string, string>;
	body: string;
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
		/** Open one of this extension's side panels (omit `id` to open its first side panel). */
		openSidePanel?(id?: string): void;
		/** Close this extension's side panel if currently open. */
		closeSidePanel?(): void;
		/** True when the given side panel (or any of this extension's side panels) is open. */
		isSidePanelOpen?(id?: string): boolean;
	};
	/** Live feed of the user's AI agents and their activity events. */
	agents?: ExtensionHostAgents;
	/** User-initiated file export and import helpers. */
	files: {
		/** Save or download a text file; see `SaveFileResult` for where it went. */
		save(name: string, text: string, mime: string): Promise<SaveFileResult>;
		/** Open a file picker matching `accept`; returns file name and text, or `null` if cancelled. */
		pick(accept: string): Promise<{ name: string; text: string } | null>;
	};
	/** Requests to the extension's own service; only when the manifest requests `'network'`. */
	http?: {
		request(req: ExtHttpRequest): Promise<ExtHttpResponse>;
	};
	/** Tokens and keys, kept in the device's secure storage (never in `state` or a note). */
	secrets?: {
		get(name: string): Promise<string | null>;
		/** `null` removes it. */
		set(name: string, value: string | null): Promise<void>;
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
