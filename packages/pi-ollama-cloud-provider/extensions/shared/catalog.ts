/**
 * Ollama Cloud's chat models, for both apps: read live from Ollama, and turned into what Pi needs to know of them.
 *
 * Ollama says which models there are, how much they read, whether they see images, how they reason and when they retire
 * (`LiveModel`). It doesn't say how much they can write or what they cost: `facts.generated.ts` does, and only that. What
 * a model newer than those facts costs is looked up on Ollama's pricing page (`prices.ts`).
 */

import { FACTS } from "./facts.generated.ts";
import { isRecord, OLLAMA_CLOUD_HOST, OllamaCloudHttpError, requestOllamaCloud } from "./http.ts";
import { fetchPrices, isOffPeak, type OllamaCloudPrice, type OllamaCloudRates, savedPrice } from "./prices.ts";

/** The OpenAI-compatible address chat requests go to. */
export const OLLAMA_CLOUD_BASE_URL = `${OLLAMA_CLOUD_HOST}/v1`;

/** How many models' details are asked for at once. */
const DETAILS_AT_ONCE = 8;

/** How long the pricing page has: a list never waits longer for it. */
const PRICES_MS = 4_000;

/** The output limit of a model `facts.generated.ts` doesn't know: the lowest of any known one. */
export const UNKNOWN_MAX_TOKENS = 65_536;

/** A chat model as Ollama describes it now. */
export interface LiveModel {
	readonly id: string;
	readonly contextWindow: number;
	readonly images: boolean;
	/** Whether it can reason. */
	readonly reasons: boolean;
	/** The reasoning controls it takes, as Ollama names them; `undefined` where Ollama doesn't say. */
	readonly thinking?: readonly (string | boolean)[] | undefined;
	/** When Ollama removes it (ISO 8601). */
	readonly retiresOn?: string | undefined;
	/** What it costs, for a model newer than `facts.generated.ts`. */
	readonly price?: OllamaCloudPrice | undefined;
}

/** What `scripts/ollama-cloud-facts.ts` writes. */
export interface OllamaCloudFacts {
	readonly generatedAt: string;
	/** The most tokens each model can write in one answer. */
	readonly maxTokens: Readonly<Record<string, number>>;
	/** US dollars per million tokens, by the names of Ollama's pricing page: a model's, or its family's. */
	readonly prices: Readonly<Record<string, OllamaCloudPrice>>;
	/** Every model at that time, for a first start. */
	readonly models: readonly LiveModel[];
}

export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export type ThinkingLevelMap = Record<ThinkingLevel, string | null>;

/** A model as Pi uses it. */
export interface OllamaCloudModel {
	id: string;
	name: string;
	reasoning: boolean;
	thinkingLevelMap?: ThinkingLevelMap;
	input: ("text" | "image")[];
	cost: Cost;
	contextWindow: number;
	maxTokens: number;
	compat: OllamaCloudCompat;
	/** Its cost outside busy hours, in place of `regular` (`pricedAt`). Pi passes it on unread. */
	offPeak?: { regular: Cost; cost: Cost };
}

/** What a model costs, in Pi's shape: US dollars per million tokens. */
interface Cost {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
}

/**
 * How Ollama's OpenAI-compatible API differs from OpenAI's (docs.ollama.com/api/openai-compatibility). Every flag Pi
 * would otherwise guess from the address is named.
 */
export const OLLAMA_CLOUD_COMPAT = {
	supportsStore: false,
	supportsDeveloperRole: false,
	supportsStrictMode: false,
	supportsLongCacheRetention: false,
	// Asked for, or a streamed answer comes without its token counts, cached ones included.
	supportsUsageInStreaming: true,
	maxTokensField: "max_tokens",
	thinkingFormat: "openai",
	requiresToolResultName: false,
	requiresAssistantAfterToolResult: false,
	requiresThinkingAsText: false,
	requiresReasoningContentOnAssistantMessages: false,
} as const;

export type OllamaCloudCompat = typeof OLLAMA_CLOUD_COMPAT & {
	/** Whether the model takes a reasoning level: Pi sends none otherwise. */
	readonly supportsReasoningEffort: boolean;
};

/**
 * Reads every chat model that can use tools. A model listed but gone (404, 410) is left out. Anything else that fails
 * fails the whole read, so a list is never saved with models missing by accident. A model whose context size Ollama
 * doesn't say is as it was in `previous`, the list so far; a new one is left out, so it can't hold up all the others.
 *
 * Only for a model the facts don't know is the pricing page read too. The list never fails for it.
 */
