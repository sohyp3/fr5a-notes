import type { Component, Snippet } from 'svelte';
import type { ExtRunContext } from '../../../../shared/extApi';
import type { Skill } from '../harness/skills';
import type { Tool } from '../harness/tools';
import type { LoopOptions } from '../harness/loop';
import { parseFrontmatter, type FrontValue } from '../harness/frontmatter';
import type { IconName } from '../icons';
import type { MenuItem } from '../components/ActionMenu.svelte';
import type { PlatformApi } from '../platform/types';
import { APP_ASSETS_DIR as ASSETS_DIR } from '../../../../shared/paths';
import type { OldSettingsPage, SettingsPage, SettingsSection } from '../settingsSections';

export interface DocumentContext {
	id: string;
	content: string;
	frontmatter: Readonly<Record<string, FrontValue>>;
}
export interface DocumentType {
	id: string;
	/** A matcher may inspect the filename, source or flat Markdown flags. */
	matches(document: DocumentContext): boolean;
}
export interface ExtensionTab {
	id: string;
	label: string;
	/** Optional document type IDs; omitted means all open notes. */
	documentTypes?: readonly string[];
	component: Component<{ document: DocumentContext }>;
}
export interface HarnessAdapter {
	/** Matches an explicitly configured provider ID, never silently reroutes defaults. */
	id: string;
	complete: LoopOptions['complete'];
	/** Adapter owns authentication; provider.local still controls data privacy. */
	ownsAuthentication?: boolean;
	/** Optional full orchestrator. Must obey abort, events and in-place history contract. */
	run?(options: LoopOptions): Promise<'done' | 'max-steps'>;
}
/** Mounts an extension UI into a host element and returns a cleanup function. */
export type MountFn = (el: HTMLElement) => () => void;
/** Draws a tool's saved view data into the chat transcript. */
export type ChatViewMount = (el: HTMLElement, data: unknown) => () => void;
/** A Settings section, listed after the built-in ones (selected as `ext:<id>`). */
export interface ExtensionSettingsSection {
	id: string;
	label: string;
	icon: IconName;
	/** One line under the label where sections are listed. */
	desc: string;
	/** The page it's on (`SETTINGS_PAGES`); left out, "extensions". */
	page?: SettingsPage | OldSettingsPage;
	/** A row on its page that opens it alone, for a long one. On "extensions" it always is one. */
	row?: boolean;
	/** The built-in section it comes after; left out, it comes first on its page. */
	after?: SettingsSection;
	/** The built-in section it stands in for now, which then isn't shown. Read reactively. */
	instead?: SettingsSection;
	component?: Component;
	mount?: MountFn;
}
/** A primary view: a full-screen area beside the notes UI (e.g. an Agent screen). */
export interface ExtensionView {
	id: string;
	label: string;
	icon: IconName;
	/** A small count on the view's button; read reactively; 0 or undefined shows nothing. */
	badge?: number;
	/** Optional companion side panel id when this view can also dock on the side. */
	sidePanelId?: string;
	component?: Component;
	mount?: MountFn;
}
/** A dockable side-tab panel that opens beside Notes / Chat / any screen. */
export interface ExtensionSidePanel {
	id: string;
	label: string;
	icon: IconName;
	/** Preferred width in pixels (clamped by host). */
	width?: number;
	/** Optional count badge shown on the side tab; read reactively. */
	badge?: number;
	/** Optional primary view id to expand into full-screen mode. */
	viewId?: string;
	component?: Component;
	mount?: MountFn;
}
/** What a shell's navigation gets. */
export interface ShellNavProps {
	/** `side`: the whole sidebar; `rail`: its narrow form, icons only; `bottom`: a phone's bar. */
	placement: 'side' | 'rail' | 'bottom';
	/**
	 * Only for `sidebar` shells, in `side`: what belongs to the screen in front (the notes'
	 * folders and tags, the settings' sections). Undefined when the screen has none.
	 */
	panel?: Snippet;
}
/** How the app shell starts. At most one extension may provide it. */
export interface ExtensionShell {
	/** False: the notes UI (Labs) isn't mounted; only views show. Read reactively. */
	labs(): boolean;
	/** View to open at start ('notes' = the normal app). */
	startView(): string;
	/** The view "Open fr5a on: Chat" means. Without it, the app's own AI pane. */
	chatView?: string;
	/**
	 * Replaces the title bar's view switcher. Read reactively; undefined = the switcher.
	 */
	nav?: Component<ShellNavProps>;
	/**
	 * `nav` is the app's only sidebar: the notes' folders and the settings' sections show in
	 * it (as `panel`) instead of in a sidebar of their own, and the sidebar button folds it
	 * into the rail.
	 */
	sidebar?: boolean;
}
/** Compact agent guide contributed by an extension for AI prompt injection. */
export interface ExtensionAgentDoc {
	id: string;
	name: string;
	folders: readonly string[];
	marker?: string;
	doc: string;
}

