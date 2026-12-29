/**
 * Synthetic's model catalog: its endpoints, fetching it, checking its rows and mapping them to model definitions.
 *
 * Host-neutral, and one file on purpose: it imports nothing, so it needs no import style of its own and runs
 * unchanged in any host that copies it.
 */

// =============================================================================
// Endpoints & Compatibility
// =============================================================================

export const SYNTHETIC_API_BASE_URL = "https://api.synthetic.new/openai/v1";
export const SYNTHETIC_MODELS_ENDPOINT = `${SYNTHETIC_API_BASE_URL}/models`;

/** Shared compat flags for all Synthetic models (OpenAI-compatible API). */
export const SYNTHETIC_COMPAT = {
	supportsDeveloperRole: false,
	supportsReasoningEffort: false,
	supportsStrictMode: false,
	supportsUsageInStreaming: false,
	supportsStore: false,
	maxTokensField: "max_tokens",
	requiresToolResultName: true,
} as const;

// =============================================================================
// Catalog API
// =============================================================================

export interface SyntheticModel {
	id: string;
	hugging_face_id: string;
	name: string;
	alias_of?: string | null;
	input_modalities: string[];
	output_modalities: string[];
	context_length: number;
	max_output_length: number;
	pricing: {
		prompt?: string;
		completion?: string;
		input_cache_reads?: string;
		input_cache_writes?: string;
	};
	supported_features?: string[];
	reasoning_parameters?: {
		efforts?: string[];
	};
	always_on?: boolean;
	provider?: string;
	datacenters?: { country_code: string }[];
}

export interface SyntheticModelsResponse {
	data: SyntheticModel[];
}

// =============================================================================
// HTTP
// =============================================================================

export interface FetchJsonWithTimeoutOptions {
	timeoutMs?: number;
	label: string;
	formatHttpError?: (status: number, statusText: string, body: string) => string;
}

/**
 * Fetch JSON from an endpoint with a single deadline covering both the network
 * request and reading/parsing the response body (including error bodies).
 *
 * Uses `Promise.race` with an `AbortController` so timeouts remain deterministic
 * even if a stubbed or stalled fetch/body promise ignores `AbortSignal`, while
 * still honoring any caller-supplied `init.signal`.
 */
export async function fetchJsonWithTimeout<T>(
	url: string,
	init: RequestInit,
	options: FetchJsonWithTimeoutOptions,
): Promise<T> {
	const { timeoutMs, label, formatHttpError } = options;

	const run = async (signal?: AbortSignal): Promise<T> => {
		const response = await fetch(url, signal ? { ...init, signal } : init);

		if (!response.ok) {
			const errorText = typeof response.text === "function" ? await response.text() : "";
			const message = formatHttpError
				? formatHttpError(response.status, response.statusText, errorText)
				: `Failed to fetch ${label}: ${response.status} ${response.statusText}${errorText ? ` - ${errorText}` : ""}`;
			throw new Error(message);
		}

		return (await response.json()) as T;
	};

	if (timeoutMs === undefined) {
		return run();
	}

	const callerSignal = init.signal;
	if (callerSignal?.aborted) {
		const reason = callerSignal.reason ?? new DOMException("The operation was aborted.", "AbortError");
		throw reason instanceof Error ? reason : new Error(String(reason));
	}

	const controller = new AbortController();
	let timeoutId: ReturnType<typeof setTimeout> | undefined;
	let onCallerAbort: (() => void) | undefined;

	const operation = run(controller.signal);
	// Prevent an unhandled rejection if the timeout/caller abort wins and aborting rejects `operation` later.
	operation.catch(() => {});

	const raceAbort = new Promise<never>((_, reject) => {
		timeoutId = setTimeout(() => {
			controller.abort();
			reject(new Error(`Timed out fetching ${label} after ${timeoutMs}ms`));
		}, timeoutMs);

		if (callerSignal) {
			onCallerAbort = () => {
				const reason = callerSignal.reason ?? new DOMException("The operation was aborted.", "AbortError");
				controller.abort(reason);
				reject(reason instanceof Error ? reason : new Error(String(reason)));
			};
			callerSignal.addEventListener("abort", onCallerAbort, { once: true });
		}
	});

	try {
		return await Promise.race([operation, raceAbort]);
	} finally {
		if (timeoutId !== undefined) {
			clearTimeout(timeoutId);
		}
		if (callerSignal && onCallerAbort) {
			callerSignal.removeEventListener("abort", onCallerAbort);
		}
	}
}

// =============================================================================
// Prices
// =============================================================================

const PRICE_PATTERN = /^(?:\$|USD\s+)?(\d+(?:\.\d*)?|\.\d+)(?:e([+-]?\d+))?(?:\s*\/\s*(1?m))?$/i;

/**
 * Parse pricing string to cost per million tokens.
 *
 * The Synthetic API returns pricing in two formats:
 * - Per-token: "$0.00000055" or "$8e-8" (most models) → multiply by 1M to get $/M
 * - Per-million: "$1.20" or "$1.20/M" (e.g., Kimi-K2.5) → already in $/M format
 *
 * Explicit `/M` or `/1M` suffixes are always treated as per-million without scaling.
 * For unitless values, numbers < 0.001 are treated as per-token and scaled by 1M;
 * values >= 0.001 are treated as already per-million.
 */
