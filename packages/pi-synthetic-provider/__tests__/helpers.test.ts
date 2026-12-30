import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchJsonWithTimeout } from "../extensions/http.js";
import {
	buildProgressBar,
	formatTimeRemaining,
	getFallbackModels,
	getQuotaSystemLabel,
	getUsageColor,
	hasVisibleQuotaBucket,
	parsePrice,
	shouldDisplaySubscriptionQuota,
} from "../extensions/index.js";
import { DEEPSEEK_V4_1_FLASH_MODEL_ID, getSyntheticModelOverrides, KIMI_K3_MODEL_ID } from "../extensions/models.js";

describe("pi-synthetic-provider helpers", () => {
	it("parses prices", () => {
		expect(parsePrice(undefined)).toBe(0);
		expect(parsePrice("$0.00000055")).toBeCloseTo(0.55, 6);
		expect(parsePrice("$0.00000008")).toBeCloseTo(0.08, 6);
		expect(parsePrice("$0.0000004")).toBeCloseTo(0.4, 6);
		expect(parsePrice("$8e-8")).toBeCloseTo(0.08, 6);
		expect(parsePrice("$1.5E-6")).toBeCloseTo(1.5, 6);
		expect(parsePrice("$.5")).toBeCloseTo(0.5, 6);
		expect(parsePrice("$1.20")).toBeCloseTo(1.2, 6);
		expect(parsePrice("$1.20/M")).toBeCloseTo(1.2, 6);
		expect(parsePrice("$1.20/1M")).toBeCloseTo(1.2, 6);
		expect(parsePrice("$0.0005/M")).toBeCloseTo(0.0005, 6);
		expect(parsePrice("$1.20/garbage")).toBe(0);
		expect(parsePrice("USD 1.20")).toBeCloseTo(1.2, 6);
		expect(parsePrice("0.001")).toBeCloseTo(0.001, 6);
		expect(parsePrice("0.000999")).toBeCloseTo(999, 6);
		expect(parsePrice("0")).toBe(0);
		expect(parsePrice(".")).toBe(0);
		expect(parsePrice("-1")).toBe(0);
		expect(parsePrice("-$0.50")).toBe(0);
		expect(parsePrice("$1.2.3")).toBe(0);
		expect(parsePrice("$12abc")).toBe(0);
		expect(parsePrice("0x10")).toBe(0);
		expect(parsePrice("$1e999")).toBe(0);
		expect(parsePrice("Infinity")).toBe(0);
		expect(parsePrice("NaN")).toBe(0);
	});

	it("provides only stable aliases without target-specific reasoning controls on a cold start", () => {
		const models = getFallbackModels();
		expect(models.map((m) => m.id)).toEqual([
			"syn:large:text",
			"syn:small:text",
			"syn:large:vision",
			"syn:small:vision",
			"infinite:small:vision",
		]);
		for (const model of models) {
			expect(model.compat).toMatchObject({ supportsReasoningEffort: false });
			expect(model.thinkingLevelMap).toBeUndefined();
			expect(model.input).toContain("text");
			expect(model.contextWindow).toBeGreaterThan(0);
			expect(model.maxTokens).toBeGreaterThan(0);
		}
	});

	it("keeps deprecated model id exports loadable without catalog entries", () => {
		// Synthetic delisted these ids but still serves them, so the constants stay
		// importable while the fallback catalog and effort overrides drop them.
		const deprecated = [
			[KIMI_K3_MODEL_ID, "hf:moonshotai/Kimi-K3"],
			[DEEPSEEK_V4_1_FLASH_MODEL_ID, "hf:deepseek-ai/DeepSeek-V4.1-Flash"],
		] as const;
		const fallbackIds = getFallbackModels().map((model) => model.id);

		for (const [constant, id] of deprecated) {
			expect(constant).toBe(id);
			expect(fallbackIds).not.toContain(id);
			expect(getSyntheticModelOverrides(id)).toMatchObject({ compat: { supportsReasoningEffort: false } });
			expect(getSyntheticModelOverrides(id).thinkingLevelMap).toBeUndefined();
		}
	});
});

