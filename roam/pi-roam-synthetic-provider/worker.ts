// The Synthetic kind on a session's worker: its request code. It has no agent tools: its models reach a session as any
// model provider's.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { SyntheticProvider } from "./contract.ts";
import { syntheticRequests } from "./requests.ts";

export default defineFacet((_host, self) => {
	thingHarness(self, SyntheticProvider);
	self.contribute(ModelProviderCode, [{ kind: SyntheticProvider.name, load: async () => syntheticRequests() }]);
});
