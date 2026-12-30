// What people see of Ollama Cloud's models beyond every provider's `ModelInfo` (`OllamaCloudModels`): what each can write
// and read, how it reasons, its regular and off-peak price, and when it retires. Data only: the server and the page
// import it.

import {
	arr,
	bool,
	nul,
	num,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { OllamaCloudProviderId } from "./contract.ts";
import { ollamaCloudPlugin } from "./plugin.ts";

/** US dollars per million tokens. */
const Rates = obj({ input: num(), output: num(), cacheRead: num() });
export type Rates = Static<typeof Rates>;

/** One model. */
export const ModelDetails = obj({
	id: str(),
	contextWindow: num(),
	maxTokens: num(),
	images: bool(),
	/** Whether it reasons: not at all, at one of `levels`, or always as it decides itself. */
	reasoning: oneOf("none", "levels", "always"),
	levels: arr(str()),
	/** `null`: not known. */
	price: union([obj({ regular: Rates, offPeak: opt(Rates) }), nul()]),
	/** When Ollama removes it (ISO 8601). */
	retiresOn: opt(str()),
});
export type ModelDetails = Static<typeof ModelDetails>;

/** The models of login `provider`'s list, for a person who may read it at `workspace`; anyone else is denied. */
export const OllamaCloudModels = ollamaCloudPlugin.remote("model-details", {
	version: 1,
	params: { workspace: WorkspaceId, provider: OllamaCloudProviderId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { models: arr(ModelDetails) },
});