describe("quota helpers", () => {
	describe("buildProgressBar", () => {
		it("returns 0% for no usage", () => {
			const { bar, percent } = buildProgressBar(0, 135, 10);
			expect(percent).toBe(0);
			expect(bar).toBe("░".repeat(10));
		});

		it("returns 100% when fully used", () => {
			const { bar, percent } = buildProgressBar(135, 135, 10);
			expect(percent).toBe(100);
			expect(bar).toBe("█".repeat(10));
		});

		it("returns correct percentage for partial usage", () => {
			const { bar, percent } = buildProgressBar(67.5, 135, 10);
			expect(percent).toBeCloseTo(50, 1);
			expect(bar).toBe("█".repeat(5) + "░".repeat(5));
		});

		it("clamps at 100% when over limit", () => {
			const { percent } = buildProgressBar(200, 135, 10);
			expect(percent).toBe(100);
		});

		it("handles zero limit gracefully", () => {
			const { percent } = buildProgressBar(10, 0, 10);
			expect(percent).toBe(0);
		});

		it("clamps negative and non-finite inputs without throwing", () => {
			expect(buildProgressBar(-10, 100, 10)).toEqual({ bar: "░".repeat(10), percent: 0 });
			expect(buildProgressBar(Number.NaN, 100, 10)).toEqual({ bar: "░".repeat(10), percent: 0 });
			expect(buildProgressBar(10, Number.POSITIVE_INFINITY, 10)).toEqual({ bar: "░".repeat(10), percent: 0 });
		});
	});

	describe("getUsageColor", () => {
		it("returns success for low usage", () => {
			expect(getUsageColor(0)).toBe("success");
			expect(getUsageColor(30)).toBe("success");
			expect(getUsageColor(59)).toBe("success");
		});

		it("returns warning for moderate usage", () => {
			expect(getUsageColor(60)).toBe("warning");
			expect(getUsageColor(75)).toBe("warning");
			expect(getUsageColor(84)).toBe("warning");
		});

		it("returns error for high usage", () => {
			expect(getUsageColor(85)).toBe("error");
			expect(getUsageColor(95)).toBe("error");
			expect(getUsageColor(100)).toBe("error");
		});
	});

	describe("formatTimeRemaining", () => {
		it("formats hours and minutes", () => {
			const future = new Date(Date.now() + 2 * 60 * 60_000 + 14 * 60_000).toISOString();
			const result = formatTimeRemaining(future);
			expect(result).toMatch(/^2h 1[34]m$/);
		});

		it("formats minutes only", () => {
			const future = new Date(Date.now() + 45 * 60_000).toISOString();
			const result = formatTimeRemaining(future);
			expect(result).toMatch(/^4[45]m$/);
		});

		it("returns 'now' for past dates", () => {
			const past = new Date(Date.now() - 60_000).toISOString();
			expect(formatTimeRemaining(past)).toBe("now");
		});

		it("returns '< 1m' for very short durations", () => {
			const nearFuture = new Date(Date.now() + 30_000).toISOString();
			expect(formatTimeRemaining(nearFuture)).toBe("< 1m");
		});

		it("returns 'n/a' for invalid or empty dates", () => {
			expect(formatTimeRemaining("")).toBe("n/a");
			expect(formatTimeRemaining("not-a-date")).toBe("n/a");
		});
	});

	describe("hasVisibleQuotaBucket", () => {
		it("returns false for missing buckets", () => {
			expect(hasVisibleQuotaBucket(undefined)).toBe(false);
		});

		it("returns false for disabled zero buckets", () => {
			expect(
				hasVisibleQuotaBucket({
					limit: 0,
					requests: 0,
					renewsAt: new Date(Date.now() + 60_000).toISOString(),
				}),
			).toBe(false);
		});

		it("returns true when the bucket has a limit", () => {
			expect(
				hasVisibleQuotaBucket({
					limit: 10,
					requests: 0,
					renewsAt: new Date(Date.now() + 60_000).toISOString(),
				}),
			).toBe(true);
		});
	});

	describe("getQuotaSystemLabel", () => {
		it("detects classic quota systems", () => {
			expect(
				getQuotaSystemLabel({
					subscription: {
						limit: 100,
						requests: 10,
						renewsAt: new Date(Date.now() + 60_000).toISOString(),
					},
				}),
			).toBe("Classic quota system");
		});

		it("detects enhanced quota systems", () => {
			expect(
				getQuotaSystemLabel({
					weeklyTokenLimit: {
						nextRegenAt: new Date(Date.now() + 60_000).toISOString(),
						percentRemaining: 75,
					},
				}),
			).toBe("Enhanced quota system");
		});

		it("detects hybrid quota systems", () => {
			expect(
				getQuotaSystemLabel({
					subscription: {
						limit: 100,
						requests: 10,
						renewsAt: new Date(Date.now() + 60_000).toISOString(),
					},
					rollingFiveHourLimit: {
						nextTickAt: new Date(Date.now() + 60_000).toISOString(),
						tickPercent: 0.05,
						remaining: 90,
						max: 100,
						limited: false,
					},
				}),
			).toBe("Hybrid quota system");
		});
	});

	it("puts the current plans' weekly credits before the older limits an answer still holds", () => {
		const quota = {
			subscription: { limit: 500, requests: 0, renewsAt: "2026-12-30T06:30:39.865Z" },
			search: { hourly: { limit: 250, requests: 0, renewsAt: "2026-12-30T02:30:39.865Z" } },
			planWeeklyLimit: { nextRegenAt: "2026-12-30T02:19:07.000Z", percentRemaining: 98.14, nextRegenPercent: 2 },
		};
		expect(getQuotaSystemLabel(quota)).toBe("Weekly credits");
		expect(shouldDisplaySubscriptionQuota(quota)).toBe(false);
	});

	describe("shouldDisplaySubscriptionQuota", () => {
		it("shows subscription quota for classic users", () => {
			expect(
				shouldDisplaySubscriptionQuota({
					subscription: {
						limit: 100,
						requests: 10,
						renewsAt: new Date(Date.now() + 60_000).toISOString(),
					},
				}),
			).toBe(true);
		});

		it("hides subscription quota for hybrid users", () => {
			expect(
				shouldDisplaySubscriptionQuota({
					subscription: {
						limit: 600,
						requests: 0,
						renewsAt: new Date(Date.now() + 60_000).toISOString(),
					},
					rollingFiveHourLimit: {
						nextTickAt: new Date(Date.now() + 60_000).toISOString(),
						tickPercent: 0.05,
						remaining: 600,
						max: 600,
						limited: false,
					},
				}),
			).toBe(false);
		});
	});
});