export function parsePrice(price?: string): number {
	if (!price) return 0;
	const match = price.trim().match(PRICE_PATTERN);
	if (!match) return 0;
	const numericText = match[2] !== undefined ? `${match[1]}e${match[2]}` : match[1];
	const value = Number(numericText);
	if (!Number.isFinite(value) || value <= 0) return 0;
	const isExplicitPerMillion = match[3] !== undefined;
	if (isExplicitPerMillion) return value;
	// Per-token values are tiny (e.g., 0.00000055); per-million values are >= 0.001
	return value < 0.001 ? Number((value * 1_000_000).toPrecision(12)) : value;
}

// =============================================================================
// Models
// =============================================================================

export type SyntheticThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

/** Synthetic's compat flags, with reasoning effort on for a model whose efforts the catalog advertises. */
export type SyntheticCompat = Omit<typeof SYNTHETIC_COMPAT, "supportsReasoningEffort"> & {
	readonly supportsReasoningEffort: boolean;
};

/**
 * A chat model as Pi and Pi Roam define one, without its provider, API and address. Declared here rather than taken
 * from a host's types, so this code runs in either.
 */
export interface SyntheticModelConfig<Compat = SyntheticCompat> {
	id: string;
	name: string;
	reasoning: boolean;
	thinkingLevelMap?: Partial<Record<SyntheticThinkingLevel, string | null>>;
	input: ("text" | "image")[];
	cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
	contextWindow: number;
	maxTokens: number;
	compat?: Compat | undefined;
}

/** What the catalog's reasoning efforts add to a model. */
export type SyntheticModelOverrides<Compat = SyntheticCompat> = Pick<SyntheticModelConfig<Compat>, "compat"> &
	Partial<Pick<SyntheticModelConfig<Compat>, "reasoning" | "thinkingLevelMap">>;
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
export function getSyntheticModelOverrides<Compat = SyntheticCompat>(
	modelId: string,
	model?: SyntheticModel,
	pinned?: ReadonlyMap<string, SyntheticModelOverrides<Compat>>,
): SyntheticModelOverrides<SyntheticCompat | Compat> {
	const bare = { compat: SYNTHETIC_COMPAT };
	if (model?.supported_features && !model.supported_features.includes("reasoning")) return bare;
	const efforts = model?.reasoning_parameters?.efforts;
	if (efforts != null) {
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

export interface FetchSyntheticCatalogOptions {
	signal?: AbortSignal;
	timeoutMs?: number;
	formatHttpError?: (status: number, statusText: string, body: string) => string;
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
		{ headers, ...(options.signal === undefined ? {} : { signal: options.signal }) },
		{
			...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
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
 * Transform raw Synthetic catalog rows into model configurations. `previous`, the models known so far, supplies the
 * efforts of a pinned model whose row omits them; its compat flags are carried over as the host wrote them.
 */
export function toSyntheticModelConfigs<Compat = SyntheticCompat>(
	rows: readonly SyntheticModel[],
	previous: readonly SyntheticModelConfig<Compat>[] = [],
): SyntheticModelConfig<SyntheticCompat | Compat>[] {
	const pinned = new Map<string, SyntheticModelOverrides<SyntheticCompat | Compat>>(
		previous.filter((m) => m.id.startsWith("hf:")).map((m) => [m.id, m]),
	);
	// Validate each row before building either index. A malformed row must not
	// poison a valid sibling or supply an alias with an unsafe effort map.
	const supported = new Map<string, SyntheticModel>();
	for (const row of rows) {
		if (row?.always_on !== true || typeof row.id !== "string" || !row.id.trim() || supported.has(row.id)) continue;
		if (
			row.supported_features != null &&
			(!Array.isArray(row.supported_features) || !row.supported_features.includes("tools"))
		)
			continue;
		if (row.input_modalities != null && !Array.isArray(row.input_modalities)) continue;
		if (typeof (row.name || row.hugging_face_id || row.id) !== "string") continue;
		if (
			[row.context_length, row.max_output_length].some(
				(limit) => limit != null && (!Number.isSafeInteger(limit) || limit <= 0),
			)
		)
			continue;
		const price = row.pricing;
		if (
			[price?.prompt, price?.completion, price?.input_cache_reads, price?.input_cache_writes].some(
				(rate) => rate != null && typeof rate !== "string",
			)
		)
			continue;
		supported.set(row.id, row);
		if (row.id.startsWith("hf:")) pinned.set(row.id, getSyntheticModelOverrides(row.id, row, pinned));
	}
	const models: SyntheticModelConfig<SyntheticCompat | Compat>[] = [];
	for (const [modelId, model] of supported) {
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
			...(pinned.get(modelId) ?? getSyntheticModelOverrides(modelId, model, pinned)),
		});
	}

	return models;
}

/**
 * Last resort for a host without a saved catalog when live discovery fails. These estimates
 * give it stable routes without guessing an alias's reasoning efforts.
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
			id: "infinite:small:vision",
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
