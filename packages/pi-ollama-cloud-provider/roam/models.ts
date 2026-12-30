// Ollama Cloud's models as this plugin offers them. What is saved is what Ollama said of each (`LiveModel`), and what
// one newer than this version costs; its output limit, other prices, compat flags and address are this version's own, put
// on each time (`offeredModels`), so an update of the plugin counts at once.

import type { JsonValue, Model } from "@earendil-works/pi-roam/v1";
import type { ModelInfo } from "@earendil-works/pi-roam/v1/providers";
import { modelDefinition, modelInfo } from "@earendil-works/pi-roam/v1/server/providers";
import {
	type LiveModel,
	modelOf,
	OLLAMA_CLOUD_BASE_URL,
	priceOf,
	reasoningOf,
	retirementNotice,
} from "../extensions/shared/catalog.ts";
import type { OllamaCloudRates } from "../extensions/shared/prices.ts";
import { OLLAMA_CLOUD_TYPE } from "./contract.ts";
import type { ModelDetails } from "./model-details.ts";

/** The API Ollama Cloud speaks, as pi-ai names it. */
const API = "openai-completions";

/** What a saved `LiveModel` holds: raise it when that changes. A list of another number is fetched again, not migrated. */
export const LIST_FORMAT = 1;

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

/** `live` as the pane shows it. */
export function modelDetails(live: LiveModel): ModelDetails {
	const { id, contextWindow, images, retiresOn } = live;
	const { map, sent } = reasoningOf(live);
	const price = priceOf(live);
	const rates = ({ input, output, cacheRead }: OllamaCloudRates) => ({ input, output, cacheRead });
	return {
		id,
		contextWindow,
		maxTokens: modelOf(live).maxTokens,
		images,
		reasoning: map === undefined ? "none" : sent ? "levels" : "always",
		levels: sent ? Object.entries(map ?? {}).flatMap(([level, value]) => (value === null ? [] : [level])) : [],
		price:
			price === undefined
				? null
				: { regular: rates(price), ...(price.offPeak === undefined ? {} : { offPeak: rates(price.offPeak) }) },
		...(retiresOn === undefined ? {} : { retiresOn }),
	};
}