/** Per-run privacy and approval bridge passed by the harness to extension tools. */
export interface ExtensionToolRuntime {
	forTool(toolName: string): ExtRunContext;
}

export interface AppExtension {
	id: string;
	documentTypes?: readonly DocumentType[];
	tabs?: readonly ExtensionTab[];
	/** Slash-command modes/tasks reuse the existing skill picker and permissions. */
	modes?: readonly Skill[];
	harnesses?: readonly HarnessAdapter[];
	settings?: readonly ExtensionSettingsSection[];
	/** Primary views, listed in the title bar's switcher. Ids may not be `notes`. */
	views?: readonly ExtensionView[];
	/** Right-side dockable tab panels that stay open alongside Notes / Chat. */
	sidePanels?: readonly ExtensionSidePanel[];
	/** Labs switch + start view; only one extension may provide it. */
	shell?: ExtensionShell;
	/**
	 * Replaces the AI pane beside the notes, and turns its buttons on whatever Settings → Chat & AI
	 * says. Read reactively; undefined = the app's own pane. The first extension's wins.
	 */
	assistant?(): Component | undefined;
	/**
	 * Sends a message to this extension's own assistant and shows its chat; resolves to false when
	 * it couldn't. Undefined (also as an answer) = not now, the app's own AI pane takes it.
	 */
	ask?(text: string, agentId?: string): Promise<boolean> | undefined;
	/** Workspace folder paths (no leading/trailing `/`) owned by this extension; read reactively. */
	ownedFolders?(): readonly string[];
	/** Optional AI agent guide describing this extension's files and safe rules. */
	agentDoc?(): ExtensionAgentDoc | null;
	/** Only guarded host tools are supplied. Names must not shadow built-ins. */
	tools?(hostTools: readonly Tool[], runtime?: ExtensionToolRuntime): readonly Tool[];
	/** Workspace folders no AI chat may see (any provider); read reactively. */
	aiBlockedFolders?(): readonly string[];
	/** Like `aiBlockedFolders`, for one path (note, folder or map): no AI chat may see it. Reactive. */
	aiBlocksPath?(path: string): boolean;
	/**
	 * Runs in every sync once edits are on disk, before git does. A rejection stops the sync and
	 * shows its message. `quiet`: in the background, so it may ask nothing.
	 */
	beforeSync?(quiet: boolean): Promise<void>;
	/** More entries for a folder's menu; read reactively. */
	folderMenu?(path: string): readonly MenuItem[];
	/** A mark on a folder of the sidebar; read reactively. */
	folderBadge?(path: string): { icon: IconName; label: string } | undefined;
	/** Where a new image of a note in `noteDir` goes (below `.fr5a/assets`); undefined = there. */
	imageFolder?(noteDir: string): string | undefined;
	/** Text an AI chat read from this note makes the chat one that isn't saved in a synced note unasked. */
	aiKeepsOnDevice?(path: string): boolean;
	/** A note is about to move; false = the user said no. */
	noteMoving?(from: string, to: string): Promise<boolean>;
	/** A folder is about to move: a rejection stops it and shows its message. */
	folderMoving?(from: string, to: string): Promise<void>;
	/** The folder moved. */
	folderMoved?(from: string, to: string): Promise<void>;
	/** Views its tools draw in the chat, by name; a `ToolView.kind` is `<extension id>.<name>`. */
	chatViews?: Readonly<Record<string, ChatViewMount>>;
	/** Register resources here and release them when unregistered. */
	activate?(): void | (() => void);
}

