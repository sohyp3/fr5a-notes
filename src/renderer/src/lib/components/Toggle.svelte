<script lang="ts">
	let { on, label, onflip }: { on: boolean; label: string; onflip(): void } = $props();
</script>

<button
	class={['toggle', { on }]}
	role="switch"
	aria-checked={on}
	aria-label={label}
	onclick={onflip}
>
	<span class="knob"></span>
</button>

<style>
	.toggle {
		flex: 0 0 auto;
		width: 42px;
		height: 24px;
		border-radius: 999px;
		background: var(--bg-active);
		position: relative;
		transition: background var(--dur-pane) ease;
	}
	.toggle.on {
		background: var(--accent);
	}
	.toggle:focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 2px;
	}
	@media (hover: hover) {
		.toggle:hover {
			filter: brightness(0.97);
		}
	}
	.toggle:active {
		filter: brightness(0.95);
	}
	.knob {
		position: absolute;
		top: 3px;
		left: 3px;
		width: 18px;
		height: 18px;
		border-radius: 50%;
		background: #fff;
		box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
		transition: transform var(--dur-pop) var(--ease-out);
	}
	.toggle.on .knob {
		transform: translateX(18px);
	}
	:global(html[data-touch]) .toggle {
		width: 50px;
		height: 30px;
	}
	:global(html[data-touch]) .knob {
		width: 24px;
		height: 24px;
	}
	:global(html[data-touch]) .toggle.on .knob {
		transform: translateX(20px);
	}
</style>
