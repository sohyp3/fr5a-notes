/**
 * AI tools of installed extensions: validated when a package loads, and bridged into the
 * registry's `tools` socket per run over the host's guarded `list_notes` / `read_note`.
 */
import type {
	ExtAiAccess,
	ExtAiContext,
	ExtDefinition,
	ExtensionHost,
	ExtToolDef,
	ExtToolResult
} from '../../../../shared/extApi';
import type { Tool, ToolView } from '../harness/tools';
import type { ExtensionToolRuntime } from './registry';

/** The name prefix an extension's tools must carry: `money` → `money_`, `my-ext` → `my_ext_`. */
export function toolPrefix(extId: string): string {
	return `${extId.replace(/-/g, '_')}_`;
}

const NAME_RE = /^[a-z][a-z0-9_-]{1,63}$/;

/** Throws when `raw` isn't a list of well-formed tools named under the extension's prefix. */
export function validateExtTools(raw: unknown, extId: string): ExtToolDef[] {
	if (!Array.isArray(raw)) throw new Error('Extension tools must be an array.');
	const prefix = toolPrefix(extId);
	const seen = new Set<string>();
	for (const t of raw) {
		const tool = t as Partial<ExtToolDef> | null;
		if (
			typeof tool !== 'object' ||
			tool === null ||
			typeof tool.name !== 'string' ||
			typeof tool.description !== 'string' ||
			!tool.description.trim() ||
			typeof tool.parameters !== 'object' ||
			tool.parameters === null ||
			typeof tool.run !== 'function'
		)
			throw new Error('Invalid extension tool definition.');
		if (!NAME_RE.test(tool.name) || !tool.name.startsWith(prefix) || tool.name === prefix)
			throw new Error(`Extension tool "${tool.name}" must be named ${prefix}<name>.`);
		if (tool.name === `${prefix}docs`)
			throw new Error(`"${tool.name}" is the host's docs tool: define docs() instead.`);
		if (tool.access !== undefined && tool.access !== 'read' && tool.access !== 'write')
			throw new Error(
				`Extension tool "${tool.name}" has an unknown access "${String(tool.access)}".`
			);
		if (seen.has(tool.name)) throw new Error(`Duplicate extension tool: ${tool.name}`);
		seen.add(tool.name);
	}
	return raw as ExtToolDef[];
}

/** `- <id> — <title>` rows of `list_notes` → ids (an id may itself hold " — "; titles may too). */
export function parseNoteList(text: string, folder: string): string[] {
	const prefix = folder ? `${folder}/` : '';
	const ids: string[] = [];
	for (const line of text.split('\n')) {
		if (!line.startsWith('- ')) continue;
		const rest = line.slice(2);
		// Ids end in a note extension: take the shortest prefix that does, before " — ".
		const m = /^(.*?\.(?:md|markdown|mdown|txt|csv)) — /i.exec(rest);
		const id = m ? m[1] : rest.split(' — ')[0];
		if (id.startsWith(prefix)) ids.push(id);
	}
	return ids;
}

/** The read-side context one run's extension tools share, over that run's host tools. */
export function aiContext(hostTools: readonly Tool[], access: ExtAiAccess = 'all'): ExtAiContext {
	const list = hostTools.find((t) => t.def.name === 'list_notes');
	const read = hostTools.find((t) => t.def.name === 'read_note');
	const clean = (folder: string) => folder.replace(/^\/+|\/+$/g, '');
	const readable = async (folder: string): Promise<string[]> =>
		list ? parseNoteList(await list.run({ folder: clean(folder) }), clean(folder)) : [];
	return {
		access,
		readable,
		async read(id) {
			if (!read) return null;
			const slash = id.lastIndexOf('/');
			const ids = await readable(slash < 0 ? '' : id.slice(0, slash));
			if (!ids.includes(id)) return null;
			return read.run({ id });
		}
	};
}

const MAX_VIEW_JSON = 64 * 1024;

/** A tool's result as text plus a namespaced view, or a reason the view was dropped. */
function normalize(
	out: string | ExtToolResult,
	viewPrefix: string,
	views: ExtDefinition['chatViews']
): { text: string; view?: ToolView } {
	if (typeof out === 'string') return { text: out };
	const text = typeof out?.text === 'string' ? out.text : String(out?.text ?? '');
	const v = out?.view;
	if (!v || typeof v.kind !== 'string' || !views?.[v.kind]) return { text };
	try {
		const json = JSON.stringify(v.data ?? null);
		if (json.length > MAX_VIEW_JSON) return { text };
		return { text, view: { kind: `${viewPrefix}.${v.kind}`, data: JSON.parse(json) } };
	} catch {
		return { text };
	}
}

export interface BridgeOptions {
	/** Handed to each tool call. */
	host: ExtensionHost;
	/** The run's privacy checks and approval card; without it the tools refuse to run. */
	runtime?: ExtensionToolRuntime;
	/** The user's AI access setting for this extension. */
	access?: ExtAiAccess;
	/** The extension's `docs()`, offered as `<prefix>docs`. */
	docs?: ExtDefinition['docs'];
	/** The extension's chat views; a result's view is kept only when it names one. */
	views?: ExtDefinition['chatViews'];
	/** The registry id (`ext.<id>`), the prefix of view kinds. */
	viewPrefix?: string;
	/** The tool name prefix (`toolPrefix(id)`), for the docs tool. */
	prefix?: string;
	/** A display name for the docs tool's description. */
	label?: string;
}

/** Host `Tool`s for an extension's tools and docs; errors come back to the model as text. */
export function bridgeExtTools(
	defs: readonly ExtToolDef[],
	hostTools: readonly Tool[],
	opts: BridgeOptions
): Tool[] {
	const access = opts.access ?? 'all';
	if (access === 'none') return [];
	const offered = defs.filter((t) => access === 'all' || t.access === 'read');
	const docs = opts.docs;
	if (!offered.length && !docs) return [];
	const ai = aiContext(hostTools, access);
	const fail = (name: string, err: unknown) =>
		`${name} failed: ${err instanceof Error ? err.message : String(err)}`;
	const tools: Tool[] = offered.map((t) => {
		const runWithView = async (args: Record<string, unknown>) => {
			if (!opts.runtime) return { text: 'Extension tool runtime is unavailable.' };
			try {
				const ctx = { ...opts.runtime.forTool(t.name), ...ai };
				return normalize(await t.run(args, ctx, opts.host), opts.viewPrefix ?? '', opts.views);
			} catch (err) {
				return { text: fail(t.name, err) };
			}
		};
		return {
			def: { name: t.name, description: t.description, parameters: t.parameters },
			runWithView,
			run: async (args) => (await runWithView(args)).text
		};
	});
	if (docs && opts.prefix) {
		const name = `${opts.prefix}docs`;
		const run = async () => {
			try {
				const text = await docs(ai);
				const note =
					access === 'read'
						? "\n\nThe user set this extension's AI access to read only: its tools that change data are not offered in this chat."
						: '';
				return `${text}${note}`;
			} catch (err) {
				return fail(name, err);
			}
		};
		tools.unshift({
			def: {
				name,
				description: `How ${opts.label ?? 'this extension'} stores its data, what it means and what the AI may and may not do with it. Read it before using its other tools or reading its notes.`,
				parameters: { type: 'object', properties: {} }
			},
			run
		});
	}
	return tools;
}
