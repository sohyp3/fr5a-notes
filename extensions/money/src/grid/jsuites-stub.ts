/**
 * Stand-in for `jsuites` in `grid.js` (manifest `alias`). Jspreadsheet CE only reaches jSuites
 * for features the Money grid leaves off: calendar / dropdown / color / image / rich-text
 * columns, masks, toolbar, worksheet tabs, filters, remote data and the context menu (its
 * CSS isn't loaded either). Bundling the real library would add ~170 KB to the package for nothing.
 * The few calls every grid makes are answered here; anything else throws loudly.
 */

function unsupported(name: string): () => never {
	return () => {
		throw new Error(`jSuites.${name} is not bundled in the Money grid.`);
	};
}

/** Labels pass through untranslated. */
export function translate(text: string): string {
	return text;
}

/** Jspreadsheet always builds a context menu; ours never opens (`contextMenu: () => null`). */
export function contextmenu(el: HTMLElement & { contextmenu?: unknown }): void {
	el.contextmenu = { open() {}, close() {} };
}

export function setDictionary(): void {}

/**
 * Jspreadsheet always lays worksheets out as jSuites tabs; with one worksheet and
 * `hideHeaders`, that's `.jtabs-content > .jtabs-selected` (where its event code looks).
 */
export function tabs(
	el: HTMLElement & { tabs?: unknown },
	opts: { data?: unknown[] }
): { headers: HTMLDivElement; content: HTMLDivElement } {
	const headers = document.createElement('div');
	headers.className = 'jtabs-headers';
	headers.hidden = true;
	const content = document.createElement('div');
	content.className = 'jtabs-content';
	const count = Math.max(1, opts.data?.length ?? 1);
	for (let i = 0; i < count; i++) {
		const sheet = document.createElement('div');
		if (i === 0) sheet.className = 'jtabs-selected';
		content.appendChild(sheet);
	}
	el.append(headers, content);
	const api = {
		headers,
		content,
		create: unsupported('tabs.create'),
		open: unsupported('tabs.open')
	};
	el.tabs = api;
	return api;
}

export const ajax = unsupported('ajax');
export const color = unsupported('color');
export const dropdown = unsupported('dropdown');
export const editor = unsupported('editor');
export const image = unsupported('image');
export const picker = unsupported('picker');
export const toolbar = unsupported('toolbar');

export const calendar = Object.assign(unsupported('calendar'), {
	extractDateFromString: unsupported('calendar.extractDateFromString'),
	getDateString: unsupported('calendar.getDateString')
});

export const mask = {
	render: unsupported('mask.render'),
	extract: unsupported('mask.extract')
};
