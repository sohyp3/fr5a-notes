import { toMarkdownTable } from './tables';

/**
 * Copied web content (a clipboard's `text/html`) as Markdown lines, the only
 * formatting a note has: headings, bold / italic / strikethrough, code, links,
 * numbered / bulleted / to-do lists, quotes, tables, pictures and dividers.
 * The HTML is read from an inert document: nothing in it runs or loads.
 */

const SKIP = new Set(
	'SCRIPT STYLE NOSCRIPT TEMPLATE HEAD META LINK TITLE SVG IFRAME OBJECT BUTTON SELECT TEXTAREA'.split(
		' '
	)
);
const BLOCK = new Set(
	'ADDRESS ARTICLE ASIDE BLOCKQUOTE BODY CENTER DD DETAILS DIV DL DT FIELDSET FIGCAPTION FIGURE FOOTER FORM H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN NAV OL P PRE SECTION SUMMARY TABLE TBODY TD TFOOT TH THEAD TR UL'.split(
		' '
	)
);
const LIST = new Set(['UL', 'OL']);

interface Style {
	bold: boolean;
	italic: boolean;
	strike: boolean;
	code: boolean;
	href: string;
	/** Line breaks and spaces count (`white-space: pre`). */
	pre: boolean;
}
interface Run extends Style {
	text: string;
}
/** Lines that belong together. `loose`: a blank line sets it apart from its neighbours. */
interface Block {
	lines: string[];
	loose: boolean;
}

const PLAIN: Style = {
	bold: false,
	italic: false,
	strike: false,
	code: false,
	href: '',
	pre: false
};

const isElement = (n: Node): n is HTMLElement => n.nodeType === 1;
const hidden = (el: HTMLElement) =>
	SKIP.has(el.nodeName.toUpperCase()) || el.hidden || el.style?.display === 'none';
const isBlock = (el: HTMLElement) => BLOCK.has(el.nodeName);
const hasBlocks = (el: HTMLElement): boolean =>
	[...el.children].some(
		(c) => !hidden(c as HTMLElement) && (isBlock(c as HTMLElement) || hasBlocks(c as HTMLElement))
	);