export async function fetchLiveModels(signal: AbortSignal, previous: readonly LiveModel[] = []): Promise<LiveModel[]> {
	const listed = await requestOllamaCloud("/api/tags", { signal });
	if (!isRecord(listed) || !Array.isArray(listed.models)) throw new Error("Ollama Cloud's model list couldn't be read");
	const ids: string[] = [];
	for (const row of listed.models as unknown[]) {
		if (!isRecord(row) || !isModelId(row.name)) throw new Error("Ollama Cloud's model list couldn't be read");
		// What the list already says saves asking for a model that can't chat.
		if (Array.isArray(row.capabilities) && !chatsWithTools(row.capabilities)) continue;
		if (!ids.includes(row.name)) ids.push(row.name);
	}
	const found = new Map<string, LiveModel | undefined>();
	// The first failure ends the other requests: the list is lost anyway.
	const failed = new AbortController();
	const all = AbortSignal.any([signal, failed.signal]);
	let next = 0;
	const worker = async () => {
		while (next < ids.length) {
			const id = ids[next++] as string;
			try {
				const details = await requestOllamaCloud("/api/show", { body: { model: id }, signal: all });
				const model = liveModel(id, details);
				if (model === "no-context")
					found.set(
						id,
						previous.find((one) => one.id === id),
					);
				else found.set(id, model);
			} catch (error) {
				if (error instanceof OllamaCloudHttpError && (error.status === 404 || error.status === 410)) continue;
				failed.abort();
				throw error;
			}
		}
	};
	const settled = await Promise.allSettled(Array.from({ length: Math.min(DETAILS_AT_ONCE, ids.length) }, worker));
	signal.throwIfAborted();
	// The one that failed first, not those it ended.
	const reasons = settled.flatMap((one) => (one.status === "rejected" ? [one.reason as unknown] : []));
	const reason = reasons.find((one) => !(one instanceof Error && one.name === "AbortError")) ?? reasons[0];
	if (reason !== undefined) throw reason;
	const models = ids.flatMap((id) => found.get(id) ?? []);
	if (models.length === 0) throw new Error("Ollama Cloud listed no model Pi can use");
	models.sort((a, b) => a.id.localeCompare(b.id));
	return withPrices(models, signal, previous);
}

/** `models`, those newer than the facts with the pricing page's price; as in `previous` where that can't be had now. */
async function withPrices(
	models: LiveModel[],
	signal: AbortSignal,
	previous: readonly LiveModel[],
): Promise<LiveModel[]> {
	const inFacts = isKnown(FACTS);
	if (models.every(({ id }) => inFacts(id))) return models;
	const prices = await fetchPrices(AbortSignal.any([signal, AbortSignal.timeout(PRICES_MS)])).catch(() => undefined);
	const ids = new Set(models.map(({ id }) => id));
	return models.map((model) => {
		if (inFacts(model.id)) return model;
		const { price: _, ...rest } = model;
		const price =
			known(prices ?? {}, model.id, (name) => ids.has(name) || inFacts(name)) ??
			previous.find(({ id }) => id === model.id)?.price;
		return price === undefined ? rest : { ...rest, price };
	});
}

/**
 * The chat model `id` as `/api/show` describes it in `details`; `undefined` for one that can't chat with tools,
 * `no-context` for one that can but doesn't say how much it reads.
 */
export function liveModel(id: string, details: unknown): LiveModel | "no-context" | undefined {
	if (!isRecord(details) || !Array.isArray(details.capabilities)) {
		throw new Error("Ollama Cloud's model details couldn't be read");
	}
	if (!chatsWithTools(details.capabilities)) return undefined;
	const contextWindow = contextOf(details.model_info);
	if (contextWindow === undefined) return "no-context";
	const values = isRecord(details.thinking) ? details.thinking.values : undefined;
	const thinking = Array.isArray(values) ? values.filter(isThinkingValue) : undefined;
	const retiresOn = details.retirement_on;
	return {
		id,
		contextWindow,
		images: details.capabilities.includes("vision"),
		reasons: details.capabilities.includes("thinking"),
		...(thinking === undefined || thinking.length === 0 ? {} : { thinking }),
		...(isDate(retiresOn) ? { retiresOn } : {}),
	};
}

