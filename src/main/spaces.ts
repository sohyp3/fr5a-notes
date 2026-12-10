import { realpathSync } from 'node:fs';
import path from 'node:path';

/**
 * Spaces (docs/extensions.md → Spaces): separate notes folders, state and secrets on one
 * computer. Plain logic over the electron-store object; `index.ts` opens and closes folders.
 * The default space (`null`) keeps the store's top-level keys.
 */

/** What an unopened space looks like in the store. */
interface SpaceEntry {
	/** Its notes folder; none until one is picked. */
	workspace?: string;
	/** Renderer state (`StateKey`s). */
	state?: Record<string, unknown>;
}

/** The parts of the store this file reads and writes; the other top-level keys are state. */
export interface SpacesSchema {
	workspace?: string;
	/** The open space's id; none = the default one. */
	space?: string;
	spaces?: Record<string, SpaceEntry>;
	/** Encrypted secrets; a space's own are named `@<id>:<name>`. */
	secrets?: Record<string, string>;
	/** Names in `secrets` that belong to the device rather than to the default space. */
	deviceSecrets?: string[];
}

/** electron-store, whose `store` reads and replaces everything in one write. */
interface Store {
	store: SpacesSchema;
}

const SPACE_ID_RE = /^[a-z0-9]{1,64}$/;
/** Kept once per device, whichever space is open. */
const SHARED_STATE = ['theme'];

export const FOLDER_TAKEN =
	'Another account on this computer uses this folder. Pick a different one.';

const mark = (id: string | null) => (id === null ? '' : `@${id}:`);

function checkId(id: unknown): asserts id is string {
	if (typeof id !== 'string' || !SPACE_ID_RE.test(id))
		throw new Error(`Invalid space id: ${String(id)}`);
}

/** The folder behind symlinks, or the path itself when it isn't there. */
function real(dir: string): string {
	try {
		return realpathSync.native(dir);
	} catch {
		return path.resolve(dir);
	}
}

/** Is `a` the folder `b`, or inside it? */
function within(a: string, b: string): boolean {
	const rel = path.relative(b, a);
	return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** `stateKeys`: the top-level keys that are the default space's state. */
export function createSpaces(store: Store, stateKeys: Iterable<string>) {
	const movable = [...stateKeys].filter((k) => !SHARED_STATE.includes(k));

	const entry = (data: SpacesSchema, id: string): SpaceEntry | undefined =>
		Object.hasOwn(data.spaces ?? {}, id) ? data.spaces![id] : undefined;

	function current(): string | null {
		const id = store.store.space;
		return typeof id === 'string' && SPACE_ID_RE.test(id) ? id : null;
	}

	/** Change the open space's entry (made when it's missing). */
	function update(id: string, change: Partial<SpaceEntry>): void {
		const data = store.store;
		store.store = {
			...data,
			spaces: { ...data.spaces, [id]: { ...entry(data, id), ...change } }
		};
	}

	function setTop(key: string, value: unknown): void {
		const data = { ...store.store } as Record<string, unknown>;
		if (value === null || value === undefined) delete data[key];
		else data[key] = value;
		store.store = data;
	}

	/** The default space's data, moved into a new space. One write: it happens or it doesn't. */
	function adoptInto(id: string, data: SpacesSchema): SpacesSchema {
		const rest = { ...data } as Record<string, unknown> & SpacesSchema;
		const state: Record<string, unknown> = {};
		for (const key of movable) {
			if (rest[key] !== undefined) state[key] = rest[key];
			delete rest[key];
		}
		const workspace = rest.workspace;
		delete rest.workspace;
		const device = data.deviceSecrets ?? [];
		const secrets = Object.entries(data.secrets ?? {}).map(([name, value]) =>
			name.startsWith('@') || device.includes(name) ? [name, value] : [mark(id) + name, value]
		);
		if (secrets.length) rest.secrets = Object.fromEntries(secrets);
		return {
			...rest,
			spaces: { ...data.spaces, [id]: { ...(workspace ? { workspace } : {}), state } }
		};
	}

	return {
		current,

		/** May `id` be opened? Throws for an id that isn't one. */
		check(id: string | null): void {
			if (id !== null) checkId(id);
		},

		/** Make `id` the open space, creating it on first use. */
		open(id: string | null, adopt = false): void {
			if (id !== null) checkId(id);
			let data = store.store;
			if (id === null) {
				data = { ...data };
				delete data.space;
			} else {
				if (!entry(data, id))
					data = adopt
						? adoptInto(id, data)
						: { ...data, spaces: { ...data.spaces, [id]: { state: {} } } };
				data = { ...data, space: id };
			}
			store.store = data;
		},

		/** Forget a space's folder, state and secrets. The folder itself stays on disk. */
		remove(id: string): void {
			checkId(id);
			if (id === current()) throw new Error('The open space can’t be removed.');
			const data = store.store;
			const spaces = { ...data.spaces };
			delete spaces[id];
			const secrets = Object.entries(data.secrets ?? {}).filter(([n]) => !n.startsWith(mark(id)));
			store.store = { ...data, spaces, secrets: Object.fromEntries(secrets) };
		},

		/** The open space's notes folder. */
		workspace(): string | undefined {
			const id = current();
			return id === null ? store.store.workspace : entry(store.store, id)?.workspace;
		},

		setWorkspace(root: string): void {
			const id = current();
			if (id === null) setTop('workspace', root);
			else update(id, { workspace: root });
		},

		/** Does another space keep its notes in `root`, above it or below it? */
		taken(root: string): boolean {
			const data = store.store;
			const open = current();
			const others = Object.entries(data.spaces ?? {})
				.filter(([id]) => id !== open)
				.map(([, s]) => s.workspace);
			if (open !== null) others.push(data.workspace);
			const dir = real(root);
			return others.some((w) => w && (within(dir, real(w)) || within(real(w), dir)));
		},

		getState(key: string): unknown {
			const id = current();
			if (id === null || SHARED_STATE.includes(key))
				return (store.store as Record<string, unknown>)[key] ?? null;
			return entry(store.store, id)?.state?.[key] ?? null;
		},

		setState(key: string, value: unknown): void {
			const id = current();
			if (id === null || SHARED_STATE.includes(key)) return setTop(key, value);
			const state = { ...entry(store.store, id)?.state };
			if (value === null || value === undefined) delete state[key];
			else state[key] = value;
			update(id, { state });
		},

		/** The name a secret is stored under: the open space's own, or the device's. */
		secretName(name: string, device = false): string {
			// `@` would reach into another space.
			if (name.includes('@')) throw new Error('Invalid secret name');
			return (device ? '' : mark(current())) + name;
		},

		/** A device secret shares its plain name with the default space: adoption must skip it. */
		markDevice(name: string, on: boolean): void {
			const data = store.store;
			const names = data.deviceSecrets ?? [];
			if (names.includes(name) === on) return;
			store.store = {
				...data,
				deviceSecrets: on ? [...names, name] : names.filter((n) => n !== name)
			};
		}
	};
}
