import type { ExtDefinition, ExtensionHost } from '../../../src/shared/extApi';

export type { ExtDefinition, ExtensionHost };
export type {
	ExtAgentEvent,
	ExtAgentInfo,
	ExtToolContext,
	ExtToolDef
} from '../../../src/shared/extApi';

declare global {
	var __fr5a: { define(value: unknown): void };
}
