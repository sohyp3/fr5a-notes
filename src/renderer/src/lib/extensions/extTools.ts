/**
 * AI tools of installed extensions: validated when a package loads, and bridged into the
 * registry's `tools` socket per run over the host's guarded `list_notes` / `read_note`.
 */
import type { ExtAiContext, ExtToolDef } from '../../../../shared/extApi';
import type { Tool } from '../harness/tools';

/** The name prefix an extension's tools must carry: `money` → `money_`, `my-ext` → `my_ext_`. */
export function toolPrefix(extId: string): string {
	return `${extId.replace(/-/g, '_')}_`;
}

const NAME_RE = /^[a-z][a-z0-9_]{1,63}$/;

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
export function aiContext(hostTools: readonly Tool[]): ExtAiContext {
	const list = hostTools.find((t) => t.def.name === 'list_notes');
	const read = hostTools.find((t) => t.def.name === 'read_note');
	const clean = (folder: string) => folder.replace(/^\/+|\/+$/g, '');
	const readable = async (folder: string): Promise<string[]> =>
		list ? parseNoteList(await list.run({ folder: clean(folder) }), clean(folder)) : [];
	return {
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

/** Host `Tool`s for an extension's tool definitions; errors come back to the model as text. */
export function bridgeExtTools(defs: readonly ExtToolDef[], hostTools: readonly Tool[]): Tool[] {
	if (!defs.length) return [];
	const ai = aiContext(hostTools);
	return defs.map((t) => ({
		def: { name: t.name, description: t.description, parameters: t.parameters },
		async run(args) {
			try {
				return await t.run(args, ai);
			} catch (err) {
				return `${t.name} failed: ${err instanceof Error ? err.message : String(err)}`;
			}
		}
	}));
}
