import { extensions, type AppExtension } from './registry';

/**
 * Register trusted, bundled AppExtension objects here before App mounts.
 * Nothing is auto-loaded from notes, frontmatter, URLs, or local directories.
 */
// Paid modules (private fork only). In this repo the folder doesn't exist, so this is empty.
const pro = import.meta.glob<{ default: AppExtension }>('../../../../../pro/*/index.ts', {
	eager: true
});

export function setupExtensions(): void {
	for (const mod of Object.values(pro)) extensions.register(mod.default);
}
