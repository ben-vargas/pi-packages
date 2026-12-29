/**
 * Model fetching and fallback data for the Synthetic provider.
 */

import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import * as catalog from "./shared/catalog.js";
import type { SyntheticModel } from "./types.js";

export type { FetchSyntheticCatalogOptions } from "./shared/catalog.js";
export { fetchSyntheticCatalog } from "./shared/catalog.js";

// Historical exports remain available for deep imports. Discovery does not depend on this list.
export const GLM_5_3_MODEL_ID = "hf:zai-org/GLM-5.3";
export const GLM_5_3_FLASH_MODEL_ID = "hf:zai-org/GLM-5.3-Flash";
export const DEEPSEEK_V4_1_FLASH_1214_MODEL_ID = "hf:deepseek-ai/DeepSeek-V4.1-Flash-1214";
export const DEEPSEEK_V4_1_FLASH_1017_MODEL_ID = "hf:deepseek-ai/DeepSeek-V4.1-Flash-1017";
export const GLM_4_7_FLASH_MODEL_ID = "hf:zai-org/GLM-4.7-Flash";
export const GPT_OSS_120B_MODEL_ID = "hf:openai/gpt-oss-120b";
export const AMAZON_ERGO_MODEL_ID = "hf:Amazon-FMR/Ergo";
export const KIMI_K3_1_PRO_MODEL_ID = "hf:moonshotai/Kimi-K3.1-Pro";
export const QWEN_3_8_27B_MODEL_ID = "hf:Qwen/Qwen3.8-27B";
export const INKLING_2_MINI_MODEL_ID = "hf:thinkingmachines/Inkling-2-Mini";
export const INFINITE_SMALL_VISION_MODEL_ID = "infinite:small:vision";

/**
 * @deprecated Synthetic delisted Kimi K3 and serves this id with Kimi K3.1 Pro.
 * Use {@link KIMI_K3_1_PRO_MODEL_ID}. Kept so existing imports keep loading.
 */
export const KIMI_K3_MODEL_ID = "hf:moonshotai/Kimi-K3";
/**
 * @deprecated Synthetic delisted the unpinned id and serves it with the 10/17
 * snapshot. Use {@link DEEPSEEK_V4_1_FLASH_1017_MODEL_ID}. Kept so existing
 * imports keep loading.
 */
export const DEEPSEEK_V4_1_FLASH_MODEL_ID = "hf:deepseek-ai/DeepSeek-V4.1-Flash";

/**
 * Chat entries of pi's provider model config. Pi 0.99 widened
 * `ProviderModelConfig` into a union that also covers image and classifier
 * models; Synthetic only serves chat models, and those entries omit `type`.
 */
export type SyntheticModelConfig = Exclude<ProviderModelConfig, { type: "image" | "classifier" }>;
type SyntheticModelOverrides = catalog.SyntheticModelOverrides<SyntheticModelConfig["compat"]>;

// The mapping is host-neutral and declares its own model type. These give it pi's, checked by the compiler.

export const createReasoningOverrides: (efforts: readonly string[]) => SyntheticModelOverrides | undefined =
	catalog.createReasoningOverrides;

/** Aliases can change targets, so only a live row can establish their effort controls. */
export const getSyntheticModelOverrides: (
	modelId: string,
	model?: SyntheticModel,
	pinned?: ReadonlyMap<string, SyntheticModelOverrides>,
) => SyntheticModelOverrides = catalog.getSyntheticModelOverrides;

/** Transform raw Synthetic catalog rows into pi provider model configurations. */
export const toSyntheticModelConfigs: (
	rows: readonly SyntheticModel[],
	previous?: readonly SyntheticModelConfig[],
) => SyntheticModelConfig[] = catalog.toSyntheticModelConfigs;

/**
 * Last resort for an empty Pi store when live discovery fails. These estimates
 * let Pi register stable routes without guessing an alias's reasoning efforts.
 */
export const getFallbackModels: () => SyntheticModelConfig[] = catalog.getFallbackModels;

export interface FetchSyntheticModelsOptions {
	signal?: AbortSignal;
	previous?: readonly SyntheticModelConfig[];
	timeoutMs?: number;
	/**
	 * Receives fallback diagnostics instead of the console. Callers on a
	 * UI-attached path (e.g. session_start) must supply this: pi's fullscreen
	 * renderer repaints differentially, so stray console writes corrupt the
	 * frame. When omitted, diagnostics go to the console, which is only safe
	 * before the TUI starts (extension loading) or when no UI is attached.
	 */
	notify?: (message: string, level: "warning" | "error") => void;
	/**
	 * Optional override for the warning emitted when the live catalog filters
	 * down to zero supported models (e.g. when keeping an already-live catalog).
	 */
	emptyCatalogMessage?: string;
}

export type FetchSyntheticModelsResult =
	| { source: "live"; models: SyntheticModelConfig[]; rows: SyntheticModel[]; authenticated: boolean }
	| { source: "fallback"; models: SyntheticModelConfig[] };

/**
 * Fetch models from Synthetic API with an indicator of whether the result came
 * from the live catalog or the offline fallback list.
 */
export async function fetchSyntheticModelsWithSource(
	apiKey?: string,
	options: FetchSyntheticModelsOptions = {},
): Promise<FetchSyntheticModelsResult> {
	try {
		const rows = await catalog.fetchSyntheticCatalog(apiKey, { timeoutMs: options.timeoutMs, signal: options.signal });
		const models = toSyntheticModelConfigs(rows, options.previous);

		if (models.length === 0) {
			const message =
				options.emptyCatalogMessage ??
				"[Synthetic Provider] Live model catalog returned no supported models; using fallback models";
			if (options.notify) {
				options.notify(message, "warning");
			} else {
				console.warn(message);
			}
			return { models: getFallbackModels(), source: "fallback" };
		}

		return { models, source: "live", rows, authenticated: Boolean(apiKey) };
	} catch (error) {
		if (options.notify) {
			const errorMessage = error instanceof Error ? error.message : String(error);
			options.notify(`[Synthetic Provider] Failed to fetch models: ${errorMessage}`, "error");
		} else {
			console.error("[Synthetic Provider] Failed to fetch models:", error);
		}
		// Return fallback models if API is unavailable
		return { models: getFallbackModels(), source: "fallback" };
	}
}

/**
 * Fetch models from Synthetic API and transform to ProviderModelConfig format.
 */
export async function fetchSyntheticModels(
	apiKey?: string,
	options: FetchSyntheticModelsOptions = {},
): Promise<SyntheticModelConfig[]> {
	const { models } = await fetchSyntheticModelsWithSource(apiKey, options);
	return models;
}
