import { diffLines } from '../harness/diff';

/** Lines `from` up to `to` of the old text, replaced by `lines` (`from === to`: inserted there). */
export interface Hunk {
	from: number;
	to: number;
	lines: string[];
}

/** The changes that turn `before` into `after`, top to bottom. */
export function hunks(before: string, after: string): Hunk[] {
	const out: Hunk[] = [];
	let open: Hunk | null = null;
	let at = 0;
	for (const { op, text } of diffLines(before, after)) {
		if (op === 'same') {
			open = null;
			at++;
			continue;
		}
		if (!open) out.push((open = { from: at, to: at, lines: [] }));
		if (op === 'add') open.lines.push(text);
		else open.to = ++at;
	}
	return out;
}

/** Both versions of the same lines, theirs first; how they start and end alike shows once. */
function both(mine: string[], theirs: string[]): string[] {
	const short = Math.min(mine.length, theirs.length);
	let head = 0;
	while (head < short && mine[head] === theirs[head]) head++;
	let tail = 0;
	while (tail < short - head && mine.at(-1 - tail) === theirs.at(-1 - tail)) tail++;
	return [...theirs.slice(0, theirs.length - tail), ...mine.slice(head)];
}

/**
 * Merge two edits of `base`, line by line. Where both changed the same lines, both versions
 * stay: text that shows twice is easy to fix, lost text isn't.
 */
export function mergeText(base: string, mine: string, theirs: string): string {
	const [b, m, t] = [base, mine, theirs].map((s) => s.replace(/\r\n?/g, '\n'));
	if (t === b || t === m) return m;
	if (m === b) return t;
	const lines = b.split('\n');
	const all = [
		...hunks(b, m).map((h) => ({ ...h, mine: true })),
		...hunks(b, t).map((h) => ({ ...h, mine: false }))
	].sort((x, y) => x.from - y.from || x.to - y.to);
	const out: string[] = [];
	let at = 0;
	for (let i = 0; i < all.length;) {
		// A change, plus the ones after it on the same lines (or inserted at the same spot).
		const from = all[i].from;
		let to = all[i].to;
		const group = [all[i++]];
		while (i < all.length && (all[i].from < to || (from === to && all[i].to === to))) {
			to = Math.max(to, all[i].to);
			group.push(all[i++]);
		}
		/** One side's version of lines `from` up to `to`; null when it didn't touch them. */
		const side = (isMine: boolean): string[] | null => {
			const list = group.filter((h) => h.mine === isMine);
			if (!list.length) return null;
			let done = from;
			const text: string[] = [];
			for (const h of list) {
				text.push(...lines.slice(done, h.from), ...h.lines);
				done = h.to;
			}
			return [...text, ...lines.slice(done, to)];
		};
		const [ours, others] = [side(true), side(false)];
		out.push(...lines.slice(at, from));
		out.push(...(ours && others ? both(ours, others) : (ours ?? others)!));
		at = to;
	}
	return [...out, ...lines.slice(at)].join('\n');
}
