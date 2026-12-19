/** Git work runs one operation at a time, on every host. */
export function createLock() {
	let taken = false;
	return {
		get taken() {
			return taken;
		},
		/** Take it, waiting at most `ms` for whoever has it; false when they still do. */
		async take(ms = Infinity): Promise<boolean> {
			const until = Date.now() + ms;
			while (taken) {
				if (Date.now() >= until) return false;
				await new Promise((r) => setTimeout(r, 50));
			}
			return (taken = true);
		},
		release(): void {
			taken = false;
		}
	};
}

/** What the user asks for waits this long for a background sync to finish. */
export const LOCK_WAIT = 10_000;
