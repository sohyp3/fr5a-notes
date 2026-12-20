/**
 * In-memory stand-in for the Electron preload bridge (`window.api`), installed
 * before the app boots. Runs in the page, so it must be self-contained.
 */
function fakeApi(): void {
	// Keep hermetic fake-API tests independent of host network state (e.g. offline sandboxes).
	if (!navigator.onLine) {
		Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
	}
	const files: Record<string, string> = {
		'Work/plan.md': '# Plan\n\nfirst line',
		'hello.md': '# Hello\n\nworld'
	};
	const writes: { id: string; content: string }[] = [];
	const pdfExports: string[] = [];
	// "Last commit": git status compares the files against this snapshot.
	const committed: Record<string, string> = { ...files };
	(window as unknown as { __writes: typeof writes }).__writes = writes;
	(window as unknown as { __pdfExports: typeof pdfExports }).__pdfExports = pdfExports;
	const savedFiles: { name: string; text: string; mime: string }[] = [];
	(window as unknown as { __savedFiles: typeof savedFiles }).__savedFiles = savedFiles;
	const meta = (id: string) => {
		const raw = files[id] ?? trash[id];
		const encrypted = raw.includes('-----BEGIN PGP MESSAGE-----');
		const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
		const title = encrypted
			? id.replace(/^.*\//, '').replace(/\.md$/, '')
			: body.split('\n')[0].replace(/^#+\s*/, '');
		return {
			id,
			absPath: `/notes/${id}`,
			title,
			snippet: encrypted ? '' : body.split('\n').slice(1).join(' ').trim(),
			mtime: 1,
			tags: [],
			pinned: false,
			locked: false,
			aiLocal: /^<!-- ai: local -->$/m.test(raw),
			encrypted
		};
	};
	const folders = new Set(['Work']);
	const parentDirs = (p: string) => {
		const segs = p.split('/');
		for (let i = 1; i < segs.length; i++) folders.add(segs.slice(0, i).join('/'));
	};
	const noop = () => () => {};
	// AI harness: one local provider, in-memory state / secrets / `.fr5a/` files.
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
	const metaFiles: Record<string, string> = {};
	const syncDoneListeners = new Set<() => void>();
	const syncHarness = {
		/** The notes as they are now count as synced. */
		commit: () => {
			for (const id of Object.keys(committed)) delete committed[id];
			Object.assign(committed, files);
		},
		done: () => {
			for (const cb of syncDoneListeners) cb();
		},
		holdWrite: false,
		failRead: false,
		holdRead: false,
		readStarted: false,
		releaseRead: () => {},
		writeStarted: false,
		releaseWrite: () => {},
		pushSnapshot: {} as Record<string, string>
	};
	(window as unknown as { __syncHarness: typeof syncHarness }).__syncHarness = syncHarness;
	const metaWrites: string[] = [];
	// Saved images (path → byte count); every workspace image shows as a 400×200 SVG.
	const assets: Record<string, number> = {};
	(window as unknown as { __assets: typeof assets }).__assets = assets;
	const svg = `data:image/svg+xml,${encodeURIComponent(
		'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#7aa"/></svg>'
	)}`;
	const secrets: Record<string, string> = {};
	(window as unknown as { __meta: typeof metaFiles }).__meta = metaFiles;
	/** What updates a test lets the app find, and how far it got (e2e/updates.spec.ts). */
	const fakeUpdate = () =>
		(
			window as unknown as {
				__update: {
					check: unknown;
					installs?: number;
					finish?: (result: unknown) => void;
					progress?: (done: number) => void;
				};
			}
		).__update;
	// Every model request (url, headers, body), oldest first.
	(window as unknown as { __llm: unknown[] }).__llm = [];
	// Every httpFetch URL (model lists, models.dev, web tools), oldest first.
	const http: string[] = [];
	(window as unknown as { __http: string[] }).__http = http;
	(window as unknown as { __metaWrites: typeof metaWrites }).__metaWrites = metaWrites;
	// Every reply reports its tokens in a last chunk, like `stream_options.include_usage`.
	const sse = (obj: unknown, usage: object = { prompt_tokens: 1200, completion_tokens: 34 }) =>
		`data: ${JSON.stringify(obj)}\n\ndata: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]\n\n`;
	const call = (name: string, args: unknown) =>
		sse({
			choices: [
				{
					delta: {
						tool_calls: [
							{ index: 0, id: `c-${name}`, function: { name, arguments: JSON.stringify(args) } }
						]
					}
				}
			]
		});
	/**
	 * Scripted model: ask a question → propose an append to the open note →
	 * report the last tool result.
	 */
	const fakeModel = (body: string): string => {
		const { messages } = JSON.parse(body) as { messages: { role: string; content: string }[] };
		const last = messages[messages.length - 1];
		const say = (content: string) => sse({ choices: [{ delta: { content } }] });
		if (last.role === 'user' && last.content === 'edit plan precisely?')
			return call('edit_note', {
				target: 'current',
				oldText: 'first line',
				newText: 'edited line'
			});
		// "money chart?" → draw Money's spending chart; "money docs?" → read its docs.
		if (last.role === 'user' && last.content.includes('money chart?'))
			return call('money_chart', { chart: 'spending' });
		if (last.role === 'user' && last.content.includes('money docs?')) return call('money_docs', {});
		if (last.role === 'user' && last.content === 'trash plan?')
			return call('delete_note', { id: 'Work/plan.md' });
		// "context?" → report which notes the system prompt carried.
		if (last.role === 'user' && last.content.includes('context?')) {
			const ids = [...messages[0].content.matchAll(/<note id="([^"]+)">/g)].map((m) => m[1]);
			return say(`ctx: ${ids.join(' | ')}`);
		}
		// "cost?" → the provider reports a cost too (as OpenRouter does).
		if (last.role === 'user' && last.content.includes('cost?'))
			return sse(
				{ choices: [{ delta: { content: 'Priced reply' } }] },
				{ prompt_tokens: 1500, completion_tokens: 50, cost: 0.0021 }
			);
		// "md?" → a Markdown reply, with raw HTML that must stay text.
		if (last.role === 'user' && last.content.includes('md?'))
			return say(
				'# Title\n\n- **bold** item\n- [link](https://example.com)\n\n```json\n{"a": 1}\n```\n\n<img src=x onerror="window.__xss=1">'
			);
		// "think?" → streamed reasoning before the answer (DeepSeek's reasoning_content).
		if (last.role === 'user' && last.content.includes('think?'))
			return [
				{ choices: [{ delta: { reasoning_content: 'Weighing the plan ' } }] },
				{ choices: [{ delta: { reasoning_content: 'step by step.' } }] },
				{ choices: [{ delta: { content: 'Answer after thinking' } }] }
			]
				.map((c) => `data: ${JSON.stringify(c)}\n\n`)
				.join('')
				.concat('data: [DONE]\n\n');
		// "long?" → a reply long enough to scroll.
		if (last.role === 'user' && last.content.includes('long?'))
			return say(Array.from({ length: 80 }, (_, i) => `line ${i + 1}`).join('\n\n'));
		// "multi?" → several questions in one ask_user call.
		if (last.role === 'user' && last.content.includes('multi?'))
			return call('ask_user', {
				questions: [
					{
						question: 'Who is it for?',
						header: 'Audience',
						options: [{ label: 'Team', description: 'internal readers' }, { label: 'Public' }]
					},
					{
						question: 'Which sections?',
						header: 'Sections',
						options: ['Intro', 'Body'],
						multiSelect: true
					}
				]
			});
		// "many?" → four wordy questions, more than a short pane fits.
		if (last.role === 'user' && last.content.includes('many?'))
			return call('ask_user', {
				questions: Array.from({ length: 4 }, (_, i) => ({
					question: `Question ${i + 1}: which of these directions should the next draft of the plan follow, given everything in the note so far?`,
					header: `Topic ${i + 1}`,
					options: Array.from({ length: 4 }, (_, k) => ({
						label: `Option ${k + 1}`,
						description:
							'A longer description of what this choice means for the note, how it changes the structure, and what it leaves out.'
					}))
				}))
			});
		if (last.role === 'user')
			return call('ask_user', { question: 'Which tone?', options: ['Formal', 'Casual'] });
		if (last.content.startsWith('User answered:\n')) return say(`Done: ${last.content}`);
		if (last.content.startsWith('User answered'))
			return call('write_note', { target: 'current', mode: 'append', content: 'AI line' });
		return say(`Done: ${last.content}`);
	};
	/** The same script over the Responses API (OpenCode's GPT models): its input in, its events out. */
	const viaResponses = (body: string): string => {
		const b = JSON.parse(body) as { instructions?: string; input: Record<string, unknown>[] };
		const messages = [
			...(b.instructions ? [{ role: 'system', content: b.instructions }] : []),
			...b.input.map((i) =>
				i.type === 'function_call_output'
					? { role: 'tool', content: String(i.output) }
					: i.type === 'function_call'
						? { role: 'assistant', content: '' }
						: { role: String(i.role), content: String(i.content) }
			)
		];
		const out: string[] = [];
		const ev = (e: { type: string } & Record<string, unknown>) =>
			out.push(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
		let usage = {};
		for (const [, data] of fakeModel(JSON.stringify({ messages })).matchAll(/^data: (.*)$/gm)) {
			if (data === '[DONE]') continue;
			const chunk = JSON.parse(data);
			const delta = chunk.choices?.[0]?.delta ?? {};
			if (delta.content)
				ev({ type: 'response.output_text.delta', output_index: 0, delta: delta.content });
			for (const [n, t] of (delta.tool_calls ?? []).entries())
				ev({
					type: 'response.output_item.done',
					output_index: n + 1,
					item: {
						type: 'function_call',
						call_id: t.id,
						name: t.function.name,
						arguments: t.function.arguments
					}
				});
			if (chunk.usage)
				usage = {
					input_tokens: chunk.usage.prompt_tokens,
					output_tokens: chunk.usage.completion_tokens
				};
		}
		ev({ type: 'response.completed', response: { status: 'completed', usage } });
		return out.join('');
	};

	/** "flaky?" fails the first request like a dropped connection. */
	let flaky = 0;
	const maybeFail = (body: string) => {
		if (body.includes('flaky?') && flaky++ === 0) throw new Error('net::ERR_INTERNET_DISCONNECTED');
	};
	/** "filter?": the request after the answer is refused once, as by a provider's content filter. */
	let filtered = 0;
	const refused = (body: string) =>
		body.includes('filter?') && body.includes('User answered') && filtered++ === 0;
	const trash: Record<string, string> = { '.fr5a_trash/old.md': '# Old\n\ngone soon' };
	const deleted: string[] = [];
	(window as unknown as { __deleted: string[] }).__deleted = deleted;
	/** Notes moved to the trash (deleteNote). */
	const trashed: string[] = [];
	const syncPolicy: { now: { default: string; folders: Record<string, string> } | null } = {
		now: null
	};
	(window as unknown as Record<string, unknown>).__syncPolicy = syncPolicy;
	const fileTimes: Record<string, number> = {};
	const textFiles = (): Record<string, string> => ({
		...files,
		...trash,
		...Object.fromEntries(Object.entries(metaFiles).map(([k, v]) => [`.fr5a/${k}`, v]))
	});
	(window as unknown as { __trashed: string[] }).__trashed = trashed;
	const ok = async () => ({ ok: true, result: { status: 'ok' } });
	/** git status: notes that differ from the last commit. */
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
	type Change = ReturnType<typeof changesNow>[number];
	const stashes: { repo: string; id: string; message: string; date: number; files: Change[] }[] =
		[];
	/** Put a note back to its committed text (or remove it when the commit lacks it). */
	const restore = (p: string) => {
		if (p in committed) files[p] = committed[p];
		else delete files[p];
	};
	// Installable extensions: in-memory store with web-style cached blob: URLs.
	type FakeExtAgent = {
		doc: string;
		folders?: string[];
		marker?: string;
	};
	type FakeExtManifest = {
		id: string;
		name: string;
		version: string;
		api: 1;
		main: string;
		description?: string;
		permissions?: ('widget' | 'network')[];
		agent?: FakeExtAgent;
	};
	type FakeExtEntry = {
		manifest: FakeExtManifest;
		files: Record<string, string>;
		installedAt: number;
	};
	const extStore: Record<string, FakeExtEntry> = {};
	const extBlobs = new Map<string, string>();
	(window as unknown as { __extensions: typeof extStore }).__extensions = extStore;
	const EXT_ID_RE = /^[a-z][a-z0-9-]{1,39}$/;
	const EXT_FILE_RE = /^[a-z0-9][a-z0-9._-]*\.js$/;
	const EXT_SEMVER_RE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
	// Home-screen widget: `__widget` holds the content set last (null = empty widget),
	// `__widgetAction(action)` plays a button press, `__widgetLaunch` a cold-start action.
	type FakeWidget = {
		title: string;
		lines: { label: string; value: string }[];
		button: { label: string; action: string };
	};
	const widgetWin = window as unknown as {
		__widget: FakeWidget | null;
		__widgetAction: (action: string) => void;
		__widgetLaunch?: string | null;
	};
	widgetWin.__widget = null;
	const widgetListeners = new Set<(action: string) => void>();
	widgetWin.__widgetAction = (action: string) => {
		for (const cb of [...widgetListeners]) cb(action);
	};
	const isExtFile = (name: string) => EXT_FILE_RE.test(name) && !name.includes('..');
	const revokeExtBlobs = (id: string) => {
		const prefix = `${id}/`;
		for (const [k, u] of extBlobs) {
			if (!k.startsWith(prefix)) continue;
			extBlobs.delete(k);
			URL.revokeObjectURL(u);
		}
	};
	const validateExtPkg = (
		pkg: unknown
	): { manifest: FakeExtManifest; files: Record<string, string> } => {
		const raw = JSON.parse(JSON.stringify(pkg) ?? 'null') as Record<string, unknown> | null;
		if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.format !== 'fr5a-extension')
			throw new Error('This file is not a fr5a extension package.');
		const m = raw.manifest as Record<string, unknown> | undefined;
		if (!m || typeof m !== 'object' || Array.isArray(m))
			throw new Error('Extension package is missing a valid manifest.');
		if (typeof m.id !== 'string' || !EXT_ID_RE.test(m.id)) throw new Error('Invalid extension id.');
		if (typeof m.name !== 'string' || !m.name.trim())
			throw new Error('Extension name cannot be empty.');
		if (typeof m.version !== 'string' || !EXT_SEMVER_RE.test(m.version))
			throw new Error('Extension version must be in x.y.z format.');
		if (typeof m.api !== 'number' || !Number.isInteger(m.api))
			throw new Error('Invalid extension API version.');
		if (m.api > 1) throw new Error('Built for a newer fr5a.');
		if (m.api < 1) throw new Error('Built for an older fr5a.');
		if (m.description !== undefined && typeof m.description !== 'string')
			throw new Error('Extension description must be text.');
		let permissions: ('widget' | 'network')[] | undefined;
		if (m.permissions !== undefined) {
			if (!Array.isArray(m.permissions)) throw new Error('Extension permissions must be a list.');
			const seen = new Set<'widget' | 'network'>();
			for (const p of m.permissions) {
				if (p !== 'widget' && p !== 'network') throw new Error(`Unknown permission: ${String(p)}.`);
				seen.add(p);
			}
			permissions = [...seen];
		}
		const enc = new TextEncoder();
		let agent: FakeExtAgent | undefined;
		if (m.agent !== undefined) {
			const a = m.agent as Record<string, unknown> | null;
			if (!a || typeof a !== 'object' || Array.isArray(a))
				throw new Error('Extension agent metadata must be an object.');
			if (typeof a.doc !== 'string' || !a.doc.trim())
				throw new Error('Extension agent doc must be non-empty text.');
			const trimmedDoc = a.doc.trim();
			if (enc.encode(trimmedDoc).byteLength > 16 * 1024)
				throw new Error('Extension agent doc is too large (maximum 16 KB).');
			let agentFolders: string[] | undefined;
			if (a.folders !== undefined) {
				if (!Array.isArray(a.folders) || a.folders.length > 16)
					throw new Error('Extension agent folders must be a list.');
				const seen = new Set<string>();
				for (const item of a.folders) {
					if (typeof item !== 'string' || /\p{Cc}/u.test(item) || item.includes('\\'))
						throw new Error(`Invalid folder "${String(item)}" in extension agent metadata.`);
					const norm = item.trim().replace(/^\/+|\/+$/g, '');
					const segs = norm.split('/');
					if (!norm || segs.some((s) => !s || !s.trim() || s === '.' || s === '..'))
						throw new Error(`Invalid folder "${item}" in extension agent metadata.`);
					seen.add(norm);
				}
				agentFolders = [...seen];
			}
			let marker: string | undefined;
			if (a.marker !== undefined) {
				if (typeof a.marker !== 'string' || a.marker.includes('\n') || a.marker.includes('\r'))
					throw new Error('Extension agent marker must be a single line of text.');
				const trimmedMarker = a.marker.trim();
				if (!trimmedMarker || trimmedMarker.length > 200)
					throw new Error('Extension agent marker is invalid.');
				marker = trimmedMarker;
			}
			agent = {
				doc: trimmedDoc,
				...(agentFolders?.length ? { folders: agentFolders } : {}),
				...(marker ? { marker } : {})
			};
		}
		const rawFiles = raw.files as Record<string, unknown> | undefined;
		if (!rawFiles || typeof rawFiles !== 'object' || Array.isArray(rawFiles))
			throw new Error('Extension package is missing its files.');
		const entries = Object.entries(rawFiles);
		if (entries.length > 32) throw new Error('Extension package has too many files.');
		const cleanFiles: Record<string, string> = {};
		let total = 0;
		for (const [name, content] of entries) {
			if (!isExtFile(name)) throw new Error(`Invalid file name: ${name}`);
			if (typeof content !== 'string') throw new Error(`File "${name}" must be text.`);
			total += enc.encode(content).byteLength;
			if (total > 8 * 1024 * 1024) throw new Error('Extension package is too large.');
			cleanFiles[name] = content;
		}
		if (
			typeof m.main !== 'string' ||
			!isExtFile(m.main) ||
			!Object.prototype.hasOwnProperty.call(cleanFiles, m.main)
		)
			throw new Error('Main file is missing from the extension package.');
		const manifest: FakeExtManifest = {
			id: m.id,
			name: m.name.trim(),
			version: m.version,
			api: 1,
			main: m.main
		};
		if (m.description !== undefined) manifest.description = m.description;
		if (permissions !== undefined) manifest.permissions = permissions;
		if (agent !== undefined) manifest.agent = agent;
		return { manifest, files: cleanFiles };
	};
	const syncFakeInstalled = () => {
		const w = window as unknown as { __fakeInstalled?: unknown[] };
		if (!Array.isArray(w.__fakeInstalled)) return;
		const seeded = w.__fakeInstalled;
		w.__fakeInstalled = undefined;
		for (const pkg of seeded) {
			const { manifest, files: cleanFiles } = validateExtPkg(pkg);
			if (!(manifest.id in extStore))
				extStore[manifest.id] = { manifest, files: cleanFiles, installedAt: Date.now() };
		}
	};
	syncFakeInstalled();
	// Spaces, only for tests that set `__fakeSpaces` first (a host may have none). The open one
	// survives the reload in sessionStorage; notes, state and secrets start over with each page,
	// and a space that didn't adopt the default one's starts empty.
	const spacesApi = () => {
		if (!(window as unknown as { __fakeSpaces?: boolean }).__fakeSpaces) return {};
		const KEY = 'fakeSpaces';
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
	(window as unknown as { api: unknown }).api = {
		...spacesApi(),
		platform: 'linux',
		getWorkspace: async () => '/notes',
		pickWorkspace: async () => '/notes',
		listNotes: async () => Object.keys(files).map(meta),
		listTags: async () => [],
		// Like the hosts: dot-folders (`.fr5a/chats` too) never show in the tree.
		listFolders: async () => [...folders].filter((f) => !/(^|\/)\./.test(f)).sort(),
		listTrash: async () => Object.keys(trash).map(meta),
		readNote: async (id: string) => files[id],
		// Like the hosts: a file changed since `expect` is left alone, and its text comes back.
		writeNote: async (id: string, content: string, expect?: string) => {
			if (expect !== undefined && id in files && files[id] !== expect && files[id] !== content)
				return files[id];
			files[id] = content;
			writes.push({ id, content });
		},
		createNote: async (title?: string, folder = '', content?: string) => {
			// Drafts in the existing tests only need some note back.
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
			if (id === 'Work/plan.md') {
				trash[`.fr5a_trash/${id}`] = files[id];
				delete files[id];
			}
		},
		exportPdf: async (id: string) => {
			pdfExports.push(id);
			return 'saved';
		},
		setWidget: async (content: FakeWidget | null) => {
			widgetWin.__widget = content ? JSON.parse(JSON.stringify(content)) : null;
		},
		onWidgetAction: (cb: (action: string) => void) => {
			widgetListeners.add(cb);
			return () => widgetListeners.delete(cb);
		},
		widgetLaunchAction: async () => {
			const action = widgetWin.__widgetLaunch ?? null;
			widgetWin.__widgetLaunch = null;
			return action;
		},
		saveFile: async (name: string, text: string, mime: string) => {
			savedFiles.push({ name, text, mime });
			// Specs set `__saveFileResult` to play another outcome (e.g. Android's 'saved-app').
			const w = window as unknown as { __saveFileResult?: 'saved' | 'saved-app' | 'downloaded' };
			return w.__saveFileResult ?? 'saved';
		},
		createFolder: async (name: string, parent = '') => {
			const rel = parent ? `${parent}/${name}` : name;
			folders.add(rel);
			return rel;
		},
		moveNote: async (id: string, to: string) => {
			const dest = /\.md$/.test(to) ? to : `${to}.md`;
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
			// The official extensions' folder: `window.__official` maps a file name to its text.
			if (req.url.startsWith('https://ext.example/')) {
				const files = (window as unknown as { __official?: Record<string, string> }).__official;
				const body = files?.[req.url.slice('https://ext.example/'.length)];
				return { status: body === undefined ? 404 : 200, headers: {}, body: body ?? '' };
			}
			return {
				status: 200,
				headers: {},
				body: req.url.endsWith('/models')
					? JSON.stringify({
							data: (req.url.startsWith('https://api.deepseek.com/')
								? ['deepseek-flash', 'deepseek-v4-pro', 'm']
								: ['big-pickle', 'gpt-5-nano', 'm']
							).map((id) => ({ id }))
						})
					: req.url === 'https://models.dev/api.json'
						? JSON.stringify({
								deepseek: {
									api: 'https://api.deepseek.com',
									models: {
										'deepseek-flash': { cost: { input: 0.28, output: 0.42 } },
										m: { cost: { input: 0.28, output: 0.42 } }
									}
								},
								// OpenCode serves this one over the Responses API only.
								opencode: {
									api: 'https://opencode.ai/inference/v1',
									npm: '@ai-sdk/openai-compatible',
									models: { 'gpt-5-nano': { provider: { npm: '@ai-sdk/openai' } } }
								}
							})
						: fakeModel(req.body ?? '{}')
			};
		},
		httpStream: async (
			_id: string,
			req: { url: string; headers?: Record<string, string>; body?: string },
			onChunk: (t: string) => void
		) => {
			(window as unknown as { __llm: (typeof req)[] }).__llm.push(req);
			maybeFail(req.body ?? '');
			// "hang?" never answers, and the abort is a no-op (like Android's buffered requests).
			if (req.body?.includes('hang?')) return new Promise<never>(() => {});
			if (refused(req.body ?? ''))
				return {
					status: 400,
					headers: {},
					body: JSON.stringify({
						error: { message: 'Input data may contain inappropriate content.' }
					})
				};
			const text = req.url.endsWith('/responses')
				? viaResponses(req.body ?? '{}')
				: fakeModel(req.body ?? '{}');
			for (let i = 0; i < text.length; i += 16) onChunk(text.slice(i, i + 16));
			return { status: 200, headers: {}, body: '' };
		},
		httpAbort: async () => {},
		getSecret: async (name: string) => secrets[name] ?? null,
		setSecret: async (name: string, value: string | null) => {
			if (value) secrets[name] = value;
			else delete secrets[name];
		},
		assetUrl: (path: string) => (path.includes('missing') ? 'data:image/png;base64,AA' : svg),
		saveAsset: async (path: string, data: Uint8Array) => {
			let p = path;
			for (let n = 2; p in assets; n++) p = path.replace(/(\.\w+)$/, ` ${n}$1`);
			assets[p] = data.length;
			return p;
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
		// Rewrites first, then the moves (notes and images), like the hosts.
		migrateStorage: async (plan: {
			moves: { from: string; to: string }[];
			rewrites: { id: string; text: string }[];
			skipped: string[];
		}) => {
			for (const r of plan.rewrites) files[r.id] = r.text;
			for (const m of plan.moves) {
				if (m.from in files) {
					files[m.to] = files[m.from];
					delete files[m.from];
				} else if (m.from in assets) {
					assets[m.to] = assets[m.from];
					delete assets[m.from];
				}
			}
			return { moved: plan.moves.length, rewritten: plan.rewrites.length, skipped: plan.skipped };
		},
		readMeta: async (rel: string) => {
			if (syncHarness.holdRead && rel.endsWith('.canvas')) {
				syncHarness.readStarted = true;
				await new Promise<void>((resolve) => (syncHarness.releaseRead = resolve));
			}
			if (syncHarness.failRead && rel.endsWith('.canvas')) throw new Error('EIO');
			return metaFiles[rel] ?? null;
		},
		writeMeta: async (rel: string, content: string) => {
			if (syncHarness.holdWrite && rel.endsWith('.canvas')) {
				syncHarness.writeStarted = true;
				await new Promise<void>((resolve) => (syncHarness.releaseWrite = resolve));
			}
			metaFiles[rel] = content;
			metaWrites.push(rel);
		},
		// Like the real ones: files, then sub-folders as `name/` (not recursive).
		listMeta: async (dir: string) => {
			const rest = Object.keys(metaFiles)
				.filter((k) => k.startsWith(`${dir}/`))
				.map((k) => k.slice(dir.length + 1));
			const files = rest.filter((r) => !r.includes('/'));
			const dirs = rest.filter((r) => r.includes('/')).map((r) => `${r.split('/')[0]}/`);
			return [...files, ...new Set(dirs)];
		},
		deleteMeta: async (rel: string) => {
			delete metaFiles[rel];
		},
		minimize: async () => {},
		maximize: async () => {},
		close: async () => {},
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
			for (const p of paths) {
				if (!(p in committed)) trashed.push(p);
				restore(p);
			}
			return { ok: true };
		},
		onLeave: (cb: () => Promise<void>) => {
			(window as unknown as { __leave: () => Promise<void> }).__leave = cb;
			return () => {};
		},
		onSyncConflict: noop,
		onSyncDone: (cb: () => void) => {
			syncDoneListeners.add(cb);
			return () => syncDoneListeners.delete(cb);
		},
		onNotesChanged: noop,
		// The app's own updates, only when a test sets `window.__update`.
		...((window as unknown as { __update?: object }).__update
			? {
					canUpdate: async () => true,
					checkUpdate: async () => fakeUpdate().check,
					installUpdate: async () => {
						fakeUpdate().installs = (fakeUpdate().installs ?? 0) + 1;
						return new Promise((resolve) => (fakeUpdate().finish = resolve));
					},
					onUpdateProgress: (cb: (done: number) => void) => {
						fakeUpdate().progress = cb;
						return () => {};
					}
				}
			: {}),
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
			if (typeof id !== 'string' || !EXT_ID_RE.test(id))
				throw new Error(`Invalid extension id: ${String(id)}`);
			syncFakeInstalled();
			const entry = extStore[id];
			if (!entry) return null;
			return JSON.parse(
				JSON.stringify({
					format: 'fr5a-extension',
					manifest: entry.manifest,
					files: entry.files
				})
			);
		},
		installExtension: async (pkg: unknown) => {
			const { manifest, files: cleanFiles } = validateExtPkg(pkg);
			revokeExtBlobs(manifest.id);
			const installedAt = Date.now();
			extStore[manifest.id] = { manifest, files: cleanFiles, installedAt };
			return { manifest, files: Object.keys(cleanFiles).sort(), installedAt };
		},
		removeExtension: async (id: string) => {
			if (typeof id !== 'string' || !EXT_ID_RE.test(id))
				throw new Error(`Invalid extension id: ${String(id)}`);
			revokeExtBlobs(id);
			delete extStore[id];
		},
		extensionFileUrl: async (id: string, file: string) => {
			if (typeof id !== 'string' || !EXT_ID_RE.test(id))
				throw new Error(`Invalid extension id: ${String(id)}`);
			if (typeof file !== 'string' || !isExtFile(file))
				throw new Error(`Invalid extension file: ${String(file)}`);
			const entry = extStore[id];
			if (!entry || !Object.prototype.hasOwnProperty.call(entry.files, file))
				throw new Error(`Extension file not found: ${id}/${file}`);
			const key = `${id}/${file}`;
			// Specs check which package files were asked for (lazy-loaded files stay unasked).
			const w = window as unknown as { __extFileLoads?: string[] };
			(w.__extFileLoads ??= []).push(key);
			const hit = extBlobs.get(key);
			if (hit) return hit;
			const url = URL.createObjectURL(new Blob([entry.files[file]], { type: 'text/javascript' }));
			extBlobs.set(key, url);
			return url;
		}
	};
}

// Playwright serializes init scripts: include the production detector in the page.
export const installFakeApi = `(${fakeApi.toString()})();`;
