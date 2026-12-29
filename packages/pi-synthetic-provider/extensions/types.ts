/**
 * Shared type definitions for the Synthetic provider extension.
 */

export type { SyntheticModel, SyntheticModelsResponse } from "./shared/catalog.js";

export interface QuotaBucket {
	limit: number;
	requests: number;
	renewsAt: string;
}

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
	weeklyTokenLimit?: WeeklyTokenLimit;
	rollingFiveHourLimit?: RollingFiveHourLimit;
}
