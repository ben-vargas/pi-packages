// The Synthetic kind (`benvargas.synthetic.provider`): a model provider, one per API key. Data only: every facet imports
// it.

import { editor, type IdOf, obj, str } from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { syntheticPlugin } from "./plugin.ts";

/** The provider's id in its models' definitions, and its name as people know it. */
export const SYNTHETIC_TYPE = "synthetic" as ProviderTypeId;
export const SYNTHETIC_NAME = "Synthetic";

/**
 * A Synthetic login (a model provider's members and ticks, none of its own): made by a person at Editor with their own
 * finished sign-in, an API key.
 */
export const SyntheticProvider = syntheticPlugin.thing("provider", {
	implements: ModelProvider,
	version: 2,
	make: { atLeast: editor, for: "people" },
	ticks: {},
	input: obj({ attempt: AttemptId }),
});

/** A Synthetic login's id. */
export type SyntheticProviderId = IdOf<typeof SyntheticProvider>;
export const SyntheticProviderId = str<SyntheticProviderId>();
