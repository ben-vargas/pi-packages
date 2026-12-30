/**
 * Synthetic's quota answer (`GET /v2/quotas`): its shape, and which of its limits count for an account. Host-neutral,
 * used by the Pi extension and the Pi Roam plugin, so it imports neither host's packages.
 *
 * Synthetic has changed its limits several times and an answer may hold older ones beside those in effect, so every field
 * is optional and an account's own answer decides what is shown.
 */

export const SYNTHETIC_QUOTAS_ENDPOINT = "https://api.synthetic.new/v2/quotas";

export interface QuotaBucket {
	limit: number;
	requests: number;
	renewsAt: string;
}

/** The weekly credits of the current plans: what is left, and how much comes back when (both in percent). */
export interface PlanWeeklyLimit {
	nextRegenAt: string;
	percentRemaining: number;
	nextRegenPercent?: number;
}

/** The weekly limit of the plans before `PlanWeeklyLimit`. */
export interface WeeklyTokenLimit {
	nextRegenAt: string;
	percentRemaining: number;
}

export interface RollingFiveHourLimit {
	nextTickAt: string;
	tickPercent: number;
	remaining: number;
	max: number;
	limited: boolean;
}

export interface SyntheticQuotaResponse {
	subscription?: QuotaBucket;
	search?: {
		hourly?: QuotaBucket;
	};
	freeToolCalls?: QuotaBucket;
	toolCallDiscounts?: QuotaBucket;
	planWeeklyLimit?: PlanWeeklyLimit;
	weeklyTokenLimit?: WeeklyTokenLimit;
	rollingFiveHourLimit?: RollingFiveHourLimit;
}

/**
 * Ignore empty zero-limit buckets that may appear when a quota feature is not enabled.
 */
export function hasVisibleQuotaBucket(bucket: QuotaBucket | null | undefined): bucket is QuotaBucket {
	if (!bucket) return false;
	return bucket.limit > 0 || bucket.requests > 0;
}

/**
 * The weekly limit in effect: the current plans' credits before the older limit they replaced, and one that says how
 * much is left before one that doesn't. The answer is not checked against its type, so neither is taken on trust.
 */
export function getWeeklyLimit(quota: SyntheticQuotaResponse): PlanWeeklyLimit | undefined {
	const limits = [quota.planWeeklyLimit, quota.weeklyTokenLimit].filter(
		(limit) => typeof limit === "object" && limit !== null,
	);
	return limits.find(({ percentRemaining }) => Number.isFinite(percentRemaining)) ?? limits[0];
}

/**
 * The legacy subscription bucket is not the primary limiter once a newer quota system is present (it stays at 0
 * requests there), so hide it for those users.
 */
export function shouldDisplaySubscriptionQuota(quota: SyntheticQuotaResponse): boolean {
	const hasNewerLimits = Boolean(quota.planWeeklyLimit || quota.weeklyTokenLimit || quota.rollingFiveHourLimit);
	return !hasNewerLimits && hasVisibleQuotaBucket(quota.subscription);
}

/**
 * The tool call bucket in effect. The API has moved it from `toolCallDiscounts` to `freeToolCalls`; keep both for
 * backwards compatibility with older payloads.
 */
export function getToolCallBucket(quota: SyntheticQuotaResponse): QuotaBucket | undefined {
	return [quota.toolCallDiscounts, quota.freeToolCalls].find(hasVisibleQuotaBucket);
}
