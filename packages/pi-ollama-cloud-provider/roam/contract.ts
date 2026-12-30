// The Ollama Cloud kind (`benvargas.ollama-cloud.provider`): a model provider, one per API key. Data only: every facet
// imports it.

import { editor, type IdOf, obj, str } from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { ollamaCloudPlugin } from "./plugin.ts";

/** The provider's id in its models' definitions, and its name as people know it. */
export const OLLAMA_CLOUD_TYPE = "ollama-cloud" as ProviderTypeId;
export const OLLAMA_CLOUD_NAME = "Ollama Cloud";

/**
 * An Ollama Cloud login (a model provider's members and ticks, none of its own): made by a person at Editor with their
 * own finished sign-in, an API key.
 */
export const OllamaCloudProvider = ollamaCloudPlugin.thing("provider", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	ticks: {},
	input: obj({ attempt: AttemptId }),
});

/** An Ollama Cloud login's id. */
export type OllamaCloudProviderId = IdOf<typeof OllamaCloudProvider>;
export const OllamaCloudProviderId = str<OllamaCloudProviderId>();
