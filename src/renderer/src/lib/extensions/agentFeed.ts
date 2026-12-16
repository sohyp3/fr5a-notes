import type { ExtAgentEvent, ExtAgentInfo } from '../../../../shared/extApi';

const MAX_RECENT_EVENTS = 80;

/**
 * Live host-wide pub/sub feed of AI agents and their activity events.
 * Both the built-in local AI harness and bundled extensions (e.g. cloud agent runtimes)
 * publish here; installed extensions observe it read-only through `host.agents`.
 */
export class AgentFeed {
	private rosters = new Map<string, ExtAgentInfo[]>();
	private rosterListeners = new Set<(agents: ExtAgentInfo[]) => void>();
	private eventListeners = new Set<(event: ExtAgentEvent) => void>();
	private recent: ExtAgentEvent[] = [];

	/** Replace the agent roster published by a runtime source (e.g. `'local'`, `'cloud'`). */
	setRoster(source: string, agents: readonly ExtAgentInfo[]): void {
		if (agents.length === 0) this.rosters.delete(source);
		else
			this.rosters.set(
				source,
				agents.map((a) => ({ ...a }))
			);
		const snap = this.list();
		for (const cb of [...this.rosterListeners]) {
			try {
				cb(snap);
			} catch {
				/* isolate subscriber errors */
			}
		}
	}

	/** Remove a source's agents from the roster (e.g. on sign-out or cleanup). */
	clearRoster(source: string): void {
		if (!this.rosters.has(source)) return;
		this.rosters.delete(source);
		const snap = this.list();
		for (const cb of [...this.rosterListeners]) {
			try {
				cb(snap);
			} catch {
				/* isolate subscriber errors */
			}
		}
	}

	/** Broadcast one live agent activity event to all observers. */
	emit(event: ExtAgentEvent): void {
		const copy: ExtAgentEvent = { ...event, at: event.at || Date.now() };
		this.recent.push(copy);
		if (this.recent.length > MAX_RECENT_EVENTS) {
			this.recent.splice(0, this.recent.length - MAX_RECENT_EVENTS);
		}
		for (const cb of [...this.eventListeners]) {
			try {
				cb(copy);
			} catch {
				/* isolate subscriber errors */
			}
		}
	}

	/** Current snapshot of all known agents across active sources (cloud first, then local). */
	list(): ExtAgentInfo[] {
		const out: ExtAgentInfo[] = [];
		const seen = new Set<string>();
		// Cloud agents take precedence over local ones if ids collide.
		const keys = [...this.rosters.keys()].sort((a, b) =>
			a === 'cloud' ? -1 : b === 'cloud' ? 1 : a.localeCompare(b)
		);
		for (const key of keys) {
			for (const agent of this.rosters.get(key) ?? []) {
				const dedupKey = `${agent.source}:${agent.id}`;
				if (seen.has(dedupKey)) continue;
				seen.add(dedupKey);
				out.push({ ...agent });
			}
		}
		return out;
	}

	/** Recent events ring buffer (oldest first) so newly mounted observers see ongoing work. */
	recentEvents(): ExtAgentEvent[] {
		return this.recent.map((e) => ({ ...e }));
	}

	/** Subscribe to roster changes; returns unsubscribe. */
	onRoster(cb: (agents: ExtAgentInfo[]) => void): () => void {
		this.rosterListeners.add(cb);
		return () => {
			this.rosterListeners.delete(cb);
		};
	}

	/** Subscribe to live agent activity events; returns unsubscribe. */
	onEvent(cb: (event: ExtAgentEvent) => void): () => void {
		this.eventListeners.add(cb);
		return () => {
			this.eventListeners.delete(cb);
		};
	}

	/** Reset all rosters and history (for tests). */
	reset(): void {
		this.rosters.clear();
		this.recent = [];
	}
}

export const agentFeed = new AgentFeed();
