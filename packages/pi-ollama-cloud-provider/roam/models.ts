// Ollama Cloud's models as this plugin offers them. What is saved is what Ollama said of each (`LiveModel`), and a price
// only where this version has none; its output limit, other prices, compat flags and address are this version's own, put
// on each time (`offeredModels`), so an update of the plugin counts at once.

import type { JsonValue, Model } from "@earendil-works/pi-roam/v1";
import type { ModelInfo } from "@earendil-works/pi-roam/v1/providers";
import { modelDefinition, modelInfo } from "@earendil-works/pi-roam/v1/server/providers";
import { type LiveModel, modelOf, OLLAMA_CLOUD_BASE_URL, retirementNotice } from "../extensions/shared/catalog.ts";
import { OLLAMA_CLOUD_TYPE } from "./contract.ts";

/** The API Ollama Cloud speaks, as pi-ai names it. */
const API = "openai-completions";

/** What a saved `LiveModel` holds: raise it when that changes. A list of another number is fetched again, not migrated. */
export const LIST_FORMAT = 2;

/** Models as the kind offers them: their summaries, and each one's definition as plain JSON by its id. */
export type OfferedModels = {
	readonly infos: readonly ModelInfo[];
	readonly definitions: ReadonlyMap<string, JsonValue>;
};

/** `live` as the kind offers them. */
export function offeredModels(live: readonly LiveModel[]): OfferedModels {
	const models = live.map((one): Model<typeof API> => {
		const model = modelOf(one);
		const notice = retirementNotice(one.retiresOn);
		return {
			...model,
			// Pi Roam shows a model by its name alone, so that is where a retirement is seen.
			name: notice === undefined ? model.name : `${model.name} (${notice})`,
			provider: OLLAMA_CLOUD_TYPE,
			api: API,
			baseUrl: OLLAMA_CLOUD_BASE_URL,
		};
	});
	return {
		infos: models.map(modelInfo),
		definitions: new Map(models.map((model) => [model.id, modelDefinition(model)])),
	};
}
