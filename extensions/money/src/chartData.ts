/** What the `bars` chat view draws (`chatViews.ts`); `ai.ts` builds it. Plain JSON. */
export interface BarsView {
	title: string;
	/** One line under the title, e.g. "12 days left". */
	note?: string;
	rows: BarRow[];
}

export interface BarRow {
	label: string;
	/** Shown at the end of the row, e.g. "320 of 400 EUR". */
	value: string;
	/** Bar length, 0..1 of the track (more is clamped; `over` rows fill it). */
	fill: number;
	/** Where the even pace would be by today, 0..1, or absent. */
	pace?: number;
	status?: 'ok' | 'ahead' | 'over';
}

/** Keep a view's data to sane numbers and lengths, whoever wrote it. */
export function cleanBars(raw: unknown): BarsView | null {
	if (!raw || typeof raw !== 'object') return null;
	const v = raw as Partial<BarsView>;
	if (typeof v.title !== 'string' || !Array.isArray(v.rows)) return null;
	const num = (n: unknown) =>
		typeof n === 'number' && Number.isFinite(n) ? Math.min(Math.max(n, 0), 1) : undefined;
	const rows: BarRow[] = [];
	for (const r of v.rows.slice(0, 60)) {
		if (!r || typeof r !== 'object' || typeof r.label !== 'string') continue;
		const pace = num(r.pace);
		const status = r.status === 'ahead' || r.status === 'over' ? r.status : 'ok';
		rows.push({
			label: r.label.slice(0, 80),
			value: typeof r.value === 'string' ? r.value.slice(0, 60) : '',
			fill: num(r.fill) ?? 0,
			...(pace !== undefined ? { pace } : {}),
			status
		});
	}
	return {
		title: v.title.slice(0, 120),
		...(typeof v.note === 'string' ? { note: v.note.slice(0, 160) } : {}),
		rows
	};
}
