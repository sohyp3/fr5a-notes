/** The web app opens without a connection, and the browser keeps the notes (see `sw.js`). */
export function keepOffline(): void {
	if (import.meta.env.VITE_FR5A_WEB !== '1' || !import.meta.env.PROD) return;
	// Absent outside secure contexts.
	if (!navigator.serviceWorker) return;
	navigator.serviceWorker
		.register('./sw.js')
		.catch((err) => console.warn('[offline] the app won’t open without a connection', err));
	// Else a browser short of space may drop the notes. It decides by itself or asks once.
	void navigator.storage?.persist?.().catch(() => {});
}
