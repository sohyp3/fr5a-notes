/** How a change reads: field names, values and line-by-line text. No UI, no Svelte. */

export interface FieldChange {
	field: string;
	before: unknown;
	after: unknown;
}
export interface Change {
	id: number;
	entity: string;
	record_id: string;
	name: string;
	action: 'created' | 'updated' | 'deleted';
	by: string;
	at: string;
	fields: FieldChange[];
}

const LABELS: Record<string, string> = {
	datetime: 'When',
	time_needed: 'Minutes',
	calendar_id: 'Calendar',
	goal_id: 'Goal',
	category_id: 'Category',
	parent_id: 'Part of',
	remind_me: 'Reminder',
	weekly_target: 'Weekly target',
	title: 'Title',
	content: 'Text'
};
const KINDS: Record<string, string> = {
	todos: 'Task',
	notes: 'Note',
	goals: 'Goal',
	calendars: 'Calendar',
	goal_categories: 'Goal category'
};
const VALUES: Record<string, string> = { in_progress: 'in progress' };
const REFS = ['calendar_id', 'goal_id', 'category_id', 'parent_id'];

export const kindOf = (entity: string): string => KINDS[entity] ?? entity;

export const fieldLabel = (field: string): string =>
	LABELS[field] ?? field.charAt(0).toUpperCase() + field.slice(1).replace(/_/g, ' ');

/** `names` maps the ids of goals and calendars to what they're called. */
export function valueText(field: string, value: unknown, names: Map<string, string>): string {
	if (value === null || value === undefined || value === '') return 'none';
	if (field === 'remind_me' || field === 'pinned') return Number(value) ? 'on' : 'off';
	if (field === 'datetime')
		return new Date(String(value)).toLocaleString(undefined, {
			dateStyle: 'medium',
			timeStyle: 'short'
		});
	if (REFS.includes(field)) return names.get(String(value)) ?? 'another one';
	return VALUES[String(value)] ?? String(value);
}

/** The fields worth showing: a new or deleted record lists only those that hold something. */
export function shownFields(change: Change): FieldChange[] {
	if (change.action === 'updated') return change.fields;
	const hide = ['name', 'title', 'status', 'calendar_id', 'remind_me', 'pinned', 'color'];
	return change.fields.filter((f) => {
		const v = change.action === 'created' ? f.after : f.before;
		return !hide.includes(f.field) && v !== null && v !== '';
	});
}

export const isLong = (f: FieldChange): boolean =>
	[f.before, f.after].some((v) => typeof v === 'string' && (v.length > 60 || v.includes('\n')));

export interface Line {
	kind: 'same' | 'add' | 'del' | 'skip';
	text: string;
}

const MAX_CELLS = 250_000;
const CONTEXT = 1;

/** Lines removed and added, with one unchanged line around them. */
export function lineDiff(before: string, after: string): Line[] {
	const a = before ? before.split('\n') : [],
		b = after ? after.split('\n') : [];
	let start = 0;
	while (start < a.length && start < b.length && a[start] === b[start]) start++;
	let endA = a.length,
		endB = b.length;
	while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
		endA--;
		endB--;
	}
	const x = a.slice(start, endA),
		y = b.slice(start, endB);
	const out: Line[] = a.slice(0, start).map((text) => ({ kind: 'same', text }));
	if (x.length * y.length > MAX_CELLS) {
		for (const text of x) out.push({ kind: 'del', text });
		for (const text of y) out.push({ kind: 'add', text });
	} else {
		// Longest common subsequence, from the end.
		const w = y.length + 1;
		const len = new Uint32Array((x.length + 1) * w);
		for (let i = x.length - 1; i >= 0; i--)
			for (let j = y.length - 1; j >= 0; j--)
				len[i * w + j] =
					x[i] === y[j]
						? len[(i + 1) * w + j + 1] + 1
						: Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
		let i = 0,
			j = 0;
		while (i < x.length || j < y.length) {
			if (i < x.length && j < y.length && x[i] === y[j]) {
				out.push({ kind: 'same', text: x[i++] });
				j++;
			} else if (i < x.length && (j >= y.length || len[(i + 1) * w + j] >= len[i * w + j + 1]))
				out.push({ kind: 'del', text: x[i++] });
			else out.push({ kind: 'add', text: y[j++] });
		}
	}
	for (const text of a.slice(endA)) out.push({ kind: 'same', text });
	return fold(out);
}

function fold(lines: Line[]): Line[] {
	const near = lines.map((_, i) =>
		lines.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some((l) => l.kind !== 'same')
	);
	const out: Line[] = [];
	lines.forEach((line, i) => {
		if (near[i]) out.push(line);
		else if (out[out.length - 1]?.kind !== 'skip') out.push({ kind: 'skip', text: '…' });
	});
	return out;
}

/** `25:00`, `1:05:00`; never below zero. */
export function clock(ms: number): string {
	const s = Math.max(0, Math.ceil(ms / 1000));
	const two = (n: number) => String(n).padStart(2, '0');
	const h = Math.floor(s / 3600),
		m = Math.floor(s / 60) % 60;
	return h ? `${h}:${two(m)}:${two(s % 60)}` : `${two(m)}:${two(s % 60)}`;
}

export function ago(iso: string, now = Date.now()): string {
	const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
	if (min < 1) return 'just now';
	if (min < 60) return `${min} min ago`;
	if (min < 1440) return `${Math.floor(min / 60)} h ago`;
	return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
