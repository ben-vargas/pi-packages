// The Ollama Cloud kind on a session's worker: its request code, and its web tools where they are switched on
// (`agent-tools.ts`). Its models reach a session as any model provider's.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { ollamaCloudHarness } from "./agent-tools.ts";
import { OllamaCloudProvider } from "./contract.ts";
import { ollamaCloudRequests } from "./requests.ts";

export default defineFacet((_host, self) => {
	ollamaCloudHarness(self);
	self.contribute(ModelProviderCode, [{ kind: OllamaCloudProvider.name, load: async () => ollamaCloudRequests() }]);
});
