/**
 * What is left of an Ollama Cloud plan (`/api/balance`), and what was used of it (`/api/usage`), for both apps.
 *
 * Every plan is read: older ones with a session and a weekly limit, those with monthly credits, and accounts that only buy
 * credits. The answers come from the network and have changed before, so each number is checked, and an answer that holds
 * none of what it should is an error rather than an empty plan.
 */

import { isRecord, requestOllamaCloud } from "./http.ts";

/** How long Ollama has to answer. */
const TIMEOUT_MS = 10_000;

/** A limit of an older plan: percent left, and when it is full again (epoch milliseconds; `undefined`: not said). */
export interface PlanLimit {
	readonly percentLeft: number;
	readonly resetsAt: number | undefined;
}

export interface OllamaCloudBalance {
	/** An older plan's limits. */
	readonly session?: PlanLimit;
	readonly weekly?: PlanLimit;
	/** The credits of a plan's month, in US dollars. */
	readonly monthly?: { readonly left: number; readonly allowance: number; readonly renewsAt: number | undefined };
	/** Bought credits left, in US dollars; for an account without a plan also when there are none. */
	readonly purchased?: number;
}

export interface UsedAmount {
	readonly requests: number;
	/** US dollars and tokens: not said for older plans. */
	readonly cost?: number;
	readonly tokens?: number;
}

export interface OllamaCloudUsage {
	readonly total: UsedAmount;
	/** The models used most, the most used first; the rest of them together as `other`. */
	readonly models: readonly (UsedAmount & { readonly model: string })[];
	readonly other?: UsedAmount;
}

/** Reads what is left of the plan of `key`'s account. */
export async function fetchBalance(key: string, signal?: AbortSignal): Promise<OllamaCloudBalance> {
	const balance = balanceOf(await requestOllamaCloud("/api/balance", { key, signal: within(signal) }));
	if (balance === undefined) throw new Error("Ollama Cloud's balance couldn't be read");
	return balance;
}

/** Reads what the person of `key` used in the last seven days and today, by model. */
export async function fetchUsage(key: string, signal?: AbortSignal): Promise<OllamaCloudUsage> {
	const usage = usageOf(
		await requestOllamaCloud("/api/usage?range=7d&group_by=model", { key, signal: within(signal) }),
	);
	// Its models' names are Ollama's text: one that quotes the key is no usage.
	if (usage === undefined || JSON.stringify(usage).includes(key)) {
		throw new Error("Ollama Cloud's usage couldn't be read");
	}
	return usage;
}

function within(signal: AbortSignal | undefined): AbortSignal {
	const timeout = AbortSignal.timeout(TIMEOUT_MS);
	return signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
}

/** `/api/balance`'s `answer`; `undefined` when it is none. */
export function balanceOf(answer: unknown): OllamaCloudBalance | undefined {
	if (!isRecord(answer)) return undefined;
	const included = isRecord(answer.included) ? answer.included : {};
	const session = limitOf(included.session);
	const weekly = limitOf(included.weekly);
	const allowance = amountOf(included.allowance_usd);
	const left = amountOf(included.balance_usd);
	const monthly =
		allowance !== undefined && allowance > 0 && left !== undefined
			? {
					left: Math.min(left, allowance),
					allowance,
					renewsAt: timeOf(isRecord(included.period) ? included.period.until : undefined),
				}
			: undefined;
	const planned = session !== undefined || weekly !== undefined || monthly !== undefined;
	const bought = isRecord(answer.purchased) ? amountOf(answer.purchased.balance_usd) : undefined;
	if (!planned && bought === undefined) return undefined;
	return {
		...(session === undefined ? {} : { session }),
		...(weekly === undefined ? {} : { weekly }),
		...(monthly === undefined ? {} : { monthly }),
		...(bought === undefined || (planned && bought === 0) ? {} : { purchased: bought }),
	};
}

/** `/api/usage`'s `answer`, grouped by model; `undefined` when it is none. */
export function usageOf(answer: unknown): OllamaCloudUsage | undefined {
	if (!isRecord(answer) || !isRecord(answer.totals)) return undefined;
	const total = usedOf(answer.totals);
	if (total === undefined) return undefined;
	const groups = Array.isArray(answer.totals.groups) ? (answer.totals.groups as unknown[]) : [];
	const models = groups.flatMap((group) => {
		const used = usedOf(group);
		const model = isRecord(group) ? group.model : undefined;
		// A name people read: nothing long or strange from the network.
		return used === undefined || typeof model !== "string" || !/^[\w.:/-]{1,100}$/.test(model)
			? []
			: [{ model, ...used }];
	});
	const other = usedOf(answer.totals.remainder);
	return { total, models, ...(other === undefined || other.requests === 0 ? {} : { other }) };
}

function limitOf(value: unknown): PlanLimit | undefined {
	if (!isRecord(value) || typeof value.remaining_percent !== "number" || !Number.isFinite(value.remaining_percent)) {
		return undefined;
	}
	return { percentLeft: Math.min(100, Math.max(0, value.remaining_percent)), resetsAt: timeOf(value.resets_at) };
}

function usedOf(value: unknown): UsedAmount | undefined {
	if (!isRecord(value)) return undefined;
	const requests = amountOf(value.request_count);
	if (requests === undefined) return undefined;
	const cost = amountOf(value.usage_usd);
	const input = amountOf(value.input_tokens);
	const output = amountOf(value.output_tokens);
	return {
		requests,
		...(cost === undefined ? {} : { cost }),
		// Cached input is part of the input.
		...(input === undefined || output === undefined ? {} : { tokens: input + output }),
	};
}

/** More of anything than an account has: a number above it is none. */
const MOST = 1e15;

function amountOf(value: unknown): number | undefined {
	return typeof value === "number" && value >= 0 && value <= MOST ? value : undefined;
}

function timeOf(value: unknown): number | undefined {
	const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
	return Number.isFinite(at) && at > 0 ? at : undefined;
}