/** Trusted, bundled code only. Workspace notes never execute extension code. */
export class ExtensionRegistry {
	private entries = new Map<string, { extension: AppExtension; dispose?: () => void }>();
	private listeners = new Set<() => void>();
	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}
	private changed(): void {
		for (const listener of this.listeners) listener();
	}
	all(): readonly AppExtension[] {
		return [...this.entries.values()].map((x) => x.extension);
	}
	register(extension: AppExtension): () => void {
		if (!/^[a-z][a-z0-9.-]*$/.test(extension.id) || this.entries.has(extension.id))
			throw new Error(`Invalid or duplicate extension ID: ${extension.id}`);
		for (const section of extension.settings ?? []) {
			if (Boolean(section.component) === Boolean(section.mount))
				throw new Error(`Settings section must provide component or mount: ${section.id}`);
		}
		for (const view of extension.views ?? []) {
			if (view.id === 'notes') throw new Error('A view may not use the id "notes"');
			if (Boolean(view.component) === Boolean(view.mount))
				throw new Error(`View must provide component or mount: ${view.id}`);
		}
		for (const panel of extension.sidePanels ?? []) {
			if (Boolean(panel.component) === Boolean(panel.mount))
				throw new Error(`Side panel must provide component or mount: ${panel.id}`);
		}
		if (extension.shell && this.shell())
			throw new Error(`A second extension provides the shell: ${extension.id}`);
		for (const key of [
			'documentTypes',
			'tabs',
			'modes',
			'harnesses',
			'settings',
			'views',
			'sidePanels'
		] as const) {
			const ids = new Set(
				this.all().flatMap((x) =>
					(x[key] ?? []).map((item) => ('id' in item ? item.id : item.name))
				)
			);
			for (const item of extension[key] ?? []) {
				const id = 'id' in item ? item.id : item.name;
				if (!id.trim() || ids.has(id)) throw new Error(`Duplicate ${key} contribution: ${id}`);
				ids.add(id);
			}
		}
		const dispose = extension.activate?.() || undefined;
		this.entries.set(extension.id, { extension, dispose });
		this.changed();
		let active = true;
		return () => {
			if (!active) return;
			active = false;
			this.entries.delete(extension.id);
			try {
				dispose?.();
			} finally {
				this.changed();
			}
		};
	}
	document(id: string, content: string): DocumentContext {
		return { id, content, frontmatter: parseFrontmatter(content).data };
	}
	tabs(document: DocumentContext): ExtensionTab[] {
		const types = new Set(
			this.all()
				.flatMap((e) => e.documentTypes ?? [])
				.filter((t) => t.matches(document))
				.map((t) => t.id)
		);
		return this.all()
			.flatMap((e) => e.tabs ?? [])
			.filter((t) => !t.documentTypes || t.documentTypes.some((id) => types.has(id)));
	}
	settingsSections(): ExtensionSettingsSection[] {
		return this.all().flatMap((e) => e.settings ?? []);
	}
	views(): ExtensionView[] {
		return this.all().flatMap((e) => e.views ?? []);
	}
	sidePanels(): ExtensionSidePanel[] {
		return this.all().flatMap((e) => e.sidePanels ?? []);
	}
	shell(): ExtensionShell | undefined {
		return this.all().find((e) => e.shell)?.shell;
	}
	assistant(): Component | undefined {
		for (const e of this.all()) {
			const pane = e.assistant?.();
			if (pane) return pane;
		}
		return undefined;
	}
	ask(text: string, agentId?: string): Promise<boolean> | undefined {
		for (const e of this.all()) {
			const sent = e.ask?.(text, agentId);
			if (sent) return sent;
		}
		return undefined;
	}
	ownedFolders(): string[] {
		return this.all()
			.flatMap((e) => e.ownedFolders?.() ?? [])
			.map((f) => f.replace(/^\/+|\/+$/g, ''))
			.filter(Boolean);
	}
	aiBlockedFolders(): string[] {
		return this.all()
			.flatMap((e) => e.aiBlockedFolders?.() ?? [])
			.map((f) => f.replace(/^\/+|\/+$/g, ''))
			.filter(Boolean);
	}
	aiBlocksPath(path: string): boolean {
		return this.all().some((e) => e.aiBlocksPath?.(path));
	}
	async beforeSync(quiet: boolean): Promise<void> {
		for (const e of this.all()) await e.beforeSync?.(quiet);
	}
	folderMenu(path: string): MenuItem[] {
		return this.all().flatMap((e) => e.folderMenu?.(path) ?? []);
	}
	folderBadge(path: string): { icon: IconName; label: string } | undefined {
		for (const e of this.all()) {
			const badge = e.folderBadge?.(path);
			if (badge) return badge;
		}
		return undefined;
	}
	/** Only the app's image folder and those below it count. */
	imageFolder(noteDir: string): string | undefined {
		return this.all()
			.map((e) => e.imageFolder?.(noteDir))
			.find((dir) => dir && (dir === ASSETS_DIR || dir.startsWith(`${ASSETS_DIR}/`)));
	}
	async noteMoving(from: string, to: string): Promise<boolean> {
		for (const e of this.all()) if (!((await e.noteMoving?.(from, to)) ?? true)) return false;
		return true;
	}
	async folderMoving(from: string, to: string): Promise<void> {
		for (const e of this.all()) await e.folderMoving?.(from, to);
	}
	async folderMoved(from: string, to: string): Promise<void> {
		for (const e of this.all()) await e.folderMoved?.(from, to);
	}
	aiKeepsOnDevice(path: string): boolean {
		return this.all().some((e) => e.aiKeepsOnDevice?.(path));
	}
	/** The chat view a `ToolView.kind` names, if its extension is loaded. */
	chatView(kind: string): ChatViewMount | undefined {
		for (const e of this.all()) {
			if (!kind.startsWith(`${e.id}.`)) continue;
			const name = kind.slice(e.id.length + 1);
			if (e.chatViews && Object.prototype.hasOwnProperty.call(e.chatViews, name))
				return e.chatViews[name];
		}
		return undefined;
	}
	modes(): Skill[] {
		return this.all().flatMap((e) => e.modes ?? []);
	}
	agentDocs(): ExtensionAgentDoc[] {
		const docs: ExtensionAgentDoc[] = [];
		for (const extension of this.all()) {
			const doc = extension.agentDoc?.();
			if (doc && doc.doc.trim()) docs.push(doc);
		}
		return docs;
	}
	adapter(providerId: string): HarnessAdapter | undefined {
		return this.all()
			.flatMap((e) => e.harnesses ?? [])
			.find((h) => h.id === providerId);
	}
	tools(hostTools: Tool[], runtime?: ExtensionToolRuntime): Tool[] {
		const result = [...hostTools];
		const names = new Set(result.map((t) => t.def.name));
		for (const extension of this.all()) {
			for (const tool of extension.tools?.(Object.freeze([...hostTools]), runtime) ?? []) {
				if (!tool.def.name.trim() || names.has(tool.def.name))
					throw new Error(`Duplicate tool: ${tool.def.name}`);
				names.add(tool.def.name);
				result.push(tool);
			}
		}
		return result;
	}
}

