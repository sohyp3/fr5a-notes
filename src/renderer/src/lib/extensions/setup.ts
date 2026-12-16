import { extensions, type AppExtension } from './registry';
import { agentFeed } from './agentFeed';
import { csvExtension, marpExtension } from '../office';

/**
 * Register trusted, bundled AppExtension objects here before App mounts.
 * Nothing is auto-loaded from notes, frontmatter, URLs, or local directories.
 */
// Paid modules (private fork only). In this repo the folder doesn't exist, so this is empty.
const pro = import.meta.glob<{ default: AppExtension }>('../../../../../pro/*/index.ts', {
	eager: true
});

export function setupExtensions(): void {
	// Bundled Labs office formats (each loads its heavy library only when opened).
	extensions.register(marpExtension);
	extensions.register(csvExtension);
	for (const mod of Object.values(pro)) extensions.register(mod.default);
	// e2e (Vite dev server only; dropped from builds): specs register test extensions & feed events.
	if (import.meta.env.DEV) {
		const win = window as {
			__fr5aTestExtensions?: AppExtension[];
			__fr5aAgentFeed?: typeof agentFeed;
		};
		win.__fr5aAgentFeed = agentFeed;
		for (const extension of win.__fr5aTestExtensions ?? []) extensions.register(extension);
	}
}
