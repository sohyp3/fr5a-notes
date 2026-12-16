import {
	callTool,
	checkConnection,
	KeyError,
	loadConnection,
	mcpUrl,
	saveConnection,
	type Connection
} from './client';
import type { Change } from './diff';
import type { ExtAgentEvent, ExtAgentInfo, ExtensionHost } from './host';

export interface Goal {
	id: string;
	name: string;
	description?: string;
	status: 'active' | 'paused' | 'done';
	importance: number;
	weekly_target: number | null;
	category: string | null;
	done_this_week?: number;
	open_tasks?: number;
}
export interface GoalInput {
	name: string;
	description: string;
	importance: number;
	/** 0: no target. */
	weekly_target: number;
	category: string;
}
export interface Task {
	id: string;
	name: string;
	when: string;
	minutes: number | null;
	status: string;
}
export interface Focus {
	active: boolean;
	task_id?: string;
	task?: string;
	ends_at?: string;
	minutes?: number;
}
export type Tab = 'goals' | 'focus' | 'changes' | 'agent';

const POLL_MS = 10_000;
const MAX_EVENTS = 30;
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export class TwoduStore {
	ready = $state(false);
	conn = $state.raw<Connection | null>(null);
	tab = $state<Tab>('goals');
	/** Why the last refresh failed; what was loaded before stays on screen. */
	error = $state<string | null>(null);
	busy = $state(false);
	goals = $state.raw<Goal[] | null>(null);
	tasks = $state.raw<Task[] | null>(null);
	changes = $state.raw<Change[] | null>(null);
	focus = $state.raw<Focus>({ active: false });
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced whole, never mutated
	names = $state.raw<Map<string, string>>(new Map());
	agents = $state.raw<ExtAgentInfo[]>([]);
	events = $state.raw<ExtAgentEvent[]>([]);
	now = $state(Date.now());

	readonly host: ExtensionHost;
	#offs: (() => void)[] = [];
	/** Bumped by every change and sign-out: an answer from before it is dropped. */
	#gen = 0;

	constructor(host: ExtensionHost) {
		this.host = host;
	}

	get canAsk(): boolean {
		return !!this.host.agents?.ask;
	}

	get left(): number {
		return this.focus.ends_at ? Date.parse(this.focus.ends_at) - this.now : 0;
	}

	start(): void {
		const feed = this.host.agents;
		if (feed) {
			this.agents = feed.list();
			this.events = this.#shown(feed.recentEvents());
			this.#offs.push(
				feed.onRoster((list) => (this.agents = list)),
				feed.onEvent((ev) => (this.events = this.#shown([...this.events, ev])))
			);
		}
		const second = setInterval(() => {
			if (this.focus.active) this.now = Date.now();
		}, 1000);
		const poll = setInterval(() => {
			if (document.visibilityState === 'visible') void this.refresh();
		}, POLL_MS);
		const shown = () => {
			if (document.visibilityState === 'visible') void this.refresh();
		};
		document.addEventListener('visibilitychange', shown);
		this.#offs.push(
			() => clearInterval(second),
			() => clearInterval(poll),
			() => document.removeEventListener('visibilitychange', shown)
		);
		void this.#open();
	}

	stop(): void {
		for (const off of this.#offs.splice(0)) off();
	}

	#shown(events: ExtAgentEvent[]): ExtAgentEvent[] {
		return events.filter((e) => e.kind !== 'text.delta').slice(-MAX_EVENTS);
	}

	async #open(): Promise<void> {
		try {
			this.conn = await loadConnection(this.host);
		} catch (err) {
			this.error = message(err);
		}
		this.ready = true;
		await this.refresh();
	}

	async connect(address: string, key: string): Promise<void> {
		const conn = { url: mcpUrl(address), key: key.trim() };
		await checkConnection(this.host, conn);
		await saveConnection(this.host, conn);
		this.conn = conn;
		await this.refresh();
	}

	async disconnect(): Promise<void> {
		await saveConnection(this.host, null);
		this.#gen++;
		this.conn = null;
		this.goals = this.tasks = this.changes = null;
		this.focus = { active: false };
		this.error = null;
	}

	show(tab: Tab): void {
		this.tab = tab;
		void this.refresh();
	}

	#call<T>(name: string, args: object = {}): Promise<T> {
		if (!this.conn) throw new Error('Connect 2du first.');
		return callTool<T>(this.host, this.conn, name, args);
	}

	/** The timer, and what the open tab shows. */
	async refresh(): Promise<void> {
		if (!this.conn || this.busy) return;
		const gen = this.#gen;
		const tab = this.tab;
		try {
			const [focus, goals, changes, agenda, calendars] = await Promise.all([
				this.#call<Focus>('get_focus'),
				tab === 'goals' || tab === 'changes' ? this.#call<Goal[]>('list_goals') : null,
				tab === 'changes' ? this.#call<Change[]>('list_changes', { limit: 60 }) : null,
				tab === 'focus' ? this.#call<{ items: (Task & { kind: string })[] }>('get_agenda') : null,
				tab === 'changes' ? this.#call<{ id: string; name: string }[]>('list_calendars') : null
			]);
			if (gen !== this.#gen) return;
			this.now = Date.now();
			this.focus = focus;
			if (goals) this.goals = goals;
			if (changes) this.changes = changes;
			if (agenda)
				this.tasks = agenda.items.filter(
					(t) => t.kind === 'task' && ['pending', 'in_progress'].includes(t.status)
				);
			if (calendars && goals)
				// eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced whole, never mutated
				this.names = new Map([...goals, ...calendars].map((x) => [x.id, x.name]));
			this.error = null;
		} catch (err) {
			if (gen !== this.#gen) return;
			this.error = message(err);
			if (err instanceof KeyError) this.goals = this.tasks = this.changes = null;
		}
	}

	/** One change in 2du, then fresh data. False when it failed (the user is told why). */
	async #change(name: string, args: object, done?: string): Promise<boolean> {
		if (this.busy) return false;
		this.busy = true;
		this.#gen++;
		let ok = false;
		try {
			await this.#call(name, args);
			ok = true;
			if (done) this.host.ui.notify('ok', done);
		} catch (err) {
			this.host.ui.notify('error', message(err));
		} finally {
			this.busy = false;
		}
		await this.refresh();
		return ok;
	}

	saveGoal(input: GoalInput, id?: string): Promise<boolean> {
		const args = { ...input, name: input.name.trim(), category: input.category.trim() };
		return id
			? this.#change('update_goal', { id, ...args })
			: this.#change('add_goal', args, 'Goal added');
	}
	setGoalStatus(goal: Goal, status: Goal['status']): Promise<boolean> {
		return this.#change('update_goal', { id: goal.id, status });
	}
	async deleteGoal(goal: Goal): Promise<boolean> {
		const sure = await this.host.ui.confirm({
			title: `Delete “${goal.name}”?`,
			message: 'Its tasks are kept. You can undo this under Changes.',
			confirm: 'Delete',
			danger: true
		});
		return sure && this.#change('delete_goal', { id: goal.id });
	}

	startFocus(id: string, minutes?: number): Promise<boolean> {
		return this.#change('start_focus', { task_id: id, ...(minutes ? { minutes } : {}) });
	}
	adjustFocus(minutes: number): Promise<boolean> {
		return this.#change('adjust_focus', { minutes });
	}
	stopFocus(done: boolean): Promise<boolean> {
		return this.#change('stop_focus', { done }, done ? 'Task done' : undefined);
	}
	addTask(name: string): Promise<boolean> {
		return this.#change('add_task', { name });
	}
	/** Starts the timer on whatever 2du suggests. */
	async pick(minutes?: number): Promise<void> {
		try {
			const { choice } = await this.#call<{
				choice: { kind: 'todo' | 'goal'; id: string; name: string } | null;
			}>('pick_task', minutes ? { minutes } : {});
			if (!choice) this.host.ui.notify('ok', 'Nothing is waiting for you.');
			else if (choice.kind === 'todo') await this.startFocus(choice.id, minutes);
			else this.host.ui.notify('ok', `Work on your goal “${choice.name}”: add a task for it.`);
		} catch (err) {
			this.host.ui.notify('error', message(err));
		}
	}

	undo(change: Change): Promise<boolean> {
		return this.#change('undo_change', { id: change.id }, 'Undone');
	}

	async ask(text: string, agentId?: string): Promise<boolean> {
		const sent = (await this.host.agents?.ask?.(text, agentId)) ?? false;
		// The chat is in front now; 2du stays beside it where there's room.
		if (sent && this.host.ui.layout() === 'desktop') this.host.ui.openSidePanel?.('home');
		else if (!sent)
			this.host.ui.notify('error', 'Not sent. Your agent is busy, or no AI is set up yet.');
		return sent;
	}
}
