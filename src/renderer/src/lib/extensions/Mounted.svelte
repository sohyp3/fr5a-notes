<script lang="ts">
	import { untrack } from 'svelte';
	import type { MountFn } from './registry';

	let { mount }: { mount: MountFn } = $props();

	function attach(el: HTMLElement): () => void {
		const fn = mount;
		const destroy = untrack(() => fn(el));
		return () => {
			if (typeof destroy === 'function') destroy();
		};
	}
</script>

<div class="ext-mount" {@attach attach}></div>

<style>
	.ext-mount {
		display: flex;
		flex: 1;
		min-height: 0;
		min-width: 0;
	}
</style>
