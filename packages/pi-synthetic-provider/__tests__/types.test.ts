import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
	createReasoningOverrides,
	getFallbackModels,
	getSyntheticModelOverrides,
	type SyntheticModelConfig,
	toSyntheticModelConfigs,
} from "../extensions/models.js";
import type { SyntheticModel } from "../extensions/types.js";

type ChatModelConfig = Exclude<ProviderModelConfig, { type: "image" | "classifier" }>;

// The mapping declares a host-neutral model type; this module's exports have always spoken pi's. CI also checks this
// file against the oldest supported Pi.
describe("exported model types", () => {
	const pinned: SyntheticModelConfig = {
		id: "hf:example/model",
		name: "example/model",
		reasoning: true,
		thinkingLevelMap: { high: "high" },
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 1000,
		maxTokens: 100,
		// Not one of Synthetic's own flags: a caller's model may carry any that pi allows.
		compat: { supportsDeveloperRole: true },
	};
	const row = { id: pinned.id, always_on: true, supported_features: ["tools", "reasoning"] } as SyntheticModel;

	it("are pi's own", () => {
		expectTypeOf<SyntheticModelConfig>().toEqualTypeOf<ChatModelConfig>();
		expectTypeOf(toSyntheticModelConfigs).returns.toEqualTypeOf<ChatModelConfig[]>();
		expectTypeOf(toSyntheticModelConfigs).parameter(1).toEqualTypeOf<readonly ChatModelConfig[] | undefined>();
		expectTypeOf(getFallbackModels).returns.toEqualTypeOf<ChatModelConfig[]>();
		expectTypeOf(createReasoningOverrides).parameter(0).toEqualTypeOf<readonly string[]>();
	});

	it("carry a known model's compat flags over as the caller wrote them", () => {
		const [model] = toSyntheticModelConfigs([row], [pinned]);
		expect(model?.compat).toEqual({ supportsDeveloperRole: true });
		expect(model?.thinkingLevelMap).toEqual({ high: "high" });
		expect(getSyntheticModelOverrides(row.id, row, new Map([[pinned.id, pinned]])).compat).toEqual(pinned.compat);
	});

	it("take a known model without compat flags", () => {
		const { compat: _compat, ...bare } = pinned;
		const [model] = toSyntheticModelConfigs([row], [bare]);
		expect(model?.compat).toBeUndefined();
	});
});
