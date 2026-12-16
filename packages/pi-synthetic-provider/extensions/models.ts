/**
 * Model fetching and fallback data for the Synthetic provider.
 */

import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { SYNTHETIC_COMPAT, SYNTHETIC_MODELS_ENDPOINT } from "./config.js";
import { parsePrice } from "./formatting.js";
import { fetchJsonWithTimeout } from "./http.js";
import type { SyntheticModel, SyntheticModelsResponse } from "./types.js";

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
type SyntheticReasoningEffort = "none" | "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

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

function createReasoningOverrides(efforts: readonly SyntheticReasoningEffort[]): SyntheticModelOverrides;
function createReasoningOverrides(efforts: readonly string[]): SyntheticModelOverrides | undefined;
function createReasoningOverrides(efforts: readonly string[]): SyntheticModelOverrides | undefined {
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

/**
 * Hardcoded reasoning-effort fallbacks for startup when the live catalog cannot
 * be fetched. Values mirror the authenticated catalog's
 * `reasoning_parameters.efforts`; live rows override these snapshots.
 *
 * Kimi K3.1 Pro, GLM 5.3, and GLM 5.3-Flash always reason and only accept
 * `low`, `high`, and `max`, so `off` is deliberately unavailable. Qwen 3.8-27B
 * and Inkling 2 Mini have no `none` either and top out at `xhigh`, so `off`,
 * `high`, and `max` are unavailable. Both DeepSeek V4.1-Flash snapshots skip `minimal` and `medium`.
 */
const GLM_5_3_REASONING_OVERRIDES = createReasoningOverrides(["low", "high", "max"]);
const GLM_5_3_FLASH_REASONING_OVERRIDES = createReasoningOverrides(["low", "high", "max"]);
const DEEPSEEK_V4_1_FLASH_REASONING_OVERRIDES = createReasoningOverrides(["none", "low", "high", "xhigh", "max"]);
const GLM_4_7_FLASH_REASONING_OVERRIDES = createReasoningOverrides(["none", "low", "medium", "high"]);
const GPT_OSS_120B_REASONING_OVERRIDES = createReasoningOverrides(["none", "low", "medium", "high"]);
const AMAZON_ERGO_REASONING_OVERRIDES = createReasoningOverrides(["low", "medium", "high", "xhigh", "max"]);
const KIMI_K3_1_PRO_REASONING_OVERRIDES = createReasoningOverrides(["low", "high", "max"]);
const QWEN_3_8_27B_REASONING_OVERRIDES = createReasoningOverrides(["low", "medium", "xhigh"]);
const INKLING_2_MINI_REASONING_OVERRIDES = createReasoningOverrides(["low", "medium", "xhigh"]);

/**
 * A `Map` rather than a plain object: `REASONING_OVERRIDES[modelId]` on an object
 * literal resolves inherited keys, so a catalog id of `constructor` or `toString`
 * would return a truthy non-override and be spread into a model config.
 */
const REASONING_OVERRIDES = new Map<string, SyntheticModelOverrides>([
	[GLM_5_3_MODEL_ID, GLM_5_3_REASONING_OVERRIDES],
	[GLM_5_3_FLASH_MODEL_ID, GLM_5_3_FLASH_REASONING_OVERRIDES],
	[DEEPSEEK_V4_1_FLASH_1214_MODEL_ID, DEEPSEEK_V4_1_FLASH_REASONING_OVERRIDES],
	[DEEPSEEK_V4_1_FLASH_1017_MODEL_ID, DEEPSEEK_V4_1_FLASH_REASONING_OVERRIDES],
	[GLM_4_7_FLASH_MODEL_ID, GLM_4_7_FLASH_REASONING_OVERRIDES],
	[GPT_OSS_120B_MODEL_ID, GPT_OSS_120B_REASONING_OVERRIDES],
	[AMAZON_ERGO_MODEL_ID, AMAZON_ERGO_REASONING_OVERRIDES],
	[KIMI_K3_1_PRO_MODEL_ID, KIMI_K3_1_PRO_REASONING_OVERRIDES],
	[QWEN_3_8_27B_MODEL_ID, QWEN_3_8_27B_REASONING_OVERRIDES],
	[INKLING_2_MINI_MODEL_ID, INKLING_2_MINI_REASONING_OVERRIDES],
]);

/** Synthetic's rotating alias prefixes, e.g. `syn:large:vision` and `infinite:small:vision`. */
const PERMALINK_ID_PREFIXES = ["syn:", "infinite:"] as const;

/**
 * Resolve the reasoning-effort overrides for a catalog id.
 *
 * A live catalog row's `reasoning_parameters.efforts` is authoritative and is
 * converted into an exact pi thinking-level map. Unsupported levels are marked
 * `null`, so the selector only exposes values Synthetic says the route accepts.
 *
 * When live effort metadata is absent, pinned `hf:*` ids use the hardcoded
 * startup snapshots above. Permalink `syn:*` ids then resolve through the row's
 * `hugging_face_id`, which names their current target.
 *
 * Resolution fails closed. An explicit non-reasoning capability list, an empty
 * or unrecognized live effort list, or an unknown permalink target yields shared
 * compat and emits no `reasoning_effort`. Sending a rejected value can fail the
 * entire request, which is worse than using the server-side default.
 *
 * The `model` parameter is optional so existing single-argument callers — the
 * fallback catalog and any deep-import consumer — keep working unchanged.
 */
export function getSyntheticModelOverrides(modelId: string, model?: SyntheticModel): SyntheticModelOverrides {
	const declaresNoReasoning =
		model && Array.isArray(model.supported_features) && !model.supported_features.includes("reasoning");
	if (declaresNoReasoning) {
		return { compat: SYNTHETIC_COMPAT };
	}

	const advertisedEfforts = model?.reasoning_parameters?.efforts;
	if (Array.isArray(advertisedEfforts)) {
		return createReasoningOverrides(advertisedEfforts) ?? { compat: SYNTHETIC_COMPAT };
	}

	const direct = REASONING_OVERRIDES.get(modelId);
	if (direct) {
		return direct;
	}

	if (model && PERMALINK_ID_PREFIXES.some((prefix) => modelId.startsWith(prefix))) {
		const target = model.hugging_face_id;
		if (typeof target === "string" && target && !target.includes(":")) {
			const aliased = REASONING_OVERRIDES.get(`hf:${target}`);
			if (aliased) {
				return aliased;
			}
		}
	}

	return { compat: SYNTHETIC_COMPAT };
}

export interface FetchSyntheticModelsOptions {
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
	timeoutMs?: number;
	formatHttpError?: (status: number, statusText: string, body: string) => string;
}

export interface FetchSyntheticModelsResult {
	models: SyntheticModelConfig[];
	source: "live" | "fallback";
}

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
		{ headers },
		{
			timeoutMs: options.timeoutMs,
			label: "Synthetic models",
			formatHttpError:
				options.formatHttpError ??
				((status, statusText, body) => `Failed to fetch models: ${status} ${statusText} - ${body}`),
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
export function toSyntheticModelConfigs(rows: readonly SyntheticModel[]): SyntheticModelConfig[] {
	const models: SyntheticModelConfig[] = [];

	for (const model of rows) {
		// Only include always-on models.
		// Treat null/missing supported_features as "all features supported"
		// since the API only populates this field for Synthetic-hosted models.
		if (!model.always_on) continue;
		if (model.supported_features && !model.supported_features.includes("tools")) continue;

		const modelId = model.id; // e.g., "hf:moonshotai/Kimi-K3.1-Pro"
		const displayName = model.name || model.hugging_face_id || modelId;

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
			...getSyntheticModelOverrides(modelId, model),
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
		const rows = await fetchSyntheticCatalog(apiKey, { timeoutMs: options.timeoutMs });
		const models = toSyntheticModelConfigs(rows);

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

		return { models, source: "live" };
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
 * Fallback models if API fetch fails.
 * Data sourced from: GET https://api.synthetic.new/openai/v1/models
 * Model metadata last updated: 2026-12-15
 * Reasoning efforts last updated: 2026-12-15
 *
 * Mirrors the live `always_on` catalog. The `syn:*` permalinks are stable
 * aliases Synthetic re-points as models rotate: `syn:large:vision` resolves to
 * Kimi K3.1 Pro, `syn:large:text` to DeepSeek V4.1-Flash 10/17, `syn:small:vision`
 * to Inkling 2 Mini, and `syn:small:text` to GLM 4.7-Flash. `infinite:small:vision`
 * is a zero-priced route that currently serves DeepSeek V4.1-Flash 10/17.
 *
 * Pricing format: $/million tokens. `cacheRead` tracks the catalog's
 * `input_cache_reads` rate, which is well below the input rate on every model
 * with a nonzero input price.
 *
 * The `syn:*` and `infinite:*` entries deliberately carry no `thinkingLevelMap`. Offline there is
 * no catalog row naming the permalink's current target, so any effort map here
 * would be a guess that goes stale the moment Synthetic re-points the alias — and
 * a wrong map fails every request with HTTP 400 rather than merely running at the
 * default effort. Live discovery resolves permalinks properly via
 * `reasoning_parameters.efforts` or `hugging_face_id`; see `getSyntheticModelOverrides`.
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
		{
			id: GPT_OSS_120B_MODEL_ID,
			name: "openai/gpt-oss-120b",
			reasoning: true,
			input: ["text"],
			cost: {
				input: 0.1,
				output: 0.1,
				cacheRead: 0.02,
				cacheWrite: 0,
			},
			contextWindow: 131072,
			maxTokens: 65536,
			...getSyntheticModelOverrides(GPT_OSS_120B_MODEL_ID),
		},
		{
			id: AMAZON_ERGO_MODEL_ID,
			name: "Amazon-FMR/Ergo",
			reasoning: true,
			input: ["text"],
			cost: {
				input: 1,
				output: 3,
				cacheRead: 0.03,
				cacheWrite: 0,
			},
			contextWindow: 524288,
			maxTokens: 65536,
			...getSyntheticModelOverrides(AMAZON_ERGO_MODEL_ID),
		},
		{
			id: GLM_5_3_MODEL_ID,
			name: "zai-org/GLM-5.3",
			reasoning: true,
			input: ["text"],
			cost: {
				input: 1.4,
				output: 4.4,
				cacheRead: 0.26,
				cacheWrite: 0,
			},
			contextWindow: 524288,
			maxTokens: 65536,
			...getSyntheticModelOverrides(GLM_5_3_MODEL_ID),
		},
		{
			id: GLM_5_3_FLASH_MODEL_ID,
			name: "zai-org/GLM-5.3-Flash",
			reasoning: true,
			input: ["text", "image"],
			cost: {
				input: 0.15,
				output: 0.5,
				cacheRead: 0.04,
				cacheWrite: 0,
			},
			contextWindow: 524288,
			maxTokens: 65536,
			...getSyntheticModelOverrides(GLM_5_3_FLASH_MODEL_ID),
		},
		{
			id: DEEPSEEK_V4_1_FLASH_1214_MODEL_ID,
			name: "deepseek-ai/DeepSeek-V4.1-Flash-1214",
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
			...getSyntheticModelOverrides(DEEPSEEK_V4_1_FLASH_1214_MODEL_ID),
		},
		{
			id: DEEPSEEK_V4_1_FLASH_1017_MODEL_ID,
			name: "deepseek-ai/DeepSeek-V4.1-Flash-1017",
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
			...getSyntheticModelOverrides(DEEPSEEK_V4_1_FLASH_1017_MODEL_ID),
		},
		{
			id: KIMI_K3_1_PRO_MODEL_ID,
			name: "moonshotai/Kimi-K3.1-Pro",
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
			...getSyntheticModelOverrides(KIMI_K3_1_PRO_MODEL_ID),
		},
		{
			id: QWEN_3_8_27B_MODEL_ID,
			name: "Qwen/Qwen3.8-27B",
			reasoning: true,
			input: ["text", "image"],
			cost: {
				input: 0.45,
				output: 2.2,
				cacheRead: 0.09,
				cacheWrite: 0,
			},
			contextWindow: 262144,
			maxTokens: 65536,
			...getSyntheticModelOverrides(QWEN_3_8_27B_MODEL_ID),
		},
		{
			id: INKLING_2_MINI_MODEL_ID,
			name: "thinkingmachines/Inkling-2-Mini",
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
			...getSyntheticModelOverrides(INKLING_2_MINI_MODEL_ID),
		},
		{
			id: GLM_4_7_FLASH_MODEL_ID,
			name: "zai-org/GLM-4.7-Flash",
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
			...getSyntheticModelOverrides(GLM_4_7_FLASH_MODEL_ID),
		},
	];
}
