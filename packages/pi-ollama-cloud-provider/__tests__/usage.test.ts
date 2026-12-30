import { afterEach, describe, expect, it, vi } from "vitest";
import { balanceOf, fetchBalance, usageOf } from "../extensions/shared/usage.ts";
import { fakeOllama } from "./fake.ts";

afterEach(() => vi.unstubAllGlobals());

const AT = "2027-01-04T00:00:00Z";
const at = Date.parse(AT);

describe("balance", () => {
	it("reads an older plan's limits, as Ollama answered on 2026-12-29", () => {
		const answer = {
			included: {
				session: { remaining_percent: 99.95, resets_at: AT },
				weekly: { remaining_percent: 140, resets_at: "soon" },
			},
			purchased: { balance_usd: 0 },
		};
		expect(balanceOf(answer)).toEqual({
			session: { percentLeft: 99.95, resetsAt: at },
			weekly: { percentLeft: 100, resetsAt: undefined },
		});
	});

	it("reads monthly credits, and bought ones beside them", () => {
		const answer = {
			included: { balance_usd: 72.5, allowance_usd: 100, period: { from: AT, until: AT } },
			purchased: { balance_usd: 25 },
		};
		expect(balanceOf(answer)).toEqual({ monthly: { left: 72.5, allowance: 100, renewsAt: at }, purchased: 25 });
	});

	it("shows bought credits of an account without a plan, also when there are none left", () => {
		for (const included of [undefined, null, {}, { balance_usd: 0, allowance_usd: 0 }]) {
			expect(balanceOf({ included, purchased: { balance_usd: 0 } })).toEqual({ purchased: 0 });
		}
	});

	it("takes nothing else for a balance", () => {
		for (const answer of [
			null,
			[],
			"ok",
			{},
			{ message: "oops" },
			{ included: { session: { remaining_percent: "9" } } },
		]) {
			expect(balanceOf(answer)).toBeUndefined();
		}
		expect(balanceOf({ purchased: { balance_usd: Number.NaN } })).toBeUndefined();
		expect(balanceOf({ purchased: { balance_usd: -5 } })).toBeUndefined();
	});

	it("asks with the key, and tells how long to wait", async () => {
		const asked = fakeOllama(
			{},
			{ "/api/balance": () => new Response("", { status: 429, headers: { "Retry-After": "17" } }) },
		);
		await expect(fetchBalance("the-key")).rejects.toMatchObject({ status: 429, retryAfter: 17 });
		expect(asked).toEqual([{ path: "/api/balance", key: "the-key", body: undefined, redirect: "error" }]);
	});
});

describe("usage", () => {
	it("reads requests alone for an older plan", () => {
		expect(usageOf({ totals: { request_count: 0, groups: [] }, buckets: [] })).toEqual({
			total: { requests: 0 },
			models: [],
		});
	});

	it("reads cost and tokens by model, cached input counted once, and the rest", () => {
		const used = { usage_usd: 0.5, input_tokens: 100, cached_input_tokens: 60, output_tokens: 20 };
		expect(
			usageOf({
				totals: {
					request_count: 9,
					...used,
					groups: [
						{ model: "glm-5.4", request_count: 6, ...used },
						{ model: "<script>", request_count: 1 },
						{ request_count: 1 },
					],
					remainder: { request_count: 2 },
				},
			}),
		).toEqual({
			total: { requests: 9, cost: 0.5, tokens: 120 },
			models: [{ model: "glm-5.4", requests: 6, cost: 0.5, tokens: 120 }],
			other: { requests: 2 },
		});
	});

	it("takes nothing else for usage", () => {
		for (const answer of [null, {}, { totals: {} }, { totals: { request_count: "3" } }]) {
			expect(usageOf(answer)).toBeUndefined();
		}
	});
});
