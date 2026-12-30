/**
 * Ollama Cloud (ollama.com) as a model provider for Pi.
 *
 * Setup: `/login ollama-cloud`, or `OLLAMA_API_KEY` in the environment. Without either, it says nothing: this extension
 * may have come with others in one repository.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerModelsCommand } from "./commands/models.ts";
import { registerUsageCommand } from "./commands/usage.ts";
import { registerWebTools } from "./commands/web.ts";
import { ollamaCloudProvider } from "./provider.ts";

export default function (pi: ExtensionAPI): void {
	const provider = ollamaCloudProvider();
	pi.registerProvider(provider);
	registerModelsCommand(pi, provider);
	registerUsageCommand(pi);
	registerWebTools(pi);
}
