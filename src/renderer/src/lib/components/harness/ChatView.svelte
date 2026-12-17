<script lang="ts">
	import { untrack } from 'svelte';
	import type { ToolView } from '../../harness/tools';
	import { getAppState } from '../../stores/app.svelte';

	/** What an extension tool drew in the chat, drawn by that extension (when it's loaded). */
	let { view }: { view: ToolView } = $props();

	const app = getAppState();
	const mount = $derived(app.chatView(view.kind));
	let failed = $state(false);

	function attach(el: HTMLElement): () => void {
		const fn = mount;
		const data = view.data;
		if (!fn) return () => {};
		let destroy: (() => void) | undefined;
		try {
			destroy = untrack(() => fn(el, data));
		} catch (err) {
			console.error('Chat view failed', err);
			failed = true;
		}
		return () => {
			try {
				destroy?.();
			} catch {
				/* isolate extension teardown errors */
			}
		};
	}
</script>

{#if mount && !failed}
	{#key mount}
		<div class="chat-view" data-kind={view.kind} {@attach attach}></div>
	{/key}
{/if}

<style>
	.chat-view {
		padding: 4px 8px 10px;
		min-width: 0;
		overflow-x: auto;
		font-size: 13px;
		color: var(--text);
	}
</style>
