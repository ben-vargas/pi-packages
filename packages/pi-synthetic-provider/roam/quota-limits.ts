// The limits in Synthetic's quota answer that count for its account, in the order people see them. The answer comes from
// the network: only numbers and times are taken from it, each checked, and one that holds none of the limits it should
// is no quota at all, so it never replaces a good one.

import { type EpochMs, epochOf, NO_TIME } from "@earendil-works/pi-roam/v1";
import {
	getToolCallBucket,
	getWeeklyLimit,
	type QuotaBucket,
	type SyntheticQuotaResponse,
} from "../extensions/shared/quota.ts";
import type { QuotaLimit } from "./quota.ts";

/** The fields of an answer that hold its limits. */
const FIELDS = [
	"subscription",
	"search",
	"freeToolCalls",
	"toolCallDiscounts",
	"planWeeklyLimit",
	"weeklyTokenLimit",
	"rollingFiveHourLimit",
] as const satisfies readonly (keyof SyntheticQuotaResponse)[];

/** More requests than any limit has: a count above it is none. */
const MOST = 1e12;

/** The limits of `answer`: none where its account has none; `undefined` when it is no quota answer. */
export function quotaLimits(answer: unknown): QuotaLimit[] | undefined {
	if (answer === null || typeof answer !== "object" || Array.isArray(answer)) return undefined;
	const quota = answer as SyntheticQuotaResponse;
	// Another answer altogether. An empty one is an account without limits.
	if (Object.keys(quota).length > 0 && !FIELDS.some((field) => Object.hasOwn(quota, field))) return undefined;
	let malformed = false;
	const limits: QuotaLimit[] = [];
	/** Adds the limit `made` of a field that says it has one; without numbers it is malformed. */
	const add = (field: unknown, made: () => QuotaLimit | "off" | undefined) => {
		if (!field) return;
		const limit = made();
		if (limit === undefined) malformed = true;
		else if (limit !== "off") limits.push(limit);
	};
	const weekly = getWeeklyLimit(quota);
	add(quota.planWeeklyLimit || quota.weeklyTokenLimit, () => {
		if (weekly === undefined || !isNumber(weekly.percentRemaining)) return undefined;
		const back = weekly.nextRegenPercent;
		return {
			kind: "share",
			of: "weekly",
			left: Math.min(100, Math.max(0, weekly.percentRemaining)),
			at: timeOf(weekly.nextRegenAt),
			back: isNumber(back) && back > 0 && back <= 100 ? back : 0,
		};
	});
	const rolling = quota.rollingFiveHourLimit;
	add(rolling, () => {
		if (!rolling || !isCount(rolling.max) || !isCount(rolling.remaining) || rolling.max === 0) return undefined;
		return {
			kind: "count",
			of: "fiveHours",
			left: Math.min(rolling.remaining, rolling.max),
			limit: rolling.max,
			at: timeOf(rolling.nextTickAt),
			limited: rolling.limited === true,
		};
	});
	/** Adds a bucket of requests; one of nothing is switched off. */
	const addBucket = (of: "subscription" | "search" | "tools", bucket: QuotaBucket | null | undefined) =>
		add(bucket, () => countOf(of, bucket));
	// The subscription bucket counts only without a newer limit, malformed or not.
	if (!quota.planWeeklyLimit && !quota.weeklyTokenLimit && !rolling) addBucket("subscription", quota.subscription);
	addBucket("search", quota.search?.hourly);
	addBucket("tools", getToolCallBucket(quota) ?? quota.freeToolCalls ?? quota.toolCallDiscounts);
	return limits.length === 0 && malformed ? undefined : limits;
}

/** `bucket` as a limit; `off` for one switched off, `undefined` without its numbers. */
function countOf(
	of: "subscription" | "search" | "tools",
	bucket: QuotaBucket | null | undefined,
): QuotaLimit | "off" | undefined {
	if (!bucket || !isCount(bucket.limit) || !isCount(bucket.requests)) return undefined;
	if (bucket.limit === 0 && bucket.requests === 0) return "off";
	const left = Math.max(0, bucket.limit - bucket.requests);
	return { kind: "count", of, left, limit: bucket.limit, at: timeOf(bucket.renewsAt), limited: left === 0 };
}

function isNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

function isCount(value: unknown): value is number {
	return isNumber(value) && value >= 0 && value <= MOST;
}

function timeOf(value: unknown): EpochMs {
	const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
	return Number.isFinite(at) && at > 0 ? epochOf(at) : NO_TIME;
}