export const extensions = new ExtensionRegistry();

/** Where extension state lives: the host's `getState` / `setState` (state key `ext`). */
export type ExtStateStore = Pick<PlatformApi, 'getState' | 'setState'>;
async function hostStore(): Promise<ExtStateStore> {
	return (await import('../platform')).platform;
}
// Saves run one at a time, so two extensions saving at once never drop each other's entry.
let extQueue: Promise<unknown> = Promise.resolve();

/** An extension's saved state (one entry per extension id under the `ext` key), or null. */
export async function loadExtState<T>(id: string, store?: ExtStateStore): Promise<T | null> {
	await extQueue;
	const all = await (store ?? (await hostStore())).getState<Record<string, unknown>>('ext');
	return (all?.[id] as T | undefined) ?? null;
}

/** Save an extension's state, keeping the other extensions' entries. */
export function saveExtState(id: string, value: unknown, store?: ExtStateStore): Promise<void> {
	const run = extQueue.then(async () => {
		const s = store ?? (await hostStore());
		const all = { ...((await s.getState<Record<string, unknown>>('ext')) ?? {}) };
		if (value === undefined || value === null) delete all[id];
		else all[id] = value;
		await s.setState('ext', all);
	});
	extQueue = run.catch(() => {});
	return run;
}

/** A full server harness can replace orchestration using the same UI event contract. */
export async function runExtensionHarness(options: LoopOptions): Promise<'done' | 'max-steps'> {
	const adapter = extensions.adapter(options.profile.id);
	if (adapter?.run) return adapter.run(options);
	const { runLoop } = await import('../harness/loop');
	return runLoop(options);
}
