// The Synthetic kind on the server: each thing over its account, its sign-in flow, and its models' definitions for the
// sessions' workers. The things layer admits callers; nothing here checks one.

import { defineFacet, type JsonValue } from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	type ModelCatalog,
	type ModelProviderInfo,
	PromptCache,
} from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { CredentialFlows } from "@earendil-works/pi-roam/v1/server/auth";
import { ModelDefinitions, setPromptCache } from "@earendil-works/pi-roam/v1/server/providers";
import { ListValue, LoginValue, SyntheticAccount, serveSyntheticAccount } from "./account.ts";
import { SYNTHETIC_NAME, SYNTHETIC_TYPE, SyntheticProvider, type SyntheticProviderId } from "./contract.ts";
import { syntheticPlugin } from "./plugin.ts";
import { serveSyntheticQuota } from "./quota-feed.ts";
import { personOf, saveKey, syntheticFlow } from "./sign-in.ts";

/** Each login's prompt cache settings: pi's defaults until its Manage changes them. */
const PromptCacheValue = syntheticPlugin.thingValue(SyntheticProvider, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

/** Its models can always be listed: the saved list, or the built-in aliases. */
const LISTED: ModelCatalog = { kind: "listed" };

export default defineFacet((host, self) => {
	serveSyntheticAccount(host);
	serveSyntheticQuota(host);
	thingServer(host, SyntheticProvider, {
		// Device policy may restrict making providers (by this kind's entry or the interface's).
		policy: { restrict: {} },
		values: [LoginValue, ListValue, PromptCacheValue],
		implement: ({ thing, caller, self }) => {
			const account = self.get(SyntheticAccount, { provider: thing });
			const promptCache = PromptCacheValue.at(self, thing);
			return {
				info: self.derive(
					[account.status],
					([status]): ModelProviderInfo => ({
						providerType: SYNTHETIC_TYPE,
						providerName: SYNTHETIC_NAME,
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
			};
		},
		/** Stores the maker's key before the make commits; Secrets and the values go with the thing. */
		making: async ({ thing, input, by }, ctx) => {
			const token = await saveKey({ person: personOf(by), attempt: input.attempt, provider: thing }, ctx);
			await LoginValue.start(thing, { token, lost: false }, ctx);
		},
	});
	self.contribute(CredentialFlows, [syntheticFlow()]);
	self.contribute(ModelDefinitions, [
		{
			kind: SyntheticProvider.name,
			definition: async (provider, model, ctx) => {
				// This kind's entry is asked only for its own things.
				const account = await ctx.get(SyntheticAccount, { provider: provider as string as SyntheticProviderId });
				return ((await account.definition({ model }, ctx)) ?? undefined) as JsonValue | undefined;
			},
		},
	]);
});
