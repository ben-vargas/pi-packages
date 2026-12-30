// The limits in Synthetic's quota answer that count for its account, in the order people see them. The answer comes from
// the network: only numbers and times are taken from it, and a limit whose numbers are missing is left out.

import { type EpochMs, epochOf, NO_TIME } from "@earendil-works/pi-roam/v1";
import {
	getToolCallBucket,
	hasVisibleQuotaBucket,
	type QuotaBucket,
	type SyntheticQuotaResponse,
	shouldDisplaySubscriptionQuota,
} from "../extensions/shared/quota.ts";
import type { QuotaLimit } from "./quota.ts";

/** The limits of `answer`; `undefined` when it is no quota answer. */
export function quotaLimits(answer: unknown): QuotaLimit[] | undefined {
	if (answer === null || typeof answer !== "object" || Array.isArray(answer)) return undefined;
	const quota = answer as SyntheticQuotaResponse;
	const limits: (QuotaLimit | undefined)[] = [];
	const weekly = quota.planWeeklyLimit ?? quota.weeklyTokenLimit;
	if (weekly && isNumber(weekly.percentRemaining)) {
		const back = "nextRegenPercent" in weekly ? weekly.nextRegenPercent : undefined;
		limits.push({
			kind: "share",
			of: "weekly",
			left: Math.min(100, Math.max(0, weekly.percentRemaining)),
			at: timeOf(weekly.nextRegenAt),
			back: isNumber(back) && back > 0 ? back : 0,
		});
	}
	const rolling = quota.rollingFiveHourLimit;
	if (rolling && isNumber(rolling.max) && isNumber(rolling.remaining) && rolling.max > 0) {
		limits.push({
			kind: "count",
			of: "fiveHours",
			left: Math.max(0, rolling.remaining),
			limit: rolling.max,
			at: timeOf(rolling.nextTickAt),
			limited: rolling.limited === true,
		});
	}
	if (shouldDisplaySubscriptionQuota(quota)) limits.push(countOf("subscription", quota.subscription));
	limits.push(countOf("search", quota.search?.hourly), countOf("tools", getToolCallBucket(quota)));
	return limits.filter((limit) => limit !== undefined);
}

/** `bucket` as a limit; none for one switched off or without numbers. */
function countOf(of: "subscription" | "search" | "tools", bucket: QuotaBucket | undefined): QuotaLimit | undefined {
	if (!hasVisibleQuotaBucket(bucket) || !isNumber(bucket.limit) || !isNumber(bucket.requests)) return undefined;
	const left = Math.max(0, bucket.limit - bucket.requests);
	return { kind: "count", of, left, limit: bucket.limit, at: timeOf(bucket.renewsAt), limited: left === 0 };
}

function isNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

function timeOf(value: unknown): EpochMs {
	const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
	return Number.isFinite(at) && at > 0 ? epochOf(at) : NO_TIME;
}
