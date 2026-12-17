/** 2du for fr5a's on-device AI. Reads run on their own; each change waits for the user's Apply.
 *  (The fr5a cloud agent connects to 2du under Apps instead.) */
import { callTool, loadConnection, type Connection } from './client';
import type { ExtensionHost, ExtToolDef } from './host';

export const READS = [
	'get_agenda',
	'list_tasks',
	'list_goals',
	'list_calendars',
	'get_focus',
	'list_changes',
	'pick_task'
];
export const CHANGES: Record<string, string> = {
	add_task: 'Add a task',
	update_task: 'Change a task',
	complete_task: 'Complete a task',
	add_goal: 'Add a goal',
	update_goal: 'Change a goal',
	start_focus: 'Start the focus timer',
	adjust_focus: 'Change the focus timer',
	stop_focus: 'End the focus timer',
	undo_change: 'Undo a change'
};
const MAX_ANSWER = 20_000;

async function connected(host: ExtensionHost): Promise<Connection> {
	const conn = await loadConnection(host);
	if (!conn) throw new Error('2du isn’t connected. Ask the user to open 2du in fr5a and connect.');
	return conn;
}

const argsOf = (value: unknown): Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};

const answer = (value: unknown): string => JSON.stringify(value).slice(0, MAX_ANSWER);

/** The record a change is about, so its approval can show the current values. */
async function current(host: ExtensionHost, conn: Connection, action: string, id: unknown) {
	const list =
		action === 'update_goal'
			? 'list_goals'
			: action === 'update_task' || action === 'complete_task'
				? 'list_tasks'
				: null;
	if (!list || typeof id !== 'string') return null;
	const rows = await callTool<Record<string, unknown>[]>(host, conn, list);
	return rows.find((r) => r.id === id) ?? null;
}

export const tools: ExtToolDef[] = [
	{
		name: 'twodu_read',
		access: 'read',
		description:
			'Look something up in 2du, the user’s tasks, goals and focus timer. get_agenda {date?, days?}; list_tasks {date?, days?, status?, query?}; list_goals; list_calendars; get_focus; list_changes {limit?, entity?}; pick_task {minutes?}. Dates are YYYY-MM-DD in local time.',
		parameters: {
			type: 'object',
			required: ['what'],
			properties: {
				what: { type: 'string', enum: READS },
				args: { type: 'object', description: 'Its options, if any' }
			}
		},
		async run(args, _ctx, host) {
			const what = String(args.what);
			if (!READS.includes(what))
				return `Unknown lookup "${what}". Use one of: ${READS.join(', ')}.`;
			return answer(await callTool(host, await connected(host), what, argsOf(args.args)));
		}
	},
	{
		name: 'twodu_change',
		description:
			'Propose one change in 2du; the user approves it first. add_task {name, when?, minutes?, priority?, notes?, goal?}; update_task {id, and what changes, status?}; complete_task {id}; add_goal {name, importance? 1-10, weekly_target?, description?, category?}; update_goal {id, and what changes, status? active|paused|done}; start_focus {task_id, minutes?}; adjust_focus {minutes}; stop_focus {done?}; undo_change {id}. when is "YYYY-MM-DD HH:mm" local time. Look ids up with twodu_read.',
		parameters: {
			type: 'object',
			required: ['action'],
			properties: {
				action: { type: 'string', enum: Object.keys(CHANGES) },
				args: { type: 'object' }
			}
		},
		async run(args, ctx, host) {
			const action = String(args.action);
			const title = Object.prototype.hasOwnProperty.call(CHANGES, action) && CHANGES[action];
			if (!title)
				return `Unknown change "${action}". Use one of: ${Object.keys(CHANGES).join(', ')}.`;
			const input = argsOf(args.args);
			const conn = await connected(host);
			const now = await current(host, conn, action, input.id);
			const shown = Object.entries(input).filter(([k]) => k !== 'id' && k !== 'task_id');
			return ctx.propose({
				label: `2du · ${title}`,
				summary: [
					...(now ? [String(now.name)] : []),
					...shown.map(([k, v]) => `${k.replace(/_/g, ' ')}: ${String(v)}`)
				],
				before: now ? shown.map(([k]) => `${k}: ${String(now[k] ?? '')}`).join('\n') : '',
				after: shown.map(([k, v]) => `${k}: ${String(v)}`).join('\n'),
				apply: async () => answer(await callTool(host, conn, action, input))
			});
		}
	}
];
