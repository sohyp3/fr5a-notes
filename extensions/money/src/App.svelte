<script lang="ts">
	import Wallet from '@lucide/svelte/icons/wallet';
	import type { ExtensionHost } from './host';

	let { host }: { host: ExtensionHost } = $props();
	const bookCount: number = 0;
</script>

<main class="money" data-ext={host.extId}>
	<section class="card" aria-labelledby="money-heading">
		<div class="badge" aria-hidden="true">
			<Wallet size={22} strokeWidth={1.75} />
		</div>
		<h1 id="money-heading">Money</h1>
		<p class="status">Ready · {bookCount} {bookCount === 1 ? 'book' : 'books'}</p>
	</section>
</main>

<style>
	.money {
		flex: 1;
		min-width: 0;
		min-height: 0;
		display: grid;
		place-items: center;
		padding: 24px 16px calc(24px + env(safe-area-inset-bottom, 0px));
		background: var(--bg-primary);
		color: var(--text-main);
	}
	.card {
		width: min(420px, 100%);
		padding: 28px 24px;
		border-radius: var(--dialog-radius, 14px);
		background: var(--bg-secondary);
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: 8px;
	}
	.badge {
		width: 44px;
		height: 44px;
		display: grid;
		place-items: center;
		border-radius: 12px;
		background: var(--accent-soft, var(--bg-primary));
		color: var(--accent-ink, var(--accent));
		margin-bottom: 4px;
	}
	h1 {
		margin: 0;
		font-size: 20px;
		font-weight: 700;
		color: var(--text-strong, var(--text-main));
	}
	.status {
		margin: 0;
		font-size: 13.5px;
		color: var(--text-muted, var(--text-main));
		font-variant-numeric: tabular-nums;
	}
</style>