describe("fetchJsonWithTimeout", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("clears the timeout timer on success and on non-OK HTTP responses", async () => {
		vi.useFakeTimers();
		vi.stubGlobal(
			"fetch",
			vi
				.fn()
				.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) })
				.mockResolvedValueOnce({
					ok: false,
					status: 502,
					statusText: "Bad Gateway",
					text: async () => "upstream error",
				}),
		);

		await expect(fetchJsonWithTimeout("https://example.test", {}, { timeoutMs: 5000, label: "test" })).resolves.toEqual(
			{ ok: true },
		);
		expect(vi.getTimerCount()).toBe(0);

		await expect(fetchJsonWithTimeout("https://example.test", {}, { timeoutMs: 5000, label: "test" })).rejects.toThrow(
			"Failed to fetch test: 502 Bad Gateway - upstream error",
		);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("honors a pre-aborted caller signal even when timeoutMs is set", async () => {
		const fetchSpy = vi.fn();
		vi.stubGlobal("fetch", fetchSpy);

		const caller = new AbortController();
		caller.abort(new Error("caller cancelled"));

		await expect(
			fetchJsonWithTimeout("https://example.test", { signal: caller.signal }, { timeoutMs: 5000, label: "test" }),
		).rejects.toThrow("caller cancelled");
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it("composes a mid-flight caller abort with timeoutMs", async () => {
		vi.useFakeTimers();
		let downstreamSignal: AbortSignal | undefined;
		vi.stubGlobal(
			"fetch",
			vi.fn((_url: string, init?: RequestInit) => {
				downstreamSignal = init?.signal ?? undefined;
				return new Promise(() => {});
			}),
		);

		const caller = new AbortController();
		const pending = fetchJsonWithTimeout(
			"https://example.test",
			{ signal: caller.signal },
			{ timeoutMs: 5000, label: "test" },
		);

		caller.abort(new Error("aborted mid-flight"));

		await expect(pending).rejects.toThrow("aborted mid-flight");
		expect(downstreamSignal?.aborted).toBe(true);
		expect(vi.getTimerCount()).toBe(0);
	});
});
