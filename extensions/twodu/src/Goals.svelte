<script lang="ts">
	import type { Goal, GoalInput, TwoduStore } from './store.svelte';

	let { store }: { store: TwoduStore } = $props();

	/** A goal's id while it's edited, 'new' while one is added. */
	let editing = $state<string | null>(null);
	let form = $state<GoalInput>(blank());

	function blank(): GoalInput {
		return { name: '', description: '', importance: 5, weekly_target: 0, category: '' };
	}
	function edit(goal: Goal | null): void {
		editing = goal?.id ?? 'new';
		form = goal
			? {
					name: goal.name,
					description: goal.description ?? '',
					importance: goal.importance,
					weekly_target: goal.weekly_target ?? 0,
					category: goal.category ?? ''
				}
			: blank();
	}
	async function save(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		const id = editing === 'new' ? undefined : (editing ?? undefined);
		const input = {
			...form,
			importance: Number(form.importance) || 5,
			weekly_target: Number(form.weekly_target) || 0
		};
		if (await store.saveGoal(input, id)) editing = null;
	}

	const GROUPS = [
		{ status: 'active', label: 'Active' },
		{ status: 'paused', label: 'Paused' },
		{ status: 'done', label: 'Done' }
	] as const;
	const groups = $derived(
		GROUPS.map((g) => ({
			...g,
			goals: (store.goals ?? [])
				.filter((x) => x.status === g.status)
				.sort((a, b) => b.importance - a.importance || a.name.localeCompare(b.name))
		})).filter((g) => g.goals.length)
	);
	const categories = $derived([
		...new Set((store.goals ?? []).flatMap((g) => (g.category ? [g.category] : [])))
	]);

	function facts(g: Goal): string {
		const done = g.done_this_week ?? 0;
		return [
			g.weekly_target ? `${done} of ${g.weekly_target} this week` : done && `${done} this week`,
			g.open_tasks && `${g.open_tasks} open`,
			`importance ${g.importance}`,
			g.category
		]
			.filter(Boolean)
			.join(' · ');
	}
</script>

{#snippet editor()}
	<form onsubmit={save}>
		<label>Goal <input bind:value={form.name} maxlength="200" dir="auto" required /></label>
		<label>
			Why it matters (optional)
			<textarea bind:value={form.description} rows="2" maxlength="10000" dir="auto"></textarea>
		</label>
		<div class="pair">
			<label>
				Importance, 1 to 10
				<input type="number" min="1" max="10" bind:value={form.importance} />
			</label>
			<label>
				Tasks per week (0 = no target)
				<input type="number" min="0" max="100" bind:value={form.weekly_target} />
			</label>
		</div>
		{#if categories.length}
			<label>
				Category
				<select bind:value={form.category}>
					<option value="">None</option>
					{#each categories as c (c)}<option value={c}>{c}</option>{/each}
				</select>
			</label>
		{/if}
		<div class="row">
			<button class="btn primary" disabled={store.busy || !form.name.trim()}>
				{editing === 'new' ? 'Add goal' : 'Save'}
			</button>
			<button type="button" class="btn" onclick={() => (editing = null)}>Cancel</button>
		</div>
	</form>
{/snippet}

{#if editing === 'new'}
	{@render editor()}
{:else}
	<div><button class="btn primary" onclick={() => edit(null)}>New goal</button></div>
{/if}

{#if !store.goals}
	{#if !store.error}<p class="muted">Loading goals…</p>{/if}
{:else if !store.goals.length && editing !== 'new'}
	<p class="muted">No goals yet. Add one and link tasks to it in 2du.</p>
{/if}

{#each groups as group (group.status)}
	<section>
		<h3>{group.label}</h3>
		<ul class="list">
			{#each group.goals as goal (goal.id)}
				<li>
					{#if editing === goal.id}
						{@render editor()}
					{:else}
						<div class="name" dir="auto">{goal.name}</div>
						<div class="muted">{facts(goal)}</div>
						{#if goal.weekly_target && goal.status === 'active'}
							<progress
								max={goal.weekly_target}
								value={Math.min(goal.done_this_week ?? 0, goal.weekly_target)}
								aria-label="This week"
							></progress>
						{/if}
						<div class="row actions">
							<button class="link" onclick={() => edit(goal)}>Edit</button>
							{#if goal.status === 'active'}
								<button
									class="link"
									disabled={store.busy}
									onclick={() => store.setGoalStatus(goal, 'done')}>Done</button
								>
								<button
									class="link"
									disabled={store.busy}
									onclick={() => store.setGoalStatus(goal, 'paused')}>Pause</button
								>
							{:else}
								<button
									class="link"
									disabled={store.busy}
									onclick={() => store.setGoalStatus(goal, 'active')}>Make active</button
								>
							{/if}
							<button
								class="link danger"
								disabled={store.busy}
								onclick={() => store.deleteGoal(goal)}>Delete</button
							>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	</section>
{/each}

<style>
	.pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
		align-items: end;
	}
	.name {
		color: var(--text-strong);
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	progress {
		display: block;
		width: 100%;
		height: 6px;
		margin-top: 8px;
		border: 0;
		border-radius: 3px;
		overflow: hidden;
		appearance: none;
		background: var(--bg-active);
	}
	progress::-webkit-progress-bar {
		background: var(--bg-active);
	}
	progress::-webkit-progress-value {
		background: var(--accent);
	}
	.actions {
		margin: 4px 0 0 -4px;
	}
	.actions .link.danger.danger {
		color: var(--danger);
	}
</style>
