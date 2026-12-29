// Synthetic's models as this plugin keeps and offers them. A saved model (`SavedModel`) is what the catalog says of it;
// its provider, API, address and compat flags are this code's, put on each time (`offeredModels`), never the saved list's.

import type { JsonValue, Model } from "@earendil-works/pi-roam/v1";
import type { ModelInfo } from "@earendil-works/pi-roam/v1/providers";
import { modelDefinition, modelInfo } from "@earendil-works/pi-roam/v1/server/providers";
import { SYNTHETIC_API_BASE_URL, SYNTHETIC_COMPAT, type SyntheticModelConfig } from "../extensions/shared/catalog.ts";
import { SYNTHETIC_TYPE } from "./contract.ts";

/** The API Synthetic speaks, as pi-ai names it. */
const API = "openai-completions";

/**
 * What a saved list was made by: the mapping (`shared/`) and `savedModel` together. Raise it when either gives a model
 * other values or fields than before: a list of another number counts as never fetched, so it is fetched again instead of
 * being migrated.
 */
export const LIST_FORMAT = 1;

/** A model as saved: what the catalog says of it, field by field, so nothing the mapping adds is stored by accident. */
export type SavedModel = Omit<SyntheticModelConfig, "compat">;

/** `config` as it is saved. */
export function savedModel(config: SyntheticModelConfig): SavedModel {
	const { id, name, reasoning, thinkingLevelMap, input, cost, contextWindow, maxTokens } = config;
	return {
		id,
		name,
		reasoning,
		...(thinkingLevelMap === undefined ? {} : { thinkingLevelMap }),
		input,
		cost,
		contextWindow,
		maxTokens,
	};
}

/**
 * `saved` with Synthetic's compat flags on. The mapping gives a model a level map exactly when the catalog advertises its
 * efforts, which is when Synthetic takes a reasoning effort.
 */
export function configOf(saved: SavedModel): SyntheticModelConfig {
	const compat = { ...SYNTHETIC_COMPAT, supportsReasoningEffort: saved.thinkingLevelMap !== undefined };
	return { ...saved, compat };
}

/** Models as the kind offers them: their summaries, and each one's definition as plain JSON by its id. */
export type OfferedModels = {
	readonly infos: readonly ModelInfo[];
	readonly definitions: ReadonlyMap<string, JsonValue>;
};

/** `saved` as the kind offers them. */
export function offeredModels(saved: readonly SavedModel[]): OfferedModels {
	const models = saved.map(
		(model): Model<typeof API> => ({
			...configOf(model),
			provider: SYNTHETIC_TYPE,
			api: API,
			baseUrl: SYNTHETIC_API_BASE_URL,
		}),
	);
	return {
		infos: models.map(modelInfo),
		definitions: new Map(models.map((model) => [model.id, modelDefinition(model)])),
	};
}
