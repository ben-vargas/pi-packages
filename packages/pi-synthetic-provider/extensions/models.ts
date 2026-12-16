/**
 * Model fetching and fallback data for the Synthetic provider.
 */

import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { SYNTHETIC_COMPAT, SYNTHETIC_MODELS_ENDPOINT } from "./config.js";
import { parsePrice } from "./formatting.js";
import { fetchJsonWithTimeout } from "./http.js";
import type { SyntheticModel, SyntheticModelsResponse } from "./types.js";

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
type SyntheticModelOverrides = Pick<SyntheticModelConfig, "compat"> &
	Partial<Pick<SyntheticModelConfig, "reasoning" | "thinkingLevelMap">>;
type SyntheticThinkingLevel = keyof NonNullable<SyntheticModelConfig["thinkingLevelMap"]>;
/**
 * A `Map` rather than a plain object so inherited keys such as `constructor`,
 * `toString`, or `__proto__` in a catalog effort list never resolve to a level.
 */
const REASONING_EFFORT_LEVELS = new Map<string, SyntheticThinkingLevel>([
	["none", "off"],
	["off", "off"],
	["minimal", "minimal"],
	["low", "low"],
	["medium", "medium"],
	["high", "high"],
	["xhigh", "xhigh"],
	["max", "max"],
]);

export function createReasoningOverrides(efforts: readonly string[]): SyntheticModelOverrides | undefined {
	const thinkingLevelMap: NonNullable<SyntheticModelConfig["thinkingLevelMap"]> = {
		off: null,
		minimal: null,
		low: null,
		medium: null,
		high: null,
		xhigh: null,
		max: null,
	};
	let hasKnownEffort = false;

	for (const rawEffort of efforts) {
		if (typeof rawEffort !== "string") continue;
		const effort = rawEffort.trim();
		const level = REASONING_EFFORT_LEVELS.get(effort.toLowerCase());
		if (!level) continue;
		thinkingLevelMap[level] = effort;
		hasKnownEffort = true;
	}

	if (!hasKnownEffort) return undefined;
	return {
		reasoning: true,
		compat: {
			...SYNTHETIC_COMPAT,
			supportsReasoningEffort: true,
		},
		thinkingLevelMap,
	};
}

/** Aliases can change targets, so only a live row can establish their effort controls. */
export function getSyntheticModelOverrides(
	modelId: string,
	model?: SyntheticModel,
	pinned?: ReadonlyMap<string, SyntheticModelOverrides>,
): SyntheticModelOverrides {
	const bare = { compat: SYNTHETIC_COMPAT };
	if (model?.supported_features && !model.supported_features.includes("reasoning")) return bare;
	const efforts = model?.reasoning_parameters?.efforts;
	if (efforts !== undefined) {
		return Array.isArray(efforts) ? (createReasoningOverrides(efforts) ?? bare) : bare;
	}

	let target = modelId;
	if (modelId.startsWith("syn:") || modelId.startsWith("infinite:")) {
		const hf = model?.hugging_face_id;
		if (!hf || typeof hf !== "string" || hf.includes(":")) return bare;
		target = `hf:${hf}`;
	}
	const known = target.startsWith("hf:") ? pinned?.get(target) : undefined;
	if (!known?.thinkingLevelMap) return bare;
	return { reasoning: true, compat: known.compat, thinkingLevelMap: known.thinkingLevelMap };
}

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

export interface FetchSyntheticCatalogOptions {
	signal?: AbortSignal;
	timeoutMs?: number;
	formatHttpError?: (status: number, statusText: string, body: string) => string;
}

export type FetchSyntheticModelsResult =
	| { source: "live"; models: SyntheticModelConfig[]; rows: SyntheticModel[] }
	| { source: "fallback"; models: SyntheticModelConfig[] };

/**
 * Fetch the raw model catalog from the Synthetic API.
 * Throws on HTTP, network, timeout, or malformed-payload errors.
 */
export async function fetchSyntheticCatalog(
	apiKey?: string,
	options: FetchSyntheticCatalogOptions = {},
): Promise<SyntheticModel[]> {
	const headers: Record<string, string> = {
		Accept: "application/json",
	};

	// API key is optional for model listing (public endpoint)
	if (apiKey) {
		headers.Authorization = `Bearer ${apiKey}`;
	}

	const data = await fetchJsonWithTimeout<SyntheticModelsResponse>(
		SYNTHETIC_MODELS_ENDPOINT,
		{ headers, signal: options.signal },
		{
			timeoutMs: options.timeoutMs,
			label: "Synthetic models",
			formatHttpError:
				options.formatHttpError ?? ((status, statusText) => `Failed to fetch models: ${status} ${statusText}`),
		},
	);

	if (!Array.isArray(data?.data)) {
		throw new Error("Invalid Synthetic models response: expected data array");
	}

	return data.data;
}

/**
 * Transform raw Synthetic catalog rows into pi provider model configurations.
 */
