// The Ollama Cloud kind on a session's worker: its request code. It has no agent tools: its models reach a session as any
// model provider's.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { OllamaCloudProvider } from "./contract.ts";
import { ollamaCloudRequests } from "./requests.ts";

export default defineFacet((_host, self) => {
	thingHarness(self, OllamaCloudProvider);
	self.contribute(ModelProviderCode, [{ kind: OllamaCloudProvider.name, load: async () => ollamaCloudRequests() }]);
});
