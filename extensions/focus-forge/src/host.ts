import type { ExtDefinition, ExtensionHost } from '../../../src/shared/extApi';

export type { ExtensionHost, ExtDefinition };

interface HostBridge {
	define(value: unknown): void;
}

declare global {
	var __fr5a: HostBridge;
}

export function defineExtension(def: ExtDefinition): void {
	globalThis.__fr5a.define(def);
}
