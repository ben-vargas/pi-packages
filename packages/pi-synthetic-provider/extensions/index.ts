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
 *
 * Developer Note: To update fallback pricing, run:
 *   curl -s https://api.synthetic.new/openai/v1/models | jq '.data[] | select(.always_on == true)'
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getSyntheticApiKey } from "./auth.js";
import { registerSyntheticModelsCommand } from "./commands/synthetic-models.js";
import { registerSyntheticQuotaCommand } from "./commands/synthetic-quota.js";
import { AUTH_JSON_PATH, SYNTHETIC_API_BASE_URL, SYNTHETIC_MODELS_FETCH_TIMEOUT_MS } from "./config.js";
import { fetchSyntheticModelsWithSource } from "./models.js";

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
	const startupResult = await fetchSyntheticModelsWithSource(undefined, {
		timeoutMs: SYNTHETIC_MODELS_FETCH_TIMEOUT_MS,
	});
	let hasLiveCatalog = startupResult.source === "live";

	// Register provider during extension loading with live models, falling back
	// inside fetchSyntheticModelsWithSource() if the API is unavailable, slow, or empty.
	// Registering here ensures saved defaults and scoped/CLI models resolve during startup;
	// session_start refreshes the live registration dynamically afterwards.
	pi.registerProvider("synthetic", {
		baseUrl: SYNTHETIC_API_BASE_URL,
		apiKey: "$SYNTHETIC_API_KEY",
		api: "openai-completions",
		models: startupResult.models,
	});

	// After session starts, refresh models from the API and update the runtime provider registration.
	// pi.registerProvider() takes effect immediately after startup and also
	// lets the runtime refresh the current model reference if the provider config
	// changes beneath an already-selected model.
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

		// Fetch live models and update the runtime provider registration.
		// Only re-register when live discovery succeeds so a transient session_start
		// outage never downgrades an already-registered live catalog to fallbacks.
		// With a UI attached, fetch diagnostics must go through it; headless keeps
		// the console defaults.
		const refreshed = await fetchSyntheticModelsWithSource(apiKey, {
			timeoutMs: SYNTHETIC_MODELS_FETCH_TIMEOUT_MS,
			...(hasLiveCatalog
				? {
						emptyCatalogMessage:
							"[Synthetic Provider] Live model catalog returned no supported models; keeping current models",
					}
				: {}),
			...(ctx.hasUI ? { notify: (message: string, level: "warning" | "error") => ctx.ui.notify(message, level) } : {}),
		});

		if (refreshed.source === "live") {
			hasLiveCatalog = true;
			pi.registerProvider("synthetic", {
				baseUrl: SYNTHETIC_API_BASE_URL,
				apiKey: "$SYNTHETIC_API_KEY",
				api: "openai-completions",
				models: refreshed.models,
			});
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
