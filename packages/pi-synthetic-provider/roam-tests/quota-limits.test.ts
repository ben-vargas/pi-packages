// Which limits of Synthetic's quota answer people see, and what a malformed answer comes to.

import assert from "node:assert/strict";
import { it } from "node:test";
import { epochOf, NO_TIME } from "@earendil-works/pi-roam/v1";
import { quotaLimits } from "../roam/quota-limits.ts";

const AT = "2026-12-30T02:19:07.000Z";
const at = epochOf(Date.parse(AT));

it("shows the weekly credits and the search limit of a current plan, not its unused subscription bucket", () => {
	const answer = {
		subscription: { limit: 500, requests: 0, renewsAt: AT },
		search: { hourly: { limit: 250, requests: 15, renewsAt: AT } },
		planWeeklyLimit: { nextRegenAt: AT, percentRemaining: 98.14, nextRegenPercent: 2 },
	};
	assert.deepEqual(quotaLimits(answer), [
		{ kind: "share", of: "weekly", left: 98.14, at, back: 2 },
		{ kind: "count", of: "search", left: 235, limit: 250, at, limited: false },
	]);
});

it("shows the limits of older plans", () => {
	assert.deepEqual(
		quotaLimits({
			weeklyTokenLimit: { nextRegenAt: AT, percentRemaining: 75 },
			rollingFiveHourLimit: { nextTickAt: AT, tickPercent: 0.05, remaining: 0, max: 600, limited: true },
			toolCallDiscounts: { limit: 0, requests: 0, renewsAt: AT },
			freeToolCalls: { limit: 100, requests: 5, renewsAt: AT },
		}),
		[
			{ kind: "share", of: "weekly", left: 75, at, back: 0 },
			{ kind: "count", of: "fiveHours", left: 0, limit: 600, at, limited: true },
			{ kind: "count", of: "tools", left: 95, limit: 100, at, limited: false },
		],
	);
	assert.deepEqual(quotaLimits({ subscription: { limit: 135, requests: 140, renewsAt: AT } }), [
		{ kind: "count", of: "subscription", left: 0, limit: 135, at, limited: true },
	]);
});

it("leaves out limits without numbers, and takes nothing else for a quota", () => {
	assert.deepEqual(
		quotaLimits({
			planWeeklyLimit: { nextRegenAt: "soon", percentRemaining: 140, nextRegenPercent: "2" },
			rollingFiveHourLimit: { max: 600 },
			search: { hourly: { limit: "250", requests: 3, renewsAt: 5 } },
			freeToolCalls: null,
		}),
		[{ kind: "share", of: "weekly", left: 100, at: NO_TIME, back: 0 }],
	);
	assert.deepEqual(quotaLimits({}), []);
	for (const answer of [null, "syn_key", 3, []]) assert.equal(quotaLimits(answer), undefined);
});