/** Models saved as JSON, read back; `undefined` where any of them isn't one, or there are none. */
export function savedModels(rows: unknown): LiveModel[] | undefined {
	if (!Array.isArray(rows)) return undefined;
	const models = new Map<string, LiveModel>();
	for (const row of rows as unknown[]) {
		if (!isRecord(row)) return undefined;
		const { id, contextWindow, images, reasons, thinking, retiresOn, price: saved } = row;
		if (!isModelId(id) || models.has(id)) return undefined;
		if (typeof contextWindow !== "number" || !Number.isSafeInteger(contextWindow) || contextWindow <= 0)
			return undefined;
		if (typeof images !== "boolean" || typeof reasons !== "boolean") return undefined;
		const values = Array.isArray(thinking) ? thinking.filter(isThinkingValue) : [];
		const price = savedPrice(saved);
		models.set(id, {
			id,
			contextWindow,
			images,
			reasons,
			...(values.length === 0 ? {} : { thinking: values }),
			...(isDate(retiresOn) ? { retiresOn } : {}),
			...(price === undefined ? {} : { price }),
		});
	}
	return models.size === 0 ? undefined : [...models.values()];
}

function isThinkingValue(value: unknown): value is string | boolean {
	return typeof value === "string" || typeof value === "boolean";
}

/** Whether `value` is a time as Ollama writes one: its day is read from its start. */
export function isDate(value: unknown): value is string {
	return typeof value === "string" && /^\d{4}-\d{2}-\d{2}(T|$)/.test(value) && Number.isFinite(Date.parse(value));
}

function chatsWithTools(capabilities: readonly unknown[]): boolean {
	return capabilities.includes("completion") && capabilities.includes("tools");
}

/** Ollama's name of a model: also what is sent to it, so nothing else passes. */
export function isModelId(value: unknown): value is string {
	return typeof value === "string" && /^[a-z0-9][\w./-]*(:[\w.-]+)?$/i.test(value) && value.length <= 200;
}

/** The context size under the model's architecture, which Ollama leaves empty for some (`.context_length`). */
function contextOf(info: unknown): number | undefined {
	if (!isRecord(info)) return undefined;
	const architecture = info["general.architecture"];
	const named = typeof architecture === "string" ? info[`${architecture}.context_length`] : undefined;
	const size = named ?? Object.entries(info).find(([key]) => key.endsWith(".context_length"))?.[1];
	return typeof size === "number" && Number.isSafeInteger(size) && size > 0 ? size : undefined;
}

/** `live` as Pi uses it, with what the facts know of it. */
export function modelOf(live: LiveModel, facts: OllamaCloudFacts = FACTS): OllamaCloudModel {
	const { map, sent } = reasoningOf(live);
	const price = priceOf(live, facts) ?? { input: 0, output: 0, cacheRead: 0 };
	const offPeak = offPeakOf(price);
	return {
		id: live.id,
		name: live.id,
		reasoning: map !== undefined,
		...(map === undefined ? {} : { thinkingLevelMap: map }),
		input: live.images ? ["text", "image"] : ["text"],
		cost: costOf(price),
		contextWindow: live.contextWindow,
		maxTokens: Math.min(known(facts.maxTokens, live.id, isKnown(facts)) ?? UNKNOWN_MAX_TOKENS, live.contextWindow),
		compat: { ...OLLAMA_CLOUD_COMPAT, supportsReasoningEffort: sent },
		...(offPeak === undefined ? {} : { offPeak }),
	};
}

function costOf({ input, output, cacheRead }: OllamaCloudRates): Cost {
	return { input, output, cacheRead, cacheWrite: 0 };
}

function offPeakOf(price: OllamaCloudPrice | undefined): OllamaCloudModel["offPeak"] {
	return price?.offPeak && { regular: costOf(price), cost: costOf(price.offPeak) };
}

/**
 * `model`, a model of `modelOf`'s as Pi hands it back for a request at `at`, with what it costs then: Pi works out an
 * answer's cost from it. A cost someone set themselves (`models.json`) stays. A model without `offPeak` may be from a
 * session older than that field: then the facts say.
 */
export function pricedAt<M extends { id: string; cost: Cost }>(model: M, at = Date.now()): M {
	if (!isOffPeak(at)) return model;
	const offPeak = (model as Pick<OllamaCloudModel, "offPeak">).offPeak ?? offPeakOf(priceOf(model));
	if (offPeak === undefined) return model;
	const { regular, cost } = offPeak;
	// Theirs may also have more than these four, such as other rates for long requests.
	const own = Object.entries(model.cost).some(([one, rate]) => rate !== regular[one as keyof Cost]);
	return own ? model : { ...model, cost };
}