/** `el`'s own formatting on top of what it sits in: by tag, then by inline style (Google Docs). */
function styled(el: HTMLElement, on: Style): Style {
	const next = { ...on };
	const tag = el.nodeName;
	if (tag === 'B' || tag === 'STRONG') next.bold = true;
	else if (tag === 'I' || tag === 'EM' || tag === 'CITE') next.italic = true;
	else if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE') next.strike = true;
	else if (tag === 'CODE' || tag === 'KBD' || tag === 'SAMP' || tag === 'TT') next.code = true;
	else if (tag === 'A') {
		const href = el.getAttribute('href')?.trim() ?? '';
		if (/^(https?:|mailto:)/i.test(href))
			next.href = href.replace(/[\s()<>]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
	}
	const css = el.style;
	if (!css) return next;
	const weight = css.fontWeight;
	if (weight) next.bold = weight === 'bold' || weight === 'bolder' || Number(weight) >= 600;
	if (css.fontStyle) next.italic = /italic|oblique/.test(css.fontStyle);
	if (/line-through/.test(`${css.textDecoration} ${css.textDecorationLine}`)) next.strike = true;
	if (css.whiteSpace) next.pre = css.whiteSpace.startsWith('pre');
	return next;
}

function runsOf(node: Node, on: Style, out: Run[]): void {
	if (node.nodeType === 3) {
		const raw = (node.nodeValue ?? '').replace(/\u00a0/g, ' ').replace(/\u200b/g, '');
		out.push({ ...on, text: on.pre ? raw.replace(/\r\n?/g, '\n') : raw.replace(/\s+/g, ' ') });
		return;
	}
	if (!isElement(node) || hidden(node)) return;
	if (node.nodeName === 'BR') out.push({ ...PLAIN, text: '\n' });
	else if (node.nodeName === 'IMG') {
		const src = node.getAttribute('src') ?? '';
		if (/^https:\/\/[^\s()]+$/i.test(src)) {
			const alt = (node.getAttribute('alt') ?? '').replace(/[[\]\s]+/g, ' ').trim();
			out.push({ ...PLAIN, text: `![${alt}](${src})` });
		}
	} else for (const child of node.childNodes) runsOf(child, styled(node, on), out);
}

const sameStyle = (a: Run, b: Run) =>
	a.bold === b.bold &&
	a.italic === b.italic &&
	a.strike === b.strike &&
	a.code === b.code &&
	a.href === b.href;

function wrap(run: Run, plainBold: boolean): string {
	const [, before, text, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(run.text)!;
	if (!text) return run.text;
	let out = run.code && !text.includes('`') ? `\`${text}\`` : text;
	if (run.href && text !== run.href && !/^!\[/.test(text))
		out = `[${out.replace(/[[\]]/g, '')}](${run.href})`;
	if (run.strike) out = `~~${out}~~`;
	if (run.italic) out = `*${out}*`;
	if (run.bold && !plainBold) out = `**${out}**`;
	return before + out + after;
}

/** Inline content as lines (a `<br>` starts another). `plainBold`: a heading is bold already. */
function inline(nodes: Node[], on: Style = PLAIN, plainBold = false): string[] {
	const runs: Run[] = [];
	for (const n of nodes) runsOf(n, on, runs);
	// One run per line and style, so markers never span lines or double up.
	const merged: Run[] = [];
	for (const run of runs)
		for (const part of run.text.split(/(\n)/)) {
			if (!part) continue;
			const last = merged[merged.length - 1];
			if (part === '\n') merged.push({ ...PLAIN, text: '\n' });
			else if (last && last.text !== '\n' && sameStyle(last, run)) last.text += part;
			// Space between two runs carries no formatting.
			else merged.push({ ...run, text: part });
		}
	return merged
		.map((r) => (r.text === '\n' ? '\n' : wrap(r, plainBold)))
		.join('')
		.split('\n')
		.map((l) => (on.pre ? l.trimEnd() : l.replace(/ {2,}/g, ' ').trim()));
}

const oneLine = (nodes: Node[], plainBold = false) =>
	inline(nodes, PLAIN, plainBold).filter(Boolean).join(' ');

/** Blocks → lines: a blank line around the loose ones, never two. */
function join(blocks: Block[]): string[] {
	const out: string[] = [];
	let loose = false;
	for (const b of blocks) {
		if (out.length && (loose || b.loose) && out[out.length - 1] !== '' && b.lines[0] !== '')
			out.push('');
		for (const line of b.lines) if (line || out[out.length - 1] !== '') out.push(line);
		loose = b.loose;
	}
	while (out[0] === '') out.shift();
	while (out[out.length - 1] === '') out.pop();
	return out;
}

/** A to-do's box at the start of a list item: checked or not, or null when there is none. */
function checkbox(li: HTMLElement): boolean | null {
	const role = li.getAttribute('role') === 'checkbox' ? li : null;
	const box = role ?? li.querySelector('input[type="checkbox"], [role="checkbox"]');
	if (!box || (box !== li && box.closest('li') !== li)) return null;
	return box.hasAttribute('checked') || box.getAttribute('aria-checked') === 'true';
}

function list(el: HTMLElement, depth = 0): string[] {
	const out: string[] = [];
	const pad = '  '.repeat(depth);
	let n = Number(el.getAttribute('start') ?? 1) || 1;
	for (const child of el.children as Iterable<HTMLElement>) {
		if (hidden(child)) continue;
		// Google Docs puts a nested list beside its item, not in it.
		if (LIST.has(child.nodeName)) {
			out.push(...list(child, depth + 1));
			continue;
		}
		const own: Node[] = [];
		const nested: HTMLElement[] = [];
		for (const c of child.childNodes)
			if (isElement(c) && LIST.has(c.nodeName)) nested.push(c);
			else own.push(c);
		const [first = '', ...rest] = join(blocks(own)).filter(Boolean);
		const done = checkbox(child);
		if (first || done !== null || !nested.length) {
			const mark = el.nodeName === 'OL' ? `${n++}.` : '-';
			out.push(`${pad}${mark} ${done === null ? '' : done ? '[x] ' : '[ ] '}${first}`.trimEnd());
			out.push(...rest.map((l) => `${pad}  ${l}`));
		}
		for (const inner of nested) out.push(...list(inner, depth + 1));
	}
	return out;
}

/** A data table's Markdown, or null for one that only lays the page out. */
function table(el: HTMLTableElement): string[] | null {
	const rows = [...el.rows].filter((r) => r.cells.length);
	const layout =
		rows.length < 2 ||
		Math.max(...rows.map((r) => r.cells.length)) < 2 ||
		el.querySelector('table, ul, ol, pre, h1, h2, h3');
	if (layout) return null;
	return toMarkdownTable(
		rows.map((r) =>
			[...r.cells].flatMap((c) => [
				oneLine([...c.childNodes], c.nodeName === 'TH'),
				...new Array<string>(Math.min(Math.max(c.colSpan, 1), 50) - 1).fill('')
			])
		)
	);
}

function code(el: HTMLElement): string[] {
	const copy = el.cloneNode(true) as HTMLElement;
	for (const br of copy.querySelectorAll('br')) br.replaceWith('\n');
	const text = (copy.textContent ?? '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
	const named = [el, el.parentElement, el.querySelector('code')];
	const lang = named.map((e) => /\blang(?:uage)?-([\w+#-]+)/.exec(e?.className ?? '')?.[1]);
	const longest = Math.max(2, ...[...text.matchAll(/`{3,}/g)].map((m) => m[0].length));
	const fence = '`'.repeat(longest + 1);
	return [fence + (lang.find(Boolean) ?? ''), ...text.split('\n'), fence];
}

function blocks(nodes: Iterable<Node>, on: Style = PLAIN): Block[] {
	const out: Block[] = [];
	let run: Node[] = [];
	const flush = () => {
		const lines = inline(run, on);
		// White space between two blocks is no line; a lone <br> is an empty one.
		if (lines.some(Boolean) || run.some((n) => n.nodeName === 'BR'))
			out.push({ lines, loose: false });
		run = [];
	};
	for (const node of nodes) {
		if (!isElement(node) || (!isBlock(node) && !hasBlocks(node))) {
			run.push(node);
			continue;
		}
		if (hidden(node)) continue;
		flush();
		const tag = node.nodeName;
		const add = (lines: string[]) => {
			if (lines.length) out.push({ lines, loose: true });
		};
		if (/^H[1-6]$/.test(tag)) {
			const text = oneLine([...node.childNodes], true);
			if (text) add([`${'#'.repeat(Number(tag[1]))} ${text}`]);
		} else if (tag === 'HR') add(['---']);
		else if (tag === 'PRE') add(code(node));
		else if (LIST.has(tag)) add(list(node));
		else if (tag === 'BLOCKQUOTE')
			add(join(blocks(node.childNodes)).map((l) => (l ? `> ${l}` : '>')));
		else {
			const lines = tag === 'TABLE' ? table(node as HTMLTableElement) : null;
			if (lines) add(lines);
			else {
				const inner = blocks(node.childNodes, styled(node, on));
				if (tag === 'P') add(join(inner));
				else out.push(...inner);
			}
		}
	}
	flush();
	return out;
}

/** Null: nothing in it, or it is code (an editor's copy, a raw file), where the plain text is right. */
export function htmlToMarkdown(html: string): string[] | null {
	const { body } = new DOMParser().parseFromString(html, 'text/html');
	const top = [...body.childNodes].filter((n) => isElement(n) || n.nodeValue?.trim());
	if (top.length === 1 && top[0].nodeName === 'PRE') return null;
	const lines = join(blocks(body.childNodes));
	return lines.length ? lines : null;
}
