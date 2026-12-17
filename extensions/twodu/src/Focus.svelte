<script lang="ts">
	import { clock } from './diff';
	import type { TwoduStore } from './store.svelte';

	let { store }: { store: TwoduStore } = $props();
	/** 0: the time the task needs, else 25 minutes. */
	let minutes = $state(0);
	let name = $state('');

	const total = $derived((store.focus.minutes ?? 0) * 60_000);
	const progress = $derived(total ? Math.min(1, Math.max(0, 1 - store.left / total)) : 0);

	async function add(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		if (name.trim() && (await store.addTask(name.trim()))) name = '';
	}
</script>

{#if store.focus.active}
	<section class="timer">
		<div class="task" dir="auto">{store.focus.task}</div>
		<div class="clock" role="timer">{clock(store.left)}</div>
		<progress max="1" value={progress} aria-label="Time used"></progress>
		{#if store.left <= 0}<p class="muted" role="status">Time is up</p>{/if}
		<div class="row">
			<button class="btn" disabled={store.busy} onclick={() => store.adjustFocus(-5)}>−5 min</button
			>
			<button class="btn" disabled={store.busy} onclick={() => store.adjustFocus(5)}>+5 min</button>
		</div>
		<div class="row">
			<button class="btn" disabled={store.busy} onclick={() => store.stopFocus(false)}>Stop</button>
			<button class="btn primary" disabled={store.busy} onclick={() => store.stopFocus(true)}>
				Task done
			</button>
		</div>
		<p class="muted">The same timer runs on your phone and in the 2du web app.</p>
	</section>
{:else}
	<div class="row">
		<select bind:value={minutes} aria-label="Session length">
			<option value={0}>As long as the task needs</option>
			{#each [15, 25, 45, 60, 90] as m (m)}<option value={m}>{m} minutes</option>{/each}
		</select>
		<button
			class="btn primary"
			disabled={store.busy}
			onclick={() => store.pick(minutes || undefined)}>Pick one for me</button
		>
	</div>
{/if}

<section>
	<h3>Today</h3>
	{#if store.tasks?.length}
		<ul class="list">
			{#each store.tasks as task (task.id)}
				<li class="item">
					<div class="what">
						<div dir="auto">{task.name}</div>
						<div class="muted">
							{task.when.slice(11)}{task.minutes ? ` · ${task.minutes} min` : ''}
						</div>
					</div>
					{#if store.focus.task_id === task.id}
						<span class="muted">Running</span>
					{:else}
						<button
							class="btn"
							disabled={store.busy}
							aria-label="Focus on {task.name}"
							onclick={() => store.startFocus(task.id, minutes || undefined)}>Focus</button
						>
					{/if}
				</li>
			{/each}
		</ul>
	{:else if store.tasks}
		<p class="muted">Nothing left for today.</p>
	{:else if !store.error}
		<p class="muted">Loading today’s tasks…</p>
	{/if}
</section>
<form class="add" onsubmit={add}>
	<input
		bind:value={name}
		maxlength="500"
		dir="auto"
		placeholder="Add a task"
		aria-label="New task"
	/>
	<button class="btn" disabled={store.busy || !name.trim()}>Add</button>
</form>

<style>
	.timer {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 14px;
		padding: 16px 0;
		text-align: center;
	}
	.timer .row {
		justify-content: center;
	}
	.task {
		color: var(--text-strong);
		font-size: 16px;
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.clock {
		color: var(--text-strong);
		font-size: 56px;
		font-weight: 700;
		line-height: 1.1;
		font-variant-numeric: tabular-nums;
	}
	progress {
		width: min(100%, 280px);
		height: 8px;
		border: 0;
		border-radius: 4px;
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
	select {
		flex: 1;
		min-width: 160px;
	}
	.item {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.what {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	form.add {
		flex-direction: row;
	}
</style>
