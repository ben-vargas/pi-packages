import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { ProviderConfig } from "@earendil-works/pi-coding-agent";
import { SYNTHETIC_API_BASE_URL, SYNTHETIC_COMPAT, SYNTHETIC_MODELS_FETCH_TIMEOUT_MS } from "./config.js";
import {
	createReasoningOverrides,
	type FetchSyntheticModelsResult,
	fetchSyntheticCatalog,
	type SyntheticModelConfig,
	toSyntheticModelConfigs,
} from "./models.js";

type Refresh = NonNullable<ProviderConfig["refreshModels"]>;
type Store = NonNullable<Parameters<Refresh>[0]["stored"]>;
const endpoint = { provider: "synthetic", api: "openai-completions", baseUrl: SYNTHETIC_API_BASE_URL } as const;

export function isOffline(): boolean {
	return /^(1|true|yes)$/i.test(process.env.PI_OFFLINE ?? "");
}

// Recognize a changed login without retaining the key or writing its hash to Pi's store.
function keyHash(key?: string) {
	return key ? createHash("sha256").update(key).digest("hex") : undefined;
}

// Rebuild the config from data fields only. Headers, endpoints, and compatibility
// flags always come from this extension, never from a previous registration.
function restore(stored: Store | undefined): SyntheticModelConfig[] {
	const models: SyntheticModelConfig[] = [];
	const ids = new Set<string>();
	if (!stored || !Array.isArray(stored.models as unknown)) return models;
	for (const row of stored.models) {
		if (
			!row ||
			typeof row !== "object" ||
			row.provider !== endpoint.provider ||
			row.api !== endpoint.api ||
			("type" in row && row.type !== undefined && row.type !== "chat") ||
			typeof row.id !== "string" ||
			!row.id.trim() ||
			ids.has(row.id) ||
			typeof row.name !== "string" ||
			!row.name.trim() ||
			typeof row.reasoning !== "boolean" ||
			!Array.isArray(row.input) ||
			!row.input.includes("text") ||
			!Number.isSafeInteger(row.contextWindow) ||
			row.contextWindow <= 0 ||
			!Number.isSafeInteger(row.maxTokens) ||
			row.maxTokens <= 0 ||
			!row.cost
		)
			continue;
		const { input, output, cacheRead, cacheWrite } = row.cost;
		if (![input, output, cacheRead, cacheWrite].every((rate) => Number.isFinite(rate) && rate >= 0)) continue;
		ids.add(row.id);
		// Cached alias effort maps could describe a different target by now.
		const levels = row.thinkingLevelMap;
		const overrides =
			row.reasoning && row.id.startsWith("hf:") && levels && typeof levels === "object" && !Array.isArray(levels)
				? createReasoningOverrides(Object.values(levels).filter((v): v is string => typeof v === "string"))
				: undefined;
		models.push({
			id: row.id,
			name: row.name,
			reasoning: row.reasoning,
			input: row.input.includes("image") ? ["text", "image"] : ["text"],
			contextWindow: row.contextWindow,
			maxTokens: row.maxTokens,
			cost: { input, output, cacheRead, cacheWrite },
			compat: SYNTHETIC_COMPAT,
			...overrides,
		});
	}
	return models;
}

/**
 * Pi calls refreshModels with allowNetwork=false before resolving defaults,
 * scopes and resumed sessions. Publish only successful discoveries, once per
 * registration. A later cache-only pass must never downgrade a live catalog.
 */
export function createCatalog(startup: FetchSyntheticModelsResult) {
	let current = startup.models;
	let pending = startup.source === "live" ? startup : undefined;
	let hasLive = startup.source === "live";
	let lastKeyHash: string | undefined;
	const refreshModels: Refresh = async (context) => {
		if (context.signal.aborted) return current;
		const cached = restore(context.stored);
		if (!hasLive && cached.length) current = cached;

		// A successful public lookup doesn't cover login, account changes or
		// recovery after a failed authenticated session_start.
		const discovery = pending;
		const key = context.credential?.type === "api_key" ? context.credential.key : undefined;
		const hash = context.allowNetwork ? keyHash(key) : undefined;
		const fetchLive =
			context.allowNetwork && !isOffline() && (context.force || !hasLive || (hash && hash !== lastKeyHash));
		const rows = fetchLive
			? await fetchSyntheticCatalog(key, {
					signal: context.signal,
					timeoutMs: SYNTHETIC_MODELS_FETCH_TIMEOUT_MS,
				})
			: discovery?.rows;
		if (!rows || context.signal.aborted || pending !== discovery) return current;
		const models = toSyntheticModelConfigs(rows, cached.length ? cached : current);
		if (!models.length) return current;
		// The public catalog cannot establish that an account-only pin was retired.
		// Honor explicit exclusions, and prune missing pins on authenticated discovery.
		const authenticated = fetchLive ? Boolean(key) : discovery?.authenticated;
		if (!authenticated) {
			const listed = new Set(rows.map((row) => row?.id));
			models.push(...cached.filter((model) => model.id.startsWith("hf:") && !listed.has(model.id)));
		}
		const persist: Store = { models: models.map((model) => ({ ...model, ...endpoint })), checkedAt: Date.now() };
		// Retained account pins may appear in a different position on public
		// startup. Keep the live order, but don't rewrite Pi's file for order alone.
		const stored = context.stored?.models;
		const byId = new Map(persist.models.map((model) => [model.id, model]));
		const unchanged =
			stored?.length === models.length &&
			cached.length === models.length &&
			stored.every((model) => isDeepStrictEqual(model, byId.get(model.id)));
		if (!unchanged) {
			try {
				if (!(await context.publish({ persist }))) return current;
			} catch (error) {
				// Pi also runs cache-only passes while synchronizing credentials. A
				// failed disk write must not prevent login or poison the next pass.
				if (context.force || context.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
					throw error;
				}
			}
		}
		if (!context.signal.aborted && pending === discovery) {
			current = models;
			hasLive = true;
			if (fetchLive) lastKeyHash = hash;
			pending = undefined;
		}
		return current;
	};

	return {
		get models() {
			return current;
		},
		get config(): ProviderConfig {
			return {
				baseUrl: endpoint.baseUrl,
				apiKey: "$SYNTHETIC_API_KEY",
				api: endpoint.api,
				models: current,
				refreshModels,
			};
		},
		update(result: FetchSyntheticModelsResult, apiKey: string | undefined) {
			if (result.source === "live") {
				current = result.models;
				hasLive = true;
				lastKeyHash = keyHash(apiKey);
				pending = result;
			}
		},
	};
}