export function toSyntheticModelConfigs(
	rows: readonly SyntheticModel[],
	previous: readonly SyntheticModelConfig[] = [],
): SyntheticModelConfig[] {
	const pinned = new Map<string, SyntheticModelOverrides>(
		previous.filter((m) => m.id.startsWith("hf:")).map((m) => [m.id, m]),
	);
	// Resolve pinned controls first so alias results do not depend on catalog order.
	for (const row of rows) {
		if (row.always_on === true && typeof row.id === "string" && row.id.startsWith("hf:")) {
			pinned.set(row.id, getSyntheticModelOverrides(row.id, row, pinned));
		}
	}
	const ids = new Set<string>();
	const models: SyntheticModelConfig[] = [];

	for (const model of rows) {
		// Only include always-on models.
		// Treat null/missing supported_features as "all features supported"
		// since the API only populates this field for Synthetic-hosted models.
		if (model.always_on !== true) continue;
		if (model.supported_features != null && !Array.isArray(model.supported_features))
			throw new Error("Invalid model features");
		if (model.supported_features && !model.supported_features.includes("tools")) continue;

		const modelId = model.id;
		if (typeof modelId !== "string" || !modelId.trim() || ids.has(modelId))
			throw new Error("Invalid or duplicate Synthetic model id");
		ids.add(modelId);
		const displayName = model.name || model.hugging_face_id || modelId;
		if (typeof displayName !== "string" || (model.input_modalities != null && !Array.isArray(model.input_modalities)))
			throw new Error("Invalid Synthetic model metadata");
		for (const limit of [model.context_length, model.max_output_length]) {
			if (limit != null && (!Number.isSafeInteger(limit) || limit <= 0))
				throw new Error("Invalid Synthetic token limit");
		}

		// Parse input modalities
		const input: ("text" | "image")[] = ["text"];
		if (model.input_modalities?.includes("image")) {
			input.push("image");
		}

		// Detect reasoning capability
		const reasoning = model.supported_features?.includes("reasoning") ?? false;

		models.push({
			id: modelId,
			name: displayName,
			reasoning,
			input,
			cost: {
				input: parsePrice(model.pricing?.prompt),
				output: parsePrice(model.pricing?.completion),
				cacheRead: parsePrice(model.pricing?.input_cache_reads),
				cacheWrite: parsePrice(model.pricing?.input_cache_writes),
			},
			contextWindow: model.context_length || 128000,
			maxTokens: model.max_output_length || 32768,
			...(pinned.get(modelId) ?? getSyntheticModelOverrides(modelId, model, pinned)),
		});
	}

	return models;
}

/**
 * Fetch models from Synthetic API with an indicator of whether the result came
 * from the live catalog or the offline fallback list.
 */
export async function fetchSyntheticModelsWithSource(
	apiKey?: string,
	options: FetchSyntheticModelsOptions = {},
): Promise<FetchSyntheticModelsResult> {
	try {
		const rows = await fetchSyntheticCatalog(apiKey, { timeoutMs: options.timeoutMs, signal: options.signal });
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

		return { models, source: "live", rows };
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

/**
 * Last resort for an empty Pi store when live discovery fails. These estimates
 * let Pi register stable routes without guessing an alias's reasoning efforts.
 */
export function getFallbackModels(): SyntheticModelConfig[] {
	return [
		{
			id: "syn:large:text",
			name: "syn:large:text",
			reasoning: true,
			input: ["text", "image"],
			cost: {
				input: 0.6,
				output: 1.2,
				cacheRead: 0.03,
				cacheWrite: 0,
			},
			contextWindow: 524288,
			maxTokens: 65536,
			compat: SYNTHETIC_COMPAT,
		},
		{
			id: "syn:small:text",
			name: "syn:small:text",
			reasoning: true,
			input: ["text"],
			cost: {
				input: 0.1,
				output: 0.5,
				cacheRead: 0.02,
				cacheWrite: 0,
			},
			contextWindow: 196608,
			maxTokens: 65536,
			compat: SYNTHETIC_COMPAT,
		},
		{
			id: "syn:large:vision",
			name: "syn:large:vision",
			reasoning: true,
			input: ["text", "image"],
			cost: {
				input: 2,
				output: 10,
				cacheRead: 0.2,
				cacheWrite: 0,
			},
			contextWindow: 524288,
			maxTokens: 65536,
			compat: SYNTHETIC_COMPAT,
		},
		{
			id: "syn:small:vision",
			name: "syn:small:vision",
			reasoning: true,
			input: ["text", "image"],
			cost: {
				input: 0.08,
				output: 0.4,
				cacheRead: 0.02,
				cacheWrite: 0,
			},
			contextWindow: 1024000,
			maxTokens: 65536,
			compat: SYNTHETIC_COMPAT,
		},
		{
			id: INFINITE_SMALL_VISION_MODEL_ID,
			name: "infinite:small:vision",
			reasoning: true,
			input: ["text", "image"],
			cost: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
			},
			contextWindow: 524288,
			maxTokens: 65536,
			compat: SYNTHETIC_COMPAT,
		},
	];
}
