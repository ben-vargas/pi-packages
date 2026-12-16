import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { afterEach, assert, describe, expect, it, vi } from "vitest";
import { SYNTHETIC_API_BASE_URL } from "../extensions/config.js";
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

	it("provides fallback models", () => {
		const models = getFallbackModels();
		const modelIds = models.map((model) => model.id);

		expect(modelIds).toEqual([
			"syn:large:text",
			"syn:small:text",
			"syn:large:vision",
			"syn:small:vision",
			"infinite:small:vision",
			"hf:openai/gpt-oss-120b",
			"hf:Amazon-FMR/Ergo",
			"hf:zai-org/GLM-5.3",
			"hf:zai-org/GLM-5.3-Flash",
			"hf:deepseek-ai/DeepSeek-V4.1-Flash-1214",
			"hf:deepseek-ai/DeepSeek-V4.1-Flash-1017",
			"hf:moonshotai/Kimi-K3.1-Pro",
			"hf:Qwen/Qwen3.8-27B",
			"hf:thinkingmachines/Inkling-2-Mini",
			"hf:zai-org/GLM-4.7-Flash",
		]);

		for (const staleId of [
			"hf:zai-org/GLM-5.1",
			"hf:zai-org/GLM-5.2",
			"hf:moonshotai/Kimi-K2.6",
			"hf:moonshotai/Kimi-K2.7-Code",
			"hf:moonshotai/Kimi-K3",
			"hf:deepseek-ai/DeepSeek-V4.1-Flash",
			"hf:nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-NVFP4",
			"hf:zai-org/GLM-4.7",
			"hf:Qwen/Qwen3.5-397B-A17B",
			"hf:Qwen/Qwen3.6-27B",
			"hf:MiniMaxAI/MiniMax-M3",
		]) {
			expect(modelIds).not.toContain(staleId);
		}

		expect(models.find((model) => model.id === "hf:openai/gpt-oss-120b")).toMatchObject({
			reasoning: true,
			maxTokens: 65536,
		});
		expect(models.find((model) => model.id === "hf:Amazon-FMR/Ergo")).toMatchObject({
			name: "Amazon-FMR/Ergo",
			input: ["text"],
			contextWindow: 524288,
			maxTokens: 65536,
		});
		expect(models.find((model) => model.id === "hf:zai-org/GLM-5.3")).toMatchObject({
			contextWindow: 524288,
			input: ["text"],
			cost: { input: 1.4, output: 4.4, cacheRead: 0.26 },
		});
		for (const snapshot of ["1214", "1017"]) {
			const name = `deepseek-ai/DeepSeek-V4.1-Flash-${snapshot}`;
			expect(models.find((model) => model.id === `hf:${name}`)).toMatchObject({
				name,
				contextWindow: 524288,
				maxTokens: 65536,
				input: ["text", "image"],
				cost: { input: 0.6, output: 1.2, cacheRead: 0.03 },
			});
		}
		expect(models.find((model) => model.id === "hf:zai-org/GLM-5.3-Flash")).toMatchObject({
			contextWindow: 524288,
			input: ["text", "image"],
			cost: { input: 0.15, output: 0.5, cacheRead: 0.04 },
		});
		expect(models.find((model) => model.id === "hf:moonshotai/Kimi-K3.1-Pro")).toMatchObject({
			contextWindow: 524288,
			input: ["text", "image"],
			cost: { input: 2, output: 10, cacheRead: 0.2 },
		});
		expect(models.find((model) => model.id === "hf:thinkingmachines/Inkling-2-Mini")).toMatchObject({
			contextWindow: 1024000,
			input: ["text", "image"],
			cost: { input: 0.08, output: 0.4, cacheRead: 0.02 },
		});
		// syn:large:vision was re-pointed from Kimi K3 to Kimi K3.1 Pro.
		expect(models.find((model) => model.id === "syn:large:vision")).toMatchObject({
			contextWindow: 524288,
			cost: { input: 2, output: 10, cacheRead: 0.2 },
		});
		// syn:large:text was re-pointed from DeepSeek V4.1-Flash to its 10/17 snapshot.
		expect(models.find((model) => model.id === "syn:large:text")).toMatchObject({
			contextWindow: 524288,
			input: ["text", "image"],
			cost: { input: 0.6, output: 1.2, cacheRead: 0.03 },
		});
		// syn:small:vision was re-pointed from DeepSeek V4.1-Flash 10/17 to Inkling 2 Mini.
		expect(models.find((model) => model.id === "syn:small:vision")).toMatchObject({
			contextWindow: 1024000,
			input: ["text", "image"],
			cost: { input: 0.08, output: 0.4, cacheRead: 0.02 },
		});
		expect(models.find((model) => model.id === "infinite:small:vision")).toMatchObject({
			contextWindow: 524288,
			input: ["text", "image"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		});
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

	it("matches the live catalog price for every fallback model", () => {
		// Exact expected values, not merely cacheRead < input: the bug being guarded
		// against set cacheRead equal to input, and a too-low wrong value would still
		// satisfy an inequality. Sourced from input_cache_reads in the 2026-12-15
		// catalog pull.
		const expected: Record<string, { input: number; output: number; cacheRead: number }> = {
			"syn:large:text": { input: 0.6, output: 1.2, cacheRead: 0.03 },
			"syn:small:text": { input: 0.1, output: 0.5, cacheRead: 0.02 },
			"syn:large:vision": { input: 2, output: 10, cacheRead: 0.2 },
			"syn:small:vision": { input: 0.08, output: 0.4, cacheRead: 0.02 },
			"infinite:small:vision": { input: 0, output: 0, cacheRead: 0 },
			"hf:openai/gpt-oss-120b": { input: 0.1, output: 0.1, cacheRead: 0.02 },
			"hf:Amazon-FMR/Ergo": { input: 1, output: 3, cacheRead: 0.03 },
			"hf:zai-org/GLM-5.3": { input: 1.4, output: 4.4, cacheRead: 0.26 },
			"hf:zai-org/GLM-5.3-Flash": { input: 0.15, output: 0.5, cacheRead: 0.04 },
			"hf:deepseek-ai/DeepSeek-V4.1-Flash-1214": { input: 0.6, output: 1.2, cacheRead: 0.03 },
			"hf:deepseek-ai/DeepSeek-V4.1-Flash-1017": { input: 0.6, output: 1.2, cacheRead: 0.03 },
			"hf:moonshotai/Kimi-K3.1-Pro": { input: 2, output: 10, cacheRead: 0.2 },
			"hf:Qwen/Qwen3.8-27B": { input: 0.45, output: 2.2, cacheRead: 0.09 },
			"hf:thinkingmachines/Inkling-2-Mini": { input: 0.08, output: 0.4, cacheRead: 0.02 },
			"hf:zai-org/GLM-4.7-Flash": { input: 0.1, output: 0.5, cacheRead: 0.02 },
		};

		const models = getFallbackModels();
		expect(models.map((model) => model.id).sort()).toEqual(Object.keys(expected).sort());

		for (const model of models) {
			expect({ id: model.id, ...model.cost, cacheWrite: undefined }).toMatchObject({
				id: model.id,
				...expected[model.id],
			});
			expect(model.cost.cacheWrite).toBe(0);
			// infinite:small:vision is zero-priced, so it has no discount to check.
			if (model.cost.input > 0) {
				expect(model.cost.cacheRead).toBeLessThan(model.cost.input);
			}
		}
	});

	it("exposes Ergo's five advertised levels in Pi's thinking selector", () => {
		const ergo = getFallbackModels().find((model) => model.id === "hf:Amazon-FMR/Ergo");
		assert.isDefined(ergo);
		const levels = getSupportedThinkingLevels({
			...ergo,
			provider: "synthetic",
			api: "openai-completions",
			baseUrl: SYNTHETIC_API_BASE_URL,
		});
		expect(levels).toEqual(["low", "medium", "high", "xhigh", "max"]);
	});

	it("enables exact catalog reasoning efforts for fallback models", () => {
		const models = getFallbackModels();
		const noneLowMediumHigh = {
			off: "none",
			minimal: null,
			low: "low",
			medium: "medium",
			high: "high",
			xhigh: null,
			max: null,
		};
		const lowHighMax = {
			off: null,
			minimal: null,
			low: "low",
			medium: null,
			high: "high",
			xhigh: null,
			max: "max",
		};
		const reasoningModels = [
			["hf:zai-org/GLM-5.3", lowHighMax],
			["hf:zai-org/GLM-5.3-Flash", lowHighMax],
			[
				"hf:deepseek-ai/DeepSeek-V4.1-Flash-1214",
				{ off: "none", minimal: null, low: "low", medium: null, high: "high", xhigh: "xhigh", max: "max" },
			],
			[
				"hf:deepseek-ai/DeepSeek-V4.1-Flash-1017",
				{ off: "none", minimal: null, low: "low", medium: null, high: "high", xhigh: "xhigh", max: "max" },
			],
			["hf:zai-org/GLM-4.7-Flash", noneLowMediumHigh],
			["hf:openai/gpt-oss-120b", noneLowMediumHigh],
			[
				"hf:Amazon-FMR/Ergo",
				{ off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" },
			],
			["hf:moonshotai/Kimi-K3.1-Pro", lowHighMax],
			[
				"hf:Qwen/Qwen3.8-27B",
				{ off: null, minimal: null, low: "low", medium: "medium", high: null, xhigh: "xhigh", max: null },
			],
			[
				"hf:thinkingmachines/Inkling-2-Mini",
				{ off: null, minimal: null, low: "low", medium: "medium", high: null, xhigh: "xhigh", max: null },
			],
		] as const;

		for (const [id, thinkingLevelMap] of reasoningModels) {
			const model = models.find((m) => m.id === id);
			expect(model).toMatchObject({ reasoning: true, compat: { supportsReasoningEffort: true } });
			expect(model?.thinkingLevelMap).toEqual(thinkingLevelMap);
		}

		// Permalinks keep default compat offline because there is no live row proving
		// which target they currently resolve to. Live discovery uses each row's
		// reasoning_parameters.efforts, with hugging_face_id as a legacy fallback.
		for (const id of [
			"syn:large:text",
			"syn:small:text",
			"syn:large:vision",
			"syn:small:vision",
			"infinite:small:vision",
		]) {
			const model = models.find((m) => m.id === id);
			expect(model).toMatchObject({ compat: { supportsReasoningEffort: false } });
			expect(model?.thinkingLevelMap).toBeUndefined();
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
