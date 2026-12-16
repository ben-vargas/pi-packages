/**
 * Synthetic Provider Extension
 *
 * Registers Synthetic (synthetic.new) as a model provider using their OpenAI-compatible API.
 * This extension provides full feature parity with native provider implementations.
 *
 * Features:
 * - Dynamic model fetching from Synthetic API (always-up-to-date model list)
 * - Automatic capability detection (reasoning, vision, tools)
 * - Proper cost calculation from API pricing data
 * - OpenAI Completions API compatibility (no custom streaming needed)
 * - Support for auth.json credential storage (in addition to env vars)
 *
 * Setup (choose one method):
 *
 *   Method 1 - Environment Variable (quick):
 *     export SYNTHETIC_API_KEY="syn_..."
 *     pi -e .
 *
 *   Method 2 - Auth Storage (persistent, secure):
 *     # Add to ~/.pi/agent/auth.json:
 *     {
 *       "synthetic": {
 *         "type": "api_key",
 *         "key": "syn_your_api_key_here"
 *       }
 *     }
 *     pi -e .
 *
 * Usage:
 *   # List available models
 *   pi /model
 *
 *   # Use specific model
 *   pi --model synthetic/hf:moonshotai/Kimi-K3.1-Pro
 *
 *   # Use default model
 *   pi --provider synthetic --model hf:moonshotai/Kimi-K3.1-Pro
 *
 * Note: Models are fetched dynamically from the API during startup and refreshed
 * at session start, so the available models list stays current.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getSyntheticApiKey } from "./auth.js";
import { createCatalog, isOffline } from "./catalog.js";
import { registerSyntheticModelsCommand } from "./commands/synthetic-models.js";
import { registerSyntheticQuotaCommand } from "./commands/synthetic-quota.js";
import { AUTH_JSON_PATH, SYNTHETIC_MODELS_FETCH_TIMEOUT_MS } from "./config.js";
import { fetchSyntheticModelsWithSource, getFallbackModels } from "./models.js";

// Re-export public API for tests and consumers
export { parsePrice } from "./formatting.js";
export type { SyntheticModelConfig } from "./models.js";
export { getFallbackModels } from "./models.js";
export {
	buildProgressBar,
	fetchSyntheticQuota,
	formatTimeRemaining,
	getQuotaSystemLabel,
	getUsageColor,
	hasVisibleQuotaBucket,
	shouldDisplaySubscriptionQuota,
} from "./quota.js";

export default async function (pi: ExtensionAPI) {
	// The factory runs even for --list-models and print mode, before Pi selects a model.
	const catalog = createCatalog(
		isOffline()
			? { source: "fallback", models: getFallbackModels() }
			: await fetchSyntheticModelsWithSource(undefined, {
					timeoutMs: SYNTHETIC_MODELS_FETCH_TIMEOUT_MS,
					emptyCatalogMessage: "[Synthetic Provider] No supported live models. Trying Pi’s saved catalog.",
				}),
	);
	pi.registerProvider("synthetic", catalog.config);

	pi.on("session_start", async (_event, ctx) => {
		const apiKey = await getSyntheticApiKey(ctx);

		if (!apiKey) {
			// Never write to the console with a UI attached: pi's fullscreen renderer
			// repaints differentially, so stray console output corrupts the frame.
			if (ctx.hasUI) {
				ctx.ui.notify(
					`Synthetic API key not configured. Set SYNTHETIC_API_KEY or add to ${AUTH_JSON_PATH} (see README for details).`,
					"warning",
				);
			} else {
				console.log("[Synthetic Provider] API key not configured.");
				console.log("[Synthetic Provider] Options:");
				console.log("  1. Set SYNTHETIC_API_KEY environment variable");
				console.log(`  2. Add to ${AUTH_JSON_PATH} (see README for details)`);
			}
		}

		if (isOffline()) return;
		const refreshed = await fetchSyntheticModelsWithSource(apiKey, {
			timeoutMs: SYNTHETIC_MODELS_FETCH_TIMEOUT_MS,
			previous: catalog.models,
			emptyCatalogMessage:
				"[Synthetic Provider] Live model catalog returned no supported models, keeping current models",
			...(ctx.hasUI ? { notify: (message: string, level: "warning" | "error") => ctx.ui.notify(message, level) } : {}),
		});
		if (refreshed.source === "live") {
			catalog.update(refreshed, apiKey);
			// Persist through the existing hook first. Re-registering updates Pi's
			// selected model but starts a background refresh that supersedes writes.
			await ctx.modelRegistry.refresh({ providers: ["synthetic"], allowNetwork: false });
			pi.registerProvider("synthetic", catalog.config);
		}
	});

	// Listen for model selection to provide helpful info
	pi.on("model_select", async (event, ctx) => {
		if (ctx.hasUI && event.model.provider === "synthetic") {
			const modelName = event.model.name || event.model.id;
			ctx.ui.notify(`Using Synthetic model: ${modelName}`, "info");
		}
	});

	// Register slash commands
	registerSyntheticModelsCommand(pi);
	registerSyntheticQuotaCommand(pi);
}
