<script lang="ts">
	import { ago } from './diff';
	import type { ExtAgentEvent } from './host';
	import type { TwoduStore } from './store.svelte';

	let { store }: { store: TwoduStore } = $props();
	let text = $state('');
	/** Who gets the message; '' is whoever the open chat is with. */
	let to = $state('');
	let sending = $state(false);

	const IDEAS = [
		'Plan my day from my 2du tasks and goals',
		'Which of my 2du goals am I behind on this week?',
		'Start a focus session on the most important 2du task'
	];
	const cloud = $derived(store.agents.filter((a) => a.source === 'cloud'));
	const recent = $derived([...store.events].reverse().slice(0, 12));

	function line(e: ExtAgentEvent): string {
		const tool = e.tool?.replace(/_/g, ' ') ?? 'a tool';
		switch (e.kind) {
			case 'run.started':
				return e.text ? `started: ${e.text}` : 'started';
			case 'run.finished':
				return e.status && !['done', 'ok', 'completed'].includes(e.status)
					? `stopped (${e.status})`
					: 'finished';
			case 'tool.started':
				return `is using ${tool}`;
			case 'tool.finished':
				return `used ${tool}`;
			case 'tool.error':
				return `had a problem with ${tool}`;
			case 'spawn.started':
				return `asked ${e.childAgentId ?? 'a helper'} for help`;
			case 'spawn.finished':
				return 'got an answer from a helper';
			case 'approval.requested':
				return `is waiting for your OK to use ${tool}`;
			case 'approval.decided':
				return 'got your decision';
			case 'question.asked':
				return e.text ? `asks: ${e.text}` : 'has a question';
			case 'question.answered':
				return 'got your answer';
			default:
				return e.text ?? 'is working';
		}
	}

	async function send(message: string): Promise<void> {
		if (!message.trim() || sending) return;
		sending = true;
		try {
			if ((await store.ask(message, to || undefined)) && message === text) text = '';
		} finally {
			sending = false;
		}
	}
</script>

{#if store.canAsk}
	<form
		onsubmit={(e) => {
			e.preventDefault();
			void send(text);
		}}
	>
		{#if cloud.length > 1}
			<label>
				To
				<select bind:value={to}>
					<option value="">The open chat</option>
					{#each cloud as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
				</select>
			</label>
		{/if}
		<textarea
			bind:value={text}
			rows="3"
			dir="auto"
			placeholder="Message your agent"
			aria-label="Message your agent"
			onkeydown={(e) => {
				if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !store.host.ui.touch()) {
					e.preventDefault();
					void send(text);
				}
			}}></textarea>
		<div><button class="btn primary" disabled={sending || !text.trim()}>Send</button></div>
	</form>
	<ul class="list">
		{#each IDEAS as idea (idea)}
			<li><button class="link" disabled={sending} onclick={() => send(idea)}>{idea}</button></li>
		{/each}
	</ul>
	{#if cloud.length}
		<p class="muted">
			For your fr5a agent to use 2du, connect it under Apps too, with the same address and key.
		</p>
	{/if}
{:else}
	<p class="muted">Update fr5a to message your agent from here.</p>
{/if}

<section>
	<h3>Your agents</h3>
	{#if store.agents.length}
		<ul class="list">
			{#each store.agents as a (`${a.source}:${a.id}`)}
				<li>
					<div class="name" dir="auto">{a.name}</div>
					{#if a.role}<div class="muted" dir="auto">{a.role}</div>{/if}
				</li>
			{/each}
		</ul>
	{:else}
		<p class="muted">No agent yet. Sign in to fr5a, or set up an AI under Settings → Chat & AI.</p>
	{/if}
</section>

{#if recent.length}
	<section>
		<h3>Lately</h3>
		<ul class="list">
			{#each recent as e, i (`${e.runId}:${e.kind}:${e.at}:${i}`)}
				<li class="event">
					<span dir="auto"><b>{e.agentName ?? e.agentId}</b> {line(e)}</span>
					<span class="muted">{ago(new Date(e.at).toISOString())}</span>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<style>
	.name {
		color: var(--text-strong);
		font-weight: 600;
	}
	.list .link {
		text-align: start;
	}
	.event {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		font-size: 13px;
		overflow-wrap: anywhere;
	}
	.event .muted {
		flex: none;
	}
</style>
