// The Ollama Cloud kind on the server: each thing over its account, its sign-in flow, and its models' definitions for the
// sessions' workers, and its web tools for agents. The things layer admits callers; nothing here checks one.

import { type Ctx, defineFacet, type JsonValue, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	type ModelCatalog,
	type ModelProviderInfo,
	PromptCache,
	type RequestAuth,
} from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { CredentialFlows } from "@earendil-works/pi-roam/v1/server/auth";
import { ModelDefinitions, setPromptCache } from "@earendil-works/pi-roam/v1/server/providers";
import {
	ListValue,
	LoginValue,
	OllamaCloudAccount,
	serveOllamaCloudAccount,
	serveOllamaCloudModels,
} from "./account.ts";
import { OLLAMA_CLOUD_NAME, OLLAMA_CLOUD_TYPE, OllamaCloudProvider, type OllamaCloudProviderId } from "./contract.ts";
import { ollamaCloudPlugin } from "./plugin.ts";
import { ollamaCloudFlow, personOf, saveKey } from "./sign-in.ts";
import { serveOllamaCloudUsage } from "./usage-feed.ts";
import { type WebLogin, WebTools, WebToolsValue } from "./web-tools.ts";

/**
 * Each login's prompt cache settings, as every model provider has them. Ollama Cloud's models take none, so its Settings
 * don't show them.
 */
const PromptCacheValue = ollamaCloudPlugin.thingValue(OllamaCloudProvider, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

/** Its models can always be listed: the saved list, or this version's. */
const LISTED: ModelCatalog = { kind: "listed" };

export default defineFacet((host, self) => {
	serveOllamaCloudAccount(host);
	serveOllamaCloudUsage(host);
	serveOllamaCloudModels(host);
	const web = new WebTools();
	thingServer(host, OllamaCloudProvider, {
		// Device policy may restrict making providers (by this kind's entry or the interface's).
		policy: { restrict: {} },
		values: [LoginValue, ListValue, PromptCacheValue, WebToolsValue],
		implement: ({ thing, caller, self }) => {
			const account = self.get(OllamaCloudAccount, { provider: thing });
			const promptCache = PromptCacheValue.at(self, thing);
			const webTools = WebToolsValue.at(self, thing);
			const webLogin = (ctx: Ctx<PiRoamPrincipal>): WebLogin => ({
				provider: thing,
				on: () => webTools.value.value,
				key: async () => keyOf(await account.authorize({}, ctx)),
			});
			return {
				info: self.derive(
					[account.status],
					([status]): ModelProviderInfo => ({
						providerType: OLLAMA_CLOUD_TYPE,
						providerName: OLLAMA_CLOUD_NAME,
						method: "api_key",
						status,
						catalog: LISTED,
					}),
				),
				// Read whole: a model list shows every model of its provider.
				models: self.list("models", account.rows).value,
				modelsRefreshedAt: self.derive([account.refreshedAt], ([at]) => at),
				promptCache: promptCache.value,
				// Its definitions have no configuration: a request's model and revision are ignored.
				authorize: (_args, ctx) => account.authorize({}, ctx),
				signInAgain: ({ attempt }, ctx) => account.signIn({ person: personOf(caller), attempt }, ctx),
				refreshModels: (_args, ctx) => account.refresh({}, ctx),
				setPromptCache: (change, ctx) => setPromptCache(promptCache, change, ctx),
				webTools: webTools.value,
				setWebTools: async ({ on }, ctx) => {
					await webTools.update(() => on, ctx);
					return null;
				},
				webSearch: (args, ctx) => web.search(webLogin(ctx), args, ctx),
				webRead: async (args, ctx) => {
					const page = await web.read(webLogin(ctx), args, ctx);
					return { ...page, links: [...page.links] };
				},
			};
		},
		/** Stores the maker's key before the make commits; Secrets and the values go with the thing. */
		making: async ({ thing, input, by }, ctx) => {
			const token = await saveKey({ person: personOf(by), attempt: input.attempt, provider: thing }, ctx);
			await LoginValue.start(thing, { token, lost: false }, ctx);
		},
	});
	self.contribute(CredentialFlows, [ollamaCloudFlow()]);
	self.contribute(ModelDefinitions, [
		{
			kind: OllamaCloudProvider.name,
			definition: async (provider, model, ctx) => {
				// This kind's entry is asked only for its own things.
				const account = await ctx.get(OllamaCloudAccount, { provider: provider as string as OllamaCloudProviderId });
				return ((await account.definition({ model }, ctx)) ?? undefined) as JsonValue | undefined;
			},
		},
	]);
});

/** The key of one request's auth, as this plugin's account gives it. */
function keyOf({ auth }: RequestAuth): string {
	if (auth.apiKey === undefined) throw new Error("ollama-cloud: a request's auth has no key");
	return auth.apiKey;
}
