/**
 * Quota API fetching and display helpers for the Synthetic provider.
 */

import { SYNTHETIC_COMMAND_FETCH_TIMEOUT_MS, SYNTHETIC_QUOTAS_ENDPOINT } from "./config.js";
import { fetchJsonWithTimeout } from "./http.js";
import type { QuotaBucket, SyntheticQuotaResponse } from "./types.js";

export interface FetchSyntheticQuotaOptions {
	timeoutMs?: number;
}

/**
 * Fetch quota information from the Synthetic API.
 * Requires an API key and throws on HTTP, network, or timeout errors.
 */
export async function fetchSyntheticQuota(
	apiKey: string,
	options: FetchSyntheticQuotaOptions = {},
): Promise<SyntheticQuotaResponse> {
	const timeoutMs = options.timeoutMs ?? SYNTHETIC_COMMAND_FETCH_TIMEOUT_MS;
	return fetchJsonWithTimeout<SyntheticQuotaResponse>(
		SYNTHETIC_QUOTAS_ENDPOINT,
		{
			headers: {
				Authorization: `Bearer ${apiKey}`,
				Accept: "application/json",
			},
		},
		{
			timeoutMs,
			label: "Synthetic quota",
			formatHttpError: (status, statusText, body) => `Quota API error: ${status} ${statusText} - ${body}`,
		},
	);
}

/**
 * Format a time remaining string from a renewal date.
 * Returns e.g. "2h 14m", "45m", "< 1m", "now", or "n/a" for invalid dates.
 */
export function formatTimeRemaining(renewsAt: string): string {
	const now = Date.now();
	const renewalTime = new Date(renewsAt).getTime();
	if (!Number.isFinite(renewalTime)) return "n/a";
	const diffMs = renewalTime - now;

	if (diffMs <= 0) return "now";

	const totalMinutes = Math.floor(diffMs / 60_000);
	const hours = Math.floor(totalMinutes / 60);
	const minutes = totalMinutes % 60;

	if (hours > 0) return `${hours}h ${minutes}m`;
	if (minutes > 0) return `${minutes}m`;
	return "< 1m";
}

/**
 * Build a text-based progress bar.
 * @param used - number of requests used
 * @param limit - maximum requests allowed
 * @param barWidth - character width of the bar (excluding brackets)
 */
export function buildProgressBar(used: number, limit: number, barWidth: number): { bar: string; percent: number } {
	const safeWidth = Number.isFinite(barWidth) ? Math.max(0, Math.floor(barWidth)) : 0;
	const rawPercent =
		Number.isFinite(used) && Number.isFinite(limit) && limit > 0 ? Math.max(0, (used / limit) * 100) : 0;
	const percent = Math.min(rawPercent, 100);
	const filled = Math.round((percent / 100) * safeWidth);
	const empty = Math.max(0, safeWidth - filled);
	const bar = `${"█".repeat(filled)}${"░".repeat(empty)}`;
	return { bar, percent };
}

/**
 * Determine a color name based on usage percentage.
 */
export function getUsageColor(percent: number): "success" | "warning" | "error" {
	if (percent < 60) return "success";
	if (percent < 85) return "warning";
	return "error";
}

/**
 * Ignore empty zero-limit buckets that may appear when a quota feature is not enabled.
 */
export function hasVisibleQuotaBucket(bucket: QuotaBucket | undefined): bucket is QuotaBucket {
	if (!bucket) return false;
	return bucket.limit > 0 || bucket.requests > 0;
}

/**
 * Describe which quota system shape the user is currently on.
 */
export function getQuotaSystemLabel(quota: SyntheticQuotaResponse): string {
	const hasLegacyBuckets = [
		quota.subscription,
		quota.search?.hourly,
		quota.toolCallDiscounts,
		quota.freeToolCalls,
	].some(hasVisibleQuotaBucket);
	const hasEnhancedLimits = Boolean(quota.weeklyTokenLimit || quota.rollingFiveHourLimit);

	if (hasLegacyBuckets && hasEnhancedLimits) return "Hybrid quota system";
	if (hasEnhancedLimits) return "Enhanced quota system";
	return "Classic quota system";
}

/**
 * The legacy subscription bucket is not the primary limiter once the newer
 * rolling/weekly quota system is present, so hide it for hybrid/enhanced users.
 */
export function shouldDisplaySubscriptionQuota(quota: SyntheticQuotaResponse): boolean {
	const hasEnhancedLimits = Boolean(quota.weeklyTokenLimit || quota.rollingFiveHourLimit);
	return !hasEnhancedLimits && hasVisibleQuotaBucket(quota.subscription);
}
