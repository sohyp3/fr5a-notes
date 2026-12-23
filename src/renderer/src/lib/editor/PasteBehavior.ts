import { Extension } from '@tiptap/core';
import { Fragment, Slice, type Schema } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { codeLines, docLines } from './blocks';
import { htmlToMarkdown } from './htmlToMarkdown';
import { findTables } from './tables';

/**
 * Pasting text: what was copied from a web page or a document keeps its
 * formatting as Markdown (`htmlToMarkdown.ts`), and plain text keeps its blank
 * lines (ProseMirror drops them). Mod+Shift+V, code blocks and tables take the
 * plain text. Pictures and spreadsheet cells are handled before this one.
 */

/** What makes a line a block: a heading, a quote, a list item. */
const PREFIX = /^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+)/;

/** Lines as an open slice: the first and the last merge with the text around the caret. */
function slice(schema: Schema, lines: string[]): Slice {
	const p = schema.nodes.paragraph;
	return new Slice(
		Fragment.from(lines.map((l) => p.create(null, l ? schema.text(l) : null))),
		1,
		1
	);
}

const linesOf = (text: string) => text.replace(/\r\n?/g, '\n').split('\n');

/** The caret's line is code or part of a table: Markdown would only get in the way. */
function takesPlain(state: EditorState): boolean {
	const { lines } = docLines(state);
	const at = state.selection.$from.index(0);
	return codeLines(lines)[at] || findTables(lines).has(at);
}

/** Put Markdown lines at the caret, so that block marks end up at a line's start. */
function insert(state: EditorState, lines: string[]): Transaction {
	const { tr, schema, selection } = state;
	const { $from } = selection;
	const before = $from.parent.textContent.slice(0, $from.parentOffset);
	const marked = PREFIX.exec(lines[0]);
	const own = PREFIX.exec(before);
	let put = lines;
	let from = selection.from;
	if (marked) {
		// A line that is only `# ` or `- ` so far becomes the pasted one.
		if (own && own[0].length === before.length) from = $from.start();
		else if (before.trim())
			// One line joins the sentence it lands in; more start below it.
			put = lines.length === 1 ? [lines[0].slice(marked[0].length)] : ['', ...lines];
	}
	return tr.replaceRange(from, selection.to, slice(schema, put));
}

export const PasteBehavior = Extension.create({
	name: 'pasteBehavior',

	addProseMirrorPlugins() {
		return [
			new Plugin({
				key: new PluginKey('pasteBehavior'),
				props: {
					clipboardTextParser: (text, _context, _plain, view) =>
						slice(view.state.schema, linesOf(text)),
					handlePaste(view, event) {
						const data = event.clipboardData;
						const html = data?.getData('text/html');
						// Copied in a note: ProseMirror knows its own lines.
						if (!data || !html || /\sdata-pm-slice=/.test(html)) return false;
						const text = data.getData('text/plain');
						const code = data.types.includes('vscode-editor-data') || takesPlain(view.state);
						const lines =
							(code && text ? null : htmlToMarkdown(html)) ?? (text ? linesOf(text) : null);
						if (!lines) return false;
						view.dispatch(
							insert(view.state, lines)
								.scrollIntoView()
								.setMeta('paste', true)
								.setMeta('uiEvent', 'paste')
						);
						return true;
					}
				}
			})
		];
	}
});
