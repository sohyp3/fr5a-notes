/**
 * The web app without a connection. `offline-app.ts` builds this into `sw.js` with the list of
 * the app's files. They are kept on the device when the page is first opened, so the app starts
 * offline; the notes are in the browser's own storage already. With a connection the page itself
 * always comes from the server, so a release still shows after one reload. Only the app's own
 * files are answered here: the API, git, updates and other pages on the host go straight through.
 */

/** @type {{ id: string, entry: string, files: string[] }} */
const BUILD = /* BUILD */ { id: '', entry: '', files: [] };

const sw = /** @type {any} */ (globalThis);
const PREFIX = 'fr5a-app-';
const CACHE = PREFIX + BUILD.id;
const ROOT = new URL('./', sw.location.href).href;
const FILES = new Set(BUILD.files.map((f) => new URL(f, ROOT).href));
/** A connection that hangs is no connection: then the kept page opens. */
const PAGE_WAIT = 4_000;

/** A missing file on a host for single-page apps answers with the page. @param {Response} res */
const isFile = (res) => res.ok && !res.headers.get('content-type')?.includes('text/html');

async function install() {
	const cache = await caches.open(CACHE);
	const page = await fetch(ROOT, { cache: 'reload' });
	// Mid-release, the page may be another build's. The browser tries again later.
	if (!page.ok || !(await page.clone().text()).includes(BUILD.entry))
		throw new Error('The page belongs to another build.');
	await Promise.all(
		[...FILES].map(async (url) => {
			// Names carry a hash: what an earlier build kept is the same file.
			const res = (await caches.match(url)) ?? (await fetch(url));
			if (!isFile(res)) throw new Error(`Missing: ${url}`);
			await cache.put(url, res);
		})
	);
	await cache.put(ROOT, page);
	await sw.skipWaiting();
}

/** The build before this one stays: a tab may still run it and load the rest of its files. */
async function activate() {
	const kept = (await caches.keys()).filter((k) => k.startsWith(PREFIX) && k !== CACHE);
	await Promise.all(kept.slice(0, -1).map((k) => caches.delete(k)));
	await sw.clients.claim();
}

/** @param {Request} request */
async function page(request) {
	const saved = () => caches.open(CACHE).then((c) => c.match(ROOT));
	const live = fetch(request);
	const late = new Promise((resolve) => setTimeout(resolve, PAGE_WAIT, null));
	try {
		const res = /** @type {Response | null} */ (await Promise.race([live, late]));
		if (res && res.status < 500) return res;
		return (await saved()) ?? (await live);
	} catch (err) {
		const old = await saved();
		if (old) return old;
		throw err;
	}
}

/** @param {Request} request */
async function file(request) {
	const saved = await caches.match(request, { ignoreVary: true });
	if (saved) return saved;
	const res = await fetch(request);
	// Files left out of the list for their size stay once they were needed.
	if (res.status === 200 && isFile(res)) {
		const copy = res.clone();
		void caches
			.open(CACHE)
			.then((c) => c.put(request, copy))
			.catch(() => {});
	}
	return res;
}

sw.addEventListener('install', (/** @type {any} */ e) => e.waitUntil(install()));
sw.addEventListener('activate', (/** @type {any} */ e) => e.waitUntil(activate()));
sw.addEventListener('fetch', (/** @type {any} */ e) => {
	/** @type {Request} */
	const request = e.request;
	if (request.method !== 'GET' || request.headers.has('range')) return;
	const url = request.url.split(/[?#]/)[0];
	if (request.mode === 'navigate') {
		if (url === ROOT || url === `${ROOT}index.html`) e.respondWith(page(request));
	} else if (FILES.has(url) || url.startsWith(`${ROOT}assets/`)) e.respondWith(file(request));
});
