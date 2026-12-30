// The Ollama Cloud kind (`benvargas.ollama-cloud.provider`): a model provider, one per API key. Data only: every facet
// imports it.

import { arr, bool, editor, type IdOf, int, nul, obj, opt, str, viewer } from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { LONGEST_QUERY, LONGEST_URL, MOST_SEARCH_RESULTS } from "../extensions/shared/web.ts";
import { messages } from "./messages.ts";
import { ollamaCloudPlugin } from "./plugin.ts";

/** The provider's id in its models' definitions, and its name as people know it. */
export const OLLAMA_CLOUD_TYPE = "ollama-cloud" as ProviderTypeId;
export const OLLAMA_CLOUD_NAME = "Ollama Cloud";

/** Version 1 (1.0 and 1.1): a model provider's members and ticks, none of its own. */
const OllamaCloudProviderV1 = ollamaCloudPlugin.thing("provider", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	ticks: {},
	input: obj({ attempt: AttemptId }),
});

/** What a web search found: each result with the start of its text, `more` where there is more of it. */
export const WebResults = arr(obj({ title: str(), url: str(), text: str(), more: bool() }));

/** One part of a page's text: from where, of how much, where the next part starts, and with the first one its links. */
export const WebPage = obj({
	title: str(),
	url: str(),
	text: str(),
	from: int(),
	length: int(),
	next: opt(int()),
	links: arr(str()),
});

/**
 * An Ollama Cloud login: made by a person at Editor with their own finished sign-in, an API key. Version 2 adds its web
 * tools for agents of any model: whether they are on (`webTools`), the switch, for people at Admin, and the tools' calls.
 */
export const OllamaCloudProvider = OllamaCloudProviderV1.evolve(
	(e) =>
		e
			.addState("webTools", bool())
			.addMethod("setWebTools", obj({ on: bool() }), nul())
			.addMethod(
				"webSearch",
				obj({ query: str({ min: 1, max: LONGEST_QUERY }), maxResults: opt(int({ min: 1, max: MOST_SEARCH_RESULTS })) }),
				WebResults,
			)
			.addMethod("webRead", obj({ url: str({ min: 1, max: LONGEST_URL }), from: opt(int({ min: 0 })) }), WebPage)
			.addTick("web", { label: messages.message("tickWeb"), gives: ["webSearch", "webRead"] })
			.addTick("switchWeb", { label: messages.message("tickSwitchWeb"), gives: ["setWebTools"] }),
	{ for: { web: "agents", switchWeb: "people" }, atLeast: { web: viewer } },
);

/** An Ollama Cloud login's id. */
export type OllamaCloudProviderId = IdOf<typeof OllamaCloudProvider>;
export const OllamaCloudProviderId = str<OllamaCloudProviderId>();
