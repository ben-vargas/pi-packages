// The models as the pane shows them, on a real Pi: what is said of each, and who sees them.

import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { type Ctx, BACKGROUND_CONTEXT as context, type PiRoamPrincipal, until } from "@earendil-works/pi-roam/v1";
import { ids, within } from "@earendil-works/pi-roam/v1/testing";
import type { OllamaCloudProviderId } from "../roam/contract.ts";
import { type ModelDetails, OllamaCloudModels } from "../roam/model-details.ts";
import { details, FakeOllama, made, type Pi, startPi } from "./support.ts";

let ollama: FakeOllama;
let pi: Pi;
before(async () => {
	ollama = new FakeOllama();
	pi = await startPi();
});
after(async () => {
	try {
		await pi?.server.close(context);
	} finally {
		ollama?.close();
	}
});

/** What `who` sees of login `provider`'s models, once model `wanted` is there. */
function seen(who: PiRoamPrincipal, provider: OllamaCloudProviderId, wanted: string): Promise<readonly ModelDetails[]> {
	return pi.server.host.root(
		async (ctx: Ctx<PiRoamPrincipal>) => {
			const ref = await ctx.get(OllamaCloudModels, { workspace: pi.pi, provider });
			return until(ref.models, (models) => models.some(({ id }) => id === wanted), within("the models", ctx));
		},
		context,
		{ principal: who },
	);
}

it("say what each can do and costs, to everyone who may read the login and nobody else", async () => {
	ollama.models = {
		plain: details({ capabilities: ["completion", "tools"], thinking: undefined }),
		"deepseek-v4.1-flash:1214": details({ retirement_on: "2099-01-07T00:00:00-08:00" }),
		"mistral-large-4": details({ capabilities: ["completion", "tools", "thinking", "vision"], thinking: undefined }),
	};
	const mia = await pi.person("Mia");
	const provider = await made(pi, mia, "ollama_details.secret");
	const models = await seen(mia, provider, "plain");
	assert.deepEqual(models, [
		{
			id: "deepseek-v4.1-flash:1214",
			contextWindow: 262_144,
			maxTokens: 262_144,
			images: false,
			reasoning: "levels",
			levels: ["off", "low", "high"],
			price: {
				regular: { input: 0.3, output: 1.2, cacheRead: 0.006 },
				offPeak: { input: 0.15, output: 0.6, cacheRead: 0.003 },
			},
			retiresOn: "2099-01-07T00:00:00-08:00",
		},
		{
			id: "mistral-large-4",
			contextWindow: 262_144,
			maxTokens: 262_144,
			images: true,
			reasoning: "always",
			levels: [],
			price: { regular: { input: 0.7, output: 2.1, cacheRead: 0.07 } },
		},
		{
			id: "plain",
			contextWindow: 262_144,
			maxTokens: 65_536,
			images: false,
			reasoning: "none",
			levels: [],
			price: null,
		},
	]);
	const reader = await pi.person("Rob");
	await pi.role({ kind: "person", person: reader.person }, "viewer", provider);
	assert.deepEqual(await seen(reader, provider, "plain"), models);
	const stranger = await pi.person("Sam", "outside");
	const agent: PiRoamPrincipal = { kind: "worker", session: ids.session("s1") };
	for (const who of [stranger, agent]) await assert.rejects(seen(who, provider, "plain"), /for people who may read it/);
	assert.ok(!JSON.stringify(models).includes("secret"));
});
