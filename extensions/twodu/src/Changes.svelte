<script lang="ts">
	import { ago, fieldLabel, isLong, kindOf, lineDiff, shownFields, valueText } from './diff';
	import type { TwoduStore } from './store.svelte';

	let { store }: { store: TwoduStore } = $props();
	/** '' shows everyone's. */
	let by = $state('');
	const people = $derived([...new Set((store.changes ?? []).map((c) => c.by))]);
	const shown = $derived((store.changes ?? []).filter((c) => !by || c.by === by));
	const who = (name: string) => (name === 'app' ? 'You' : name);
	const text = (v: unknown) => (typeof v === 'string' ? v : '');
</script>

{#if people.length > 1}
	<select bind:value={by} aria-label="Whose changes">
		<option value="">Everyone’s changes</option>
		{#each people as p (p)}<option value={p}>{who(p)}</option>{/each}
	</select>
{/if}

{#if !store.changes}
	{#if !store.error}<p class="muted">Loading changes…</p>{/if}
{:else if !shown.length}
	<p class="muted">Nothing changed yet. Edits by you and your agents show up here.</p>
{/if}

<ul class="list">
	{#each shown as change (change.id)}
		<li>
			<div class="head">
				<div class="what">
					<div class="name" dir="auto">{change.name}</div>
					<div class="muted">
						{kindOf(change.entity)}
						{change.action} by {change.by === 'app' ? 'you' : change.by}, {ago(change.at)}
					</div>
				</div>
				<button
					class="link"
					disabled={store.busy}
					aria-label="Undo: {change.name} {change.action}"
					onclick={() => store.undo(change)}>Undo</button
				>
			</div>
			{#each shownFields(change) as f (f.field)}
				<div class="field">
					<span class="muted">{fieldLabel(f.field)}</span>
					{#if isLong(f)}
						<div class="lines" dir="auto">
							{#each lineDiff(text(f.before), text(f.after)) as line, i (i)}
								<div class={line.kind}>
									<span aria-hidden="true"
										>{line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}</span
									>{line.text}
								</div>
							{/each}
						</div>
					{:else}
						<span class="values">
							{#if change.action !== 'created'}
								<del>{valueText(f.field, f.before, store.names)}</del>
							{/if}
							{#if change.action !== 'deleted'}
								<ins>{valueText(f.field, f.after, store.names)}</ins>
							{/if}
						</span>
					{/if}
				</div>
			{/each}
		</li>
	{/each}
</ul>

<style>
	.head {
		display: flex;
		align-items: flex-start;
		gap: 12px;
	}
	.what {
		flex: 1;
		min-width: 0;
	}
	.name {
		color: var(--text-strong);
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.field {
		margin-top: 8px;
		font-size: 13px;
		overflow-wrap: anywhere;
	}
	.values {
		margin-inline-start: 6px;
	}
	del,
	ins {
		padding: 1px 6px;
		border-radius: 4px;
		text-decoration: none;
	}
	del {
		background: var(--del-bg);
		color: var(--del-fg);
		text-decoration: line-through;
	}
	ins {
		background: var(--add-bg);
		color: var(--add-fg);
	}
	.lines {
		margin-top: 4px;
		border-radius: 6px;
		overflow: hidden;
		white-space: pre-wrap;
	}
	.lines > div {
		padding: 1px 8px;
	}
	.lines span {
		display: inline-block;
		width: 1.2em;
	}
	.lines .add {
		background: var(--add-bg);
		color: var(--add-fg);
	}
	.lines .del {
		background: var(--del-bg);
		color: var(--del-fg);
	}
	.lines .skip {
		color: var(--text-muted);
	}
</style>
