import type { ExtDefinition, ExtensionHost } from '../../../src/shared/extApi';

declare global {
	var __fr5a: {
		define(v: unknown): void;
	};
}

export type { ExtDefinition, ExtensionHost };

export function defineExtension(def: ExtDefinition): void {
	globalThis.__fr5a.define(def);
}
