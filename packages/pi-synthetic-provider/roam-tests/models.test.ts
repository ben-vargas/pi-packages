// The models as saved and offered: a saved model comes back as the mapping made it, and its definition sends requests to
// Synthetic whatever was saved.

import assert from "node:assert/strict";
import { it } from "node:test";
import { getFallbackModels, SYNTHETIC_API_BASE_URL, toSyntheticModelConfigs } from "../extensions/shared/catalog.ts";
import { configOf, offeredModels, savedModel } from "../roam/models.ts";
import { row } from "./support.ts";

const configs = [
	...toSyntheticModelConfigs([
		row("hf:a/efforts"),
		row("hf:a/none", { supported_features: ["tools"] }),
		row("hf:a/unknown-efforts", { reasoning_parameters: { efforts: ["bogus"] } }),
		row("syn:large:vision", { input_modalities: ["text", "image"] }),
	]),
	...getFallbackModels(),
];

it("saving a model and reading it back gives the mapping's configuration", () => {
	const roundTrip = configs.map((config) => configOf(JSON.parse(JSON.stringify(savedModel(config)))));
	assert.deepEqual(roundTrip, configs);
});

it("a definition names Synthetic's API and address, and its levels are the catalog's efforts", () => {
	const { infos, definitions } = offeredModels(configs.slice(0, 2).map(savedModel));
	assert.deepEqual(
		infos.map(({ model, thinkingLevels }) => [model, thinkingLevels]),
		[
			["hf:a/efforts", ["low", "high"]],
			["hf:a/none", ["off"]],
		],
	);
	const definition = definitions.get("hf:a/efforts") as Record<string, unknown>;
	assert.equal(definition.provider, "synthetic");
	assert.equal(definition.api, "openai-completions");
	assert.equal(definition.baseUrl, SYNTHETIC_API_BASE_URL);
});
