import type { AppExtension } from '../extensions/registry';
import MarpSlides from './MarpSlides.svelte';

/**
 * Marp notes (`marp: true` frontmatter) get a Slides tab. The note stays plain
 * Markdown; marp-core loads only when the tab opens (`MarpSlides.svelte`).
 * The flat frontmatter parser yields strings, so `true` arrives as `'true'`.
 */
export const marpExtension: AppExtension = {
	id: 'office.marp',
	documentTypes: [{ id: 'marp', matches: (d) => d.frontmatter.marp === 'true' }],
	tabs: [{ id: 'slides', label: 'Slides', documentTypes: ['marp'], component: MarpSlides }]
};