/**
 * What a model costs: by the facts where they know it; else as it was looked up, or, for a dated version, as its family;
 * `undefined`: not known.
 */
export function priceOf(
	{ id, price }: Pick<LiveModel, "id" | "price">,
	facts: OllamaCloudFacts = FACTS,
): OllamaCloudPrice | undefined {
	const inFacts = isKnown(facts);
	const own = known(facts.prices, id, inFacts);
	if (inFacts(id)) return own ?? price;
	return price ?? (DATED.test(id) ? own : undefined);
}

function isKnown(facts: OllamaCloudFacts): (name: string) => boolean {
	return (name) => Object.hasOwn(facts.maxTokens, name);
}

/** A model's dated version, such as `deepseek-v4.1-flash:1214`. */
const DATED = /:\d{4,8}$/;

/**
 * What `table` has for `id`, or for its family: `deepseek-v4.1-flash` for a dated `deepseek-v4.1-flash:1214`, `gemma4` for
 * a `gemma4:31b` priced by that name. A tag that is no date is another model than the family's own (`glm-5.4:lite`), and
 * one tag's entry never stands for another's (`gpt-oss:20b` and `gpt-oss:120b`). `isModel`: whether a name is a model's.
 */
function known<T>(table: Readonly<Record<string, T>>, id: string, isModel: (name: string) => boolean): T | undefined {
	if (Object.hasOwn(table, id)) return table[id];
	const [family = ""] = id.split(":");
	const same = DATED.test(id) || !isModel(family);
	return same && Object.hasOwn(table, family) ? table[family] : undefined;
}

const LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;

/** What models take that say they reason but not how, tested against Ollama Cloud on 2026-12-29. */
const TESTED_THINKING: Readonly<Record<string, readonly (string | boolean)[]>> = {
	// It reasoned at `high` and `max`, and not at `none`.
	ergo: [false, "high", "max"],
};

/**
 * The levels Pi offers for `live`, each with what is sent for it (`null`: not offered), and whether any is `sent`. No map
 * for a model that doesn't reason.
 *
 * Only what the model takes is offered. One that can't stop reasoning has no "off": Ollama would take `none` and let it
 * reason all the same. "On" without a level is Pi's own default, medium. A model that doesn't say how it reasons, and
 * whose controls aren't known, has that one level and nothing is sent, so Pi offers no choice that does nothing.
 */
export function reasoningOf(live: Pick<LiveModel, "id" | "reasons" | "thinking">): {
	readonly map: ThinkingLevelMap | undefined;
	readonly sent: boolean;
} {
	const none = { off: null, minimal: null, low: null, medium: null, high: null, xhigh: null, max: null };
	const values = live.thinking ?? (Object.hasOwn(TESTED_THINKING, live.id) ? TESTED_THINKING[live.id] : undefined);
	if (values?.every((value) => value === false) ?? !live.reasons) return { map: undefined, sent: false };
	const map: ThinkingLevelMap = { ...none, off: values?.includes(false) ? "none" : null };
	for (const level of LEVELS) if (values?.includes(level)) map[level] = level;
	if (LEVELS.every((level) => map[level] === null)) {
		if (!values?.includes(true)) return { map: { ...none, medium: "medium" }, sent: false };
		map.medium = "medium";
	}
	return { map, sent: true };
}

/** When a model retires, as people read it: "retires Jan 7", "retired"; `undefined` for one that doesn't. */
export function retirementNotice(retiresOn: string | undefined, now = Date.now()): string | undefined {
	if (!isDate(retiresOn)) return undefined;
	const at = Date.parse(retiresOn);
	if (at <= now) return "retired";
	// The day as Ollama wrote it, whatever the reader's time zone.
	const [year, month, day] = retiresOn.slice(0, 10).split("-").map(Number) as [number, number, number];
	const farOff = at - now > 300 * 24 * 60 * 60 * 1000;
	const date = new Intl.DateTimeFormat("en-US", {
		month: "short",
		day: "numeric",
		...(farOff ? { year: "numeric" } : {}),
		timeZone: "UTC",
	});
	return `retires ${date.format(Date.UTC(year, month - 1, day))}`;
}
