// Ollama Cloud's request code on a session's worker: pi-ai's OpenAI-compatible chat API, made at its first request, with
// the network and the errors both apps share (`guardedEvents`). It lists no models and resolves no auth: the held model
// provider gives both (`authorize`), so a key is never kept here.

import type { Api, Model, Provider } from "@earendil-works/pi-roam/v1";
import {
	type AssistantMessageEvent,
	lazyStream,
	openAICompletionsApi,
	type StreamOptions,
} from "@earendil-works/pi-roam/v1/worker";
import { OLLAMA_CLOUD_BASE_URL, pricedAt } from "../extensions/shared/catalog.ts";
import { guardedEvents } from "../extensions/shared/requests.ts";
import { OLLAMA_CLOUD_NAME, OLLAMA_CLOUD_TYPE } from "./contract.ts";

const HINTS = { signIn: `Open ${OLLAMA_CLOUD_NAME} in Settings and choose Sign in again.` };

type Own = Pick<StreamOptions, "fetch">;

/** Ollama Cloud as pi-ai's provider shape. */
export function ollamaCloudRequests(): Provider {
	const { stream, streamSimple } = openAICompletionsApi();
	const guarded = (
		model: Model<Api>,
		options: StreamOptions | undefined,
		send: (own: Own) => AsyncIterable<AssistantMessageEvent>,
	) =>
		lazyStream(
			model,
			async () => {
				// Its definition's, always: checked, since the key goes there.
				if (model.baseUrl !== OLLAMA_CLOUD_BASE_URL) throw new Error("This model isn't Ollama Cloud's");
				return guardedEvents((fetch) => send({ fetch }), {
					apiKey: options?.apiKey,
					fetch: options?.fetch,
					hints: HINTS,
				});
			},
			undefined,
			options?.signal,
		);
	return {
		id: OLLAMA_CLOUD_TYPE,
		name: OLLAMA_CLOUD_NAME,
		auth: { apiKey: { name: "API key", resolve: async () => undefined } },
		getModels: () => [],
		stream: (model, context, options) =>
			guarded(model, options, (own) => stream(pricedAt(model), context, { ...options, ...own })),
		streamSimple: (model, context, options) =>
			guarded(model, options, (own) => streamSimple(pricedAt(model), context, { ...options, ...own })),
	};
}
