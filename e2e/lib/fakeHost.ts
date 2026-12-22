/**
 * Self-contained in-memory stand-in for the Electron preload bridge (`window.api`),
 * installed via `page.addInitScript` before the renderer boots.
 * Keeps fast incremental E2E hermetic and independent of old test fixtures.
 */
function fakeHostScript(): void {
	if (!navigator.onLine) {
		Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
	}
	const files: Record<string, string> = {
		'Work/plan.md': '# Plan\n\nfirst line',
		'hello.md': '# Hello\n\nworld'
	};
	const committed: Record<string, string> = { ...files };
	const trash: Record<string, string> = { '.fr5a_trash/old.md': '# Old\n\ngone soon' };
	const folders = new Set(['Work']);
	const writes: { id: string; content: string }[] = [];
	const deleted: string[] = [];
	const trashed: string[] = [];
	const pdfExports: string[] = [];
	const savedFiles: { name: string; text: string; mime: string }[] = [];
	const metaFiles: Record<string, string> = {};
	const metaWrites: string[] = [];
	const assets: Record<string, number> = {};
	const secrets: Record<string, string> = {};
	const http: string[] = [];
	const llmCalls: unknown[] = [];

	const win = window as unknown as Record<string, unknown>;
	win.__writes = writes;
	win.__deleted = deleted;
	win.__trashed = trashed;
	win.__pdfExports = pdfExports;
	win.__savedFiles = savedFiles;
	win.__meta = metaFiles;
	win.__metaWrites = metaWrites;
	win.__assets = assets;
	win.__http = http;
	win.__llm = llmCalls;

	const syncPolicy: { now: { default: string; folders: Record<string, string> } | null } = {
		now: null
	};
	win.__syncPolicy = syncPolicy;
	const fileTimes: Record<string, number> = {};
	const textFiles = (): Record<string, string> => ({
		...files,
		...trash,
		...Object.fromEntries(Object.entries(metaFiles).map(([k, v]) => [`.fr5a/${k}`, v]))
	});

	const parentDirs = (p: string) => {
		const segs = p.split('/');
		for (let i = 1; i < segs.length; i++) folders.add(segs.slice(0, i).join('/'));
	};

	const extractTags = (raw: string): string[] => {
		const tags = new Set<string>();
		for (const m of raw.matchAll(/(?:^|\s)#(\p{L}[\p{L}\p{N}_/-]*)/gu)) tags.add(m[1]);
		return [...tags];
	};

	const meta = (id: string) => {
		const raw = files[id] ?? trash[id] ?? '';
		const isCsv = id.endsWith('.csv');
		const encrypted = !isCsv && raw.includes('-----BEGIN PGP MESSAGE-----');
		const body = isCsv ? raw : raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
		const lines = body.split('\n').filter((l) => !/^<!--.*-->$/.test(l.trim()));
		const title =
			encrypted || isCsv
				? id.replace(/^.*\//, '').replace(/\.(md|csv)$/, '')
				: (lines[0] ?? '').replace(/^#+\s*/, '') || id.replace(/^.*\//, '').replace(/\.md$/, '');
		const snippet = encrypted
			? ''
			: isCsv
				? (lines[0] ?? '').split(',').join(' · ')
				: lines.slice(1).join(' ').trim();
		return {
			id,
			absPath: `/notes/${id}`,
			title,
			snippet,
			mtime: 1,
			tags: isCsv || encrypted ? [] : extractTags(body),
			pinned: false,
			locked: false,
			aiLocal: !isCsv && /^<!-- ai: local -->$/m.test(raw),
			encrypted
		};
	};

	const state: Record<string, unknown> = {
		ai: {
			providers: [
				{
					id: 'fake',
					name: 'Fake',
					baseUrl: 'http://fake/v1',
					model: 'm',
					local: true,
					tools: true,
					contextTokens: 8000
				}
			],
			defaultProvider: 'fake'
		}
	};

	const noop = () => () => {};
	const syncDoneListeners = new Set<() => void>();
	const syncHarness = {
		commit: () => {
			for (const id of Object.keys(committed)) delete committed[id];
			Object.assign(committed, files);
		},
		done: () => {
			for (const cb of syncDoneListeners) cb();
		},
		pushSnapshot: {} as Record<string, string>
	};
	win.__syncHarness = syncHarness;

	const svg = `data:image/svg+xml,${encodeURIComponent(
		'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#7aa"/></svg>'
	)}`;

	const sse = (obj: unknown, usage: object = { prompt_tokens: 120, completion_tokens: 12 }) =>
		`data: ${JSON.stringify(obj)}\n\ndata: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]\n\n`;

	const fakeModel = (body: string): string => {
		const { messages } = JSON.parse(body) as { messages: { role: string; content: string }[] };
		const last = messages[messages.length - 1];
		return sse({ choices: [{ delta: { content: `Echo: ${last?.content ?? ''}` } }] });
	};

	const changesNow = () =>
		[...new Set([...Object.keys(files), ...Object.keys(committed)])]
			.filter((p) => files[p] !== committed[p])
			.sort()
			.map((p) => ({
				path: p,
				status: !(p in committed) ? 'added' : !(p in files) ? 'deleted' : 'modified',
				before: committed[p] ?? null,
				after: files[p] ?? null
			}));

	const restore = (p: string) => {
		if (p in committed) files[p] = committed[p];
		else delete files[p];
	};

	type ExtManifest = {
		id: string;
		name: string;
		version: string;
		api: 1;
		main: string;
		description?: string;
		permissions?: ('widget' | 'network')[];
		agent?: { doc: string; folders?: string[]; marker?: string };
	};
	type ExtEntry = { manifest: ExtManifest; files: Record<string, string>; installedAt: number };
	const extStore: Record<string, ExtEntry> = {};
	const extBlobs = new Map<string, string>();
	win.__extensions = extStore;

	const revokeExtBlobs = (id: string) => {
		const prefix = `${id}/`;
		for (const [k, u] of extBlobs) {
			if (!k.startsWith(prefix)) continue;
			extBlobs.delete(k);
			URL.revokeObjectURL(u);
		}
	};

	const syncFakeInstalled = () => {
		const seeded = win.__fakeInstalled;
		if (!Array.isArray(seeded)) return;
		win.__fakeInstalled = undefined;
		for (const pkg of seeded as { manifest: ExtManifest; files: Record<string, string> }[]) {
			if (pkg?.manifest?.id && !(pkg.manifest.id in extStore)) {
				extStore[pkg.manifest.id] = {
					manifest: pkg.manifest,
					files: { ...pkg.files },
					installedAt: Date.now()
				};
			}
		}
	};
	syncFakeInstalled();

	const spacesApi = () => {
		if (!win.__fakeSpaces) return {};
		const KEY = 'fakeSpacesV2';
		type Saved = { open: string | null; known: string[]; adopted: string | null };
		const saved = JSON.parse(
			sessionStorage.getItem(KEY) ?? '{"open":null,"known":[],"adopted":null}'
		) as Saved;
		const save = () => sessionStorage.setItem(KEY, JSON.stringify(saved));
		if (saved.open !== saved.adopted) {
			for (const all of [files, state, secrets, trash]) for (const k in all) delete all[k];
			folders.clear();
		}
		return {
			currentSpace: async () => saved.open,
			openSpace: async (id: string | null, opts: { adopt?: boolean } = {}) => {
				if (id !== null && !/^[a-z0-9]{1,64}$/.test(id)) throw new Error(`Invalid space id: ${id}`);
				if (id === saved.open) return;
				if (id !== null && !saved.known.includes(id)) {
					saved.known.push(id);
					if (opts.adopt && saved.adopted === null) saved.adopted = id;
				}
				saved.open = id;
				save();
				location.reload();
			},
			removeSpace: async (id: string) => {
				if (id === saved.open) throw new Error('The open space can’t be removed.');
				saved.known = saved.known.filter((k) => k !== id);
				save();
			}
		};
	};

	// Optional test hook to seed custom files/state cleanly without monkey-patching methods.
	const seed = win.__fakeSeed as
		| {
				files?: Record<string, string>;
				state?: Record<string, unknown>;
				secrets?: Record<string, string>;
				platform?: string;
		  }
		| undefined;
	if (seed?.files) {
		for (const [k, v] of Object.entries(seed.files)) {
			files[k] = v;
			committed[k] = v;
			parentDirs(k);
		}
	}
	if (seed?.state) Object.assign(state, seed.state);
	if (seed?.secrets) Object.assign(secrets, seed.secrets);

	/** With spaces, opening one reloads the page: what belongs to the device is still there. */
	const DEVICE_KEY = 'fakeDeviceSecrets';
	const deviceSecrets = (): Record<string, string | null> =>
		JSON.parse(sessionStorage.getItem(DEVICE_KEY) ?? '{}');

	const ok = async () => ({ ok: true, result: { status: 'ok' } });
	const stashes: {
		repo: string;
		id: string;
		message: string;
		date: number;
		files: ReturnType<typeof changesNow>;
	}[] = [];

	win.api = {
		...spacesApi(),
		platform: seed?.platform ?? 'linux',
		getWorkspace: async () => '/notes',
		pickWorkspace: async () => '/notes',
		listNotes: async () => Object.keys(files).map(meta),
		listTags: async () => {
			const counts = new Map<string, number>();
			for (const id of Object.keys(files)) {
				for (const t of meta(id).tags) counts.set(t, (counts.get(t) ?? 0) + 1);
			}
			return [...counts.entries()]
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([t, count]) => ({ name: t, path: t, count, children: [] }));
		},
		listFolders: async () => [...folders].filter((f) => !/(^|\/)\./.test(f)).sort(),
		listTrash: async () => Object.keys(trash).map(meta),
		readNote: async (id: string) => files[id],
		writeNote: async (id: string, content: string, expect?: string) => {
			if (expect !== undefined && id in files && files[id] !== expect && files[id] !== content)
				return files[id];
			files[id] = content;
			writes.push({ id, content });
		},
		createNote: async (title?: string, folder = '', content?: string) => {
			if (!title) return meta('hello.md');
			const stem = title.trim().replace(/\s+/g, '_');
			let id = folder ? `${folder}/${stem}.md` : `${stem}.md`;
			for (let n = 2; id in files; n++)
				id = folder ? `${folder}/${stem}_${n}.md` : `${stem}_${n}.md`;
			files[id] = content ?? `# ${title}\n\n`;
			if (folder) parentDirs(`${folder}/x`);
			return meta(id);
		},
		deleteNote: async (id: string) => {
			trashed.push(id);
			if (id in files) {
				trash[`.fr5a_trash/${id}`] = files[id];
				delete files[id];
			}
		},
		exportPdf: async (id: string) => {
			pdfExports.push(id);
			return 'saved';
		},
		setWidget: async (content: unknown) => {
			win.__widget = content ? JSON.parse(JSON.stringify(content)) : null;
		},
		onWidgetAction: noop,
		widgetLaunchAction: async () => null,
		saveFile: async (name: string, text: string, mime: string) => {
			savedFiles.push({ name, text, mime });
			return (win.__saveFileResult as string) ?? 'saved';
		},
		createFolder: async (name: string, parent = '') => {
			const rel = parent ? `${parent}/${name}` : name;
			folders.add(rel);
			return rel;
		},
		moveNote: async (id: string, to: string) => {
			const ext = id.endsWith('.csv') ? '.csv' : '.md';
			const dest = to.endsWith(ext) ? to : `${to}${ext}`;
			if (dest in files) throw new Error('taken');
			files[dest] = files[id];
			delete files[id];
			parentDirs(dest);
			return dest;
		},
		moveFolder: async (dir: string, to: string) => {
			if (folders.has(to)) throw new Error(`“${to}” already exists.`);
			const moved = (p: string) =>
				p === dir || p.startsWith(`${dir}/`) ? to + p.slice(dir.length) : p;
			for (const id of Object.keys(files)) {
				const next = moved(id);
				if (next === id) continue;
				files[next] = files[id];
				delete files[id];
			}
			for (const f of [...folders]) {
				folders.delete(f);
				folders.add(moved(f));
			}
			parentDirs(`${to}/x`);
			return to;
		},
		deleteFolder: async (dir: string) => {
			const inside = (p: string) => p === dir || p.startsWith(`${dir}/`);
			for (const id of Object.keys(files)) {
				if (!inside(id)) continue;
				trash[`.fr5a_trash/${id}`] = files[id];
				delete files[id];
			}
			for (const f of [...folders]) if (inside(f)) folders.delete(f);
		},
		restoreNote: async (id: string) => {
			const to = id.replace('.fr5a_trash/', '');
			files[to] = trash[id];
			delete trash[id];
			return to;
		},
		permanentDelete: async (id: string) => {
			deleted.push(id);
			delete trash[id];
		},
		getState: async (key: string) => state[key] ?? null,
		setState: async (key: string, value: unknown) => {
			state[key] = value;
		},
		httpFetch: async (req: { url: string; body?: string }) => {
			http.push(req.url);
			if (req.url.startsWith('https://ext.example/')) {
				const catalog = win.__official as Record<string, string> | undefined;
				const body = catalog?.[req.url.slice('https://ext.example/'.length)];
				return { status: body === undefined ? 404 : 200, headers: {}, body: body ?? '' };
			}
			return {
				status: 200,
				headers: {},
				body: req.url.endsWith('/models')
					? JSON.stringify({ data: [{ id: 'm' }] })
					: req.url === 'https://models.dev/api.json'
						? JSON.stringify({})
						: fakeModel(req.body ?? '{}')
			};
		},
		httpStream: async (
			_id: string,
			req: { url: string; headers?: Record<string, string>; body?: string },
			onChunk: (t: string) => void
		) => {
			llmCalls.push(req);
			const text = fakeModel(req.body ?? '{}');
			onChunk(text);
			return { status: 200, headers: {}, body: '' };
		},
		httpAbort: async () => {},
		getSecret: async (name: string, opts?: { device?: boolean }) =>
			(opts?.device && deviceSecrets()[name]) || (secrets[name] ?? null),
		setSecret: async (name: string, value: string | null, opts?: { device?: boolean }) => {
			if (opts?.device && win.__fakeSpaces)
				sessionStorage.setItem(DEVICE_KEY, JSON.stringify({ ...deviceSecrets(), [name]: value }));
			if (value) secrets[name] = value;
			else delete secrets[name];
		},
		assetUrl: (path: string) => (path.includes('missing') ? 'data:image/png;base64,AA' : svg),
		saveAsset: async (path: string, data: Uint8Array) => {
			assets[path] = data.length;
			return path;
		},
		getSyncPolicy: async () => syncPolicy.now,
		setSyncPolicy: async (policy: unknown) => {
			syncPolicy.now = policy as typeof syncPolicy.now;
		},
		// Every text file this fake keeps, by the rules of `shared/syncPolicy.ts` (folders only).
		listFilesOf: async (mode: string) => {
			const p = syncPolicy.now;
			const modeOf = (path: string): string => {
				if (!p) return 'ai';
				const at = path.replace(/^\.fr5a_trash\//, '');
				if (at.startsWith('.fr5a/sessions/device/')) return 'device';
				if (/^\.fr5a\/(maps|assets\/private)\//.test(at)) return 'private';
				if (at.startsWith('.fr5a/')) return 'ai';
				const best = Object.keys(p.folders)
					.filter((f) => at === f || at.startsWith(`${f}/`))
					.sort((a, b) => b.length - a.length)[0];
				return best ? p.folders[best] : p.default;
			};
			return Object.entries(textFiles())
				.filter(([path]) => modeOf(path) === mode)
				.map(([path, text]) => ({ path, mtime: fileTimes[path] ?? 1, size: text.length }));
		},
		readFileBytes: async (path: string) => {
			const text = textFiles()[path];
			return text === undefined ? null : new TextEncoder().encode(text);
		},
		writeFileBytes: async (path: string, data: Uint8Array, mtime: number) => {
			const text = new TextDecoder().decode(data);
			if (path.startsWith('.fr5a/') && !path.startsWith('.fr5a/chats/'))
				metaFiles[path.slice(6)] = text;
			else if (path.startsWith('.fr5a_trash/')) trash[path] = text;
			else {
				files[path] = text;
				parentDirs(path);
			}
			fileTimes[path] = mtime;
		},
		removeFile: async (path: string) => {
			delete files[path];
			delete trash[path];
			delete metaFiles[path.replace(/^\.fr5a\//, '')];
		},
		listImages: async (dir: string) =>
			Object.keys(assets)
				.filter((p) => p.startsWith(`${dir}/`))
				.sort(),
		migrateStorage: async () => ({ moved: 0, rewritten: 0, skipped: [] }),
		readMeta: async (rel: string) => metaFiles[rel] ?? null,
		writeMeta: async (rel: string, content: string) => {
			metaFiles[rel] = content;
			metaWrites.push(rel);
		},
		listMeta: async (dir: string) => {
			const rest = Object.keys(metaFiles)
				.filter((k) => k.startsWith(`${dir}/`))
				.map((k) => k.slice(dir.length + 1));
			const fsList = rest.filter((r) => !r.includes('/'));
			const dirs = rest.filter((r) => r.includes('/')).map((r) => `${r.split('/')[0]}/`);
			return [...fsList, ...new Set(dirs)];
		},
		deleteMeta: async (rel: string) => {
			delete metaFiles[rel];
		},
		minimize: async () => {},
		maximize: async () => {},
		close: async () => {},
		syncStatus: async () => ({
			configured: Boolean(win.__syncConfigured),
			hasToken: Boolean(win.__syncConfigured),
			remote: win.__syncConfigured ? 'https://git.example/repo.git' : null
		}),
		syncSetup: ok,
		syncDisconnect: ok,
		syncNow: async () => {
			syncHarness.pushSnapshot = { ...metaFiles };
			syncHarness.commit();
			syncHarness.done();
			return { ok: true, result: { status: 'ok', received: true, sent: true } } as const;
		},
		syncResolve: ok,
		syncAbort: ok,
		syncConflicts: async () => [],
		gitChanges: async () => changesNow(),
		gitStash: async (paths: string[], message: string) => {
			const held = changesNow().filter((c) => paths.includes(c.path));
			stashes.unshift({
				repo: '',
				id: `s${stashes.length + 1}`,
				message,
				date: Date.now(),
				files: held
			});
			for (const c of held) restore(c.path);
			return { ok: true };
		},
		gitStashes: async () => stashes.map((s) => ({ ...s })),
		gitStashApply: async (_repo: string, id: string, drop: boolean) => {
			const s = stashes.find((x) => x.id === id);
			if (!s) return { ok: false, error: 'That stash no longer exists.' };
			for (const c of s.files)
				if (c.after === null) delete files[c.path];
				else files[c.path] = c.after;
			if (drop) stashes.splice(stashes.indexOf(s), 1);
			return { ok: true };
		},
		gitStashDrop: async (_repo: string, id: string) => {
			stashes.splice(
				stashes.findIndex((x) => x.id === id),
				1
			);
			return { ok: true };
		},
		gitRevert: async (paths: string[]) => {
			for (const p of paths) restore(p);
			return { ok: true };
		},
		onLeave: (cb: () => Promise<void>) => {
			win.__leave = cb;
			return () => {};
		},
		onSyncConflict: noop,
		onSyncDone: (cb: () => void) => {
			syncDoneListeners.add(cb);
			return () => syncDoneListeners.delete(cb);
		},
		onNotesChanged: noop,
		listExtensions: async () => {
			syncFakeInstalled();
			return Object.values(extStore)
				.map((e) => ({
					manifest: e.manifest,
					files: Object.keys(e.files).sort(),
					installedAt: e.installedAt
				}))
				.sort((a, b) => a.manifest.id.localeCompare(b.manifest.id));
		},
		readExtensionPackage: async (id: string) => {
			syncFakeInstalled();
			const entry = extStore[id];
			if (!entry) return null;
			return JSON.parse(
				JSON.stringify({ format: 'fr5a-extension', manifest: entry.manifest, files: entry.files })
			);
		},
		installExtension: async (pkg: { manifest: ExtManifest; files: Record<string, string> }) => {
			revokeExtBlobs(pkg.manifest.id);
			const installedAt = Date.now();
			extStore[pkg.manifest.id] = { manifest: pkg.manifest, files: { ...pkg.files }, installedAt };
			return { manifest: pkg.manifest, files: Object.keys(pkg.files).sort(), installedAt };
		},
		removeExtension: async (id: string) => {
			revokeExtBlobs(id);
			delete extStore[id];
		},
		extensionFileUrl: async (id: string, file: string) => {
			const entry = extStore[id];
			if (!entry || !(file in entry.files))
				throw new Error(`Extension file not found: ${id}/${file}`);
			const key = `${id}/${file}`;
			const hit = extBlobs.get(key);
			if (hit) return hit;
			const url = URL.createObjectURL(new Blob([entry.files[file]], { type: 'text/javascript' }));
			extBlobs.set(key, url);
			return url;
		}
	};
}

export const installFakeHost = `(${fakeHostScript.toString()})();`;
