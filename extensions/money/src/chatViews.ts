/**
 * Chat views (bundled in `main.js`, so plain DOM, no Svelte): what Money tools draw under
 * their row in the AI chat. Text only through `textContent`; colours are the app's variables.
 */
import { cleanBars } from './chartData';

const COLOR = { ok: 'var(--accent)', ahead: 'var(--warn)', over: 'var(--danger)' } as const;

function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	css: string,
	text?: string
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	node.style.cssText = css;
	if (text !== undefined) node.textContent = text;
	return node;
}

/** Labelled horizontal bars with an optional pace tick (budgets, spending by category). */
export function mountBars(target: HTMLElement, data: unknown): () => void {
	const view = cleanBars(data);
	const root = el('figure', 'margin:0;display:grid;gap:8px;max-width:520px');
	if (!view) {
		root.append(el('p', 'margin:0;color:var(--text-muted)', 'This chart could not be shown.'));
	} else {
		const cap = el('figcaption', 'display:grid;gap:2px');
		cap.append(el('strong', 'font-size:13px', view.title));
		if (view.note) cap.append(el('span', 'font-size:12px;color:var(--text-muted)', view.note));
		root.append(cap);
		if (!view.rows.length)
			root.append(el('p', 'margin:0;color:var(--text-muted);font-size:12px', 'Nothing to show.'));
		for (const r of view.rows) {
			const row = el('div', 'display:grid;gap:3px');
			const head = el(
				'div',
				'display:flex;justify-content:space-between;gap:12px;font-size:12px;min-width:0'
			);
			head.append(
				el('span', 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap', r.label),
				el(
					'span',
					`flex:0 0 auto;font-variant-numeric:tabular-nums;color:${r.status === 'over' ? 'var(--danger)' : 'var(--text-muted)'}`,
					r.value
				)
			);
			const track = el(
				'div',
				'position:relative;height:8px;border-radius:4px;background:var(--bg-hover);overflow:hidden'
			);
			const fill = el(
				'div',
				`position:absolute;inset:0;transform-origin:left center;border-radius:4px;background:${COLOR[r.status ?? 'ok']};transform:scaleX(${r.status === 'over' ? 1 : r.fill})`
			);
			track.append(fill);
			if (r.pace !== undefined)
				track.append(
					el(
						'div',
						`position:absolute;top:0;bottom:0;width:2px;left:calc(${(r.pace * 100).toFixed(2)}% - 1px);background:var(--text)`
					)
				);
			row.append(head, track);
			row.setAttribute('role', 'img');
			row.setAttribute('aria-label', `${r.label}: ${r.value}`);
			root.append(row);
		}
	}
	target.append(root);
	return () => root.remove();
}
