import { afterEach, describe, expect, it, vi } from "vitest";
import {
	fetchLiveModels,
	liveModel,
	modelOf,
	type OllamaCloudFacts,
	priceOf,
	reasoningOf,
	retirementNotice,
} from "../extensions/shared/catalog.ts";
import { FACTS } from "../extensions/shared/facts.generated.ts";
import { OllamaCloudHttpError } from "../extensions/shared/http.ts";
import { details, fakeOllama } from "./fake.ts";

afterEach(() => vi.unstubAllGlobals());

const signal = () => new AbortController().signal;
const reasons = (thinking?: (string | boolean)[], id = "some-model") => reasoningOf({ id, reasons: true, thinking });
const offered = (map: object | undefined) =>
	Object.fromEntries(Object.entries(map ?? {}).filter(([, value]) => value !== null));

describe("reading the live models", () => {
	it("keeps chat models that use tools, asks nothing about others, and sends no key", async () => {
		const asked = fakeOllama(
			{
				"glm-5.4": details({ capabilities: ["completion", "tools", "vision", "thinking"] }, 1_048_576),
				"gemma4:31b": details(),
				"old-chat": details({ capabilities: ["completion"] }),
			},
			{
				"/api/tags": {
					models: [
						{ name: "glm-5.4" },
						{ name: "gemma4:31b", capabilities: ["completion", "tools"] },
						{ name: "old-chat" },
						{ name: "clef:27b", capabilities: ["decision", "vision"] },
					],
				},
			},
		);
		const models = await fetchLiveModels(signal());
		expect(models).toEqual([
			{ id: "gemma4:31b", contextWindow: 262_144, images: false, reasons: false },
			{ id: "glm-5.4", contextWindow: 1_048_576, images: true, reasons: true },
		]);
		expect(asked.map(({ body }) => (body as { model?: string })?.model)).not.toContain("clef:27b");
		expect(asked.every(({ key, redirect }) => key === undefined && redirect === "error")).toBe(true);
	});

	it("leaves out a model that is listed but gone", async () => {
		fakeOllama({
			here: details(),
			missing: new Response("", { status: 404 }),
			retired: new Response("", { status: 410 }),
		});
		expect((await fetchLiveModels(signal())).map(({ id }) => id)).toEqual(["here"]);
	});

	it("fails as a whole when one model can't be read, and says so without Ollama's answer", async () => {
		fakeOllama({ here: details(), busy: new Response("secret text", { status: 503 }), there: details() });
		const error = await fetchLiveModels(signal()).catch((reason: unknown) => reason);
		expect(error).toBeInstanceOf(OllamaCloudHttpError);
		expect((error as OllamaCloudHttpError).status).toBe(503);
		expect(String(error)).not.toContain("secret text");
	});

	it("refuses answers that aren't a model list, and a list without a usable model", async () => {
		for (const answer of [[], { models: "none" }, { models: [{ name: "../etc" }] }, { models: [{}] }]) {
			fakeOllama({}, { "/api/tags": answer });
			await expect(fetchLiveModels(signal())).rejects.toThrow("couldn't be read");
		}
		fakeOllama({ odd: { error: "no" } });
		await expect(fetchLiveModels(signal())).rejects.toThrow("couldn't be read");
		fakeOllama({ plain: details({ capabilities: ["completion"] }) });
		await expect(fetchLiveModels(signal())).rejects.toThrow("no model Pi can use");
	});

	it("keeps a known model whose context size is missing as it was, and leaves out a new one", async () => {
		const odd = details({ model_info: {} });
		fakeOllama({ here: details(), known: odd, unknown: odd });
		const known = { id: "known", contextWindow: 5000, images: true, reasons: true };
		const models = await fetchLiveModels(signal(), [known]);
		expect(models.map(({ id }) => id)).toEqual(["here", "known"]);
		expect(models[1]).toEqual(known);
	});

	it("asks for no more models once one couldn't be read", async () => {
		const names = Array.from({ length: 40 }, (_, at) => `model-${at}`);
		const later = async () => {
			await new Promise((done) => setTimeout(done, 5));
			return details();
		};
		const asked = fakeOllama({ ...Object.fromEntries(names.map((name) => [name, later])), "model-0": { odd: true } });
		await expect(fetchLiveModels(signal())).rejects.toThrow("couldn't be read");
		await new Promise((done) => setTimeout(done, 30));
		expect(asked.length).toBeLessThan(20);
	});

	it("ends when its caller does", async () => {
		const caller = new AbortController();
		fakeOllama({
			slow: () => {
				caller.abort(new Error("the caller left"));
				return details();
			},
		});
		await expect(fetchLiveModels(caller.signal)).rejects.toThrow("the caller left");
	});
});

it("finds the context size under the architecture, under none, and under another", () => {
	const context = (model_info: unknown) => {
		const model = liveModel("a", details({ model_info }));
		return model === "no-context" ? model : model?.contextWindow;
	};
	expect(context({ "general.architecture": "kimi", "kimi.context_length": 5, "x.context_length": 6 })).toBe(5);
	expect(context({ "general.architecture": "", ".context_length": 7 })).toBe(7);
	expect(context({ "general.architecture": "kimi", "other.context_length": 8 })).toBe(8);
	for (const odd of [{}, null, { ".context_length": "1M" }, { ".context_length": -1 }]) {
		expect(context(odd)).toBe("no-context");
	}
});

describe("reasoning levels", () => {
	it("offers exactly the named levels, and off only where the model can stop", () => {
		expect(reasons(["low", "high", "max"])).toMatchObject({ sent: true });
		expect(offered(reasons(["low", "high", "max"]).map)).toEqual({ low: "low", high: "high", max: "max" });
		expect(offered(reasons([false, "low", "medium", "high", "xhigh"]).map)).toEqual({
			off: "none",
			low: "low",
			medium: "medium",
			high: "high",
			xhigh: "xhigh",
		});
	});

	it("offers on as medium, unless there are named levels", () => {
		expect(offered(reasons([false, true]).map)).toEqual({ off: "none", medium: "medium" });
		expect(offered(reasons([false, true, "medium"]).map)).toEqual({ off: "none", medium: "medium" });
		expect(offered(reasons([false, true, "low", "max"]).map)).toEqual({ off: "none", low: "low", max: "max" });
	});

	it("has one level and sends nothing where the controls aren't known", () => {
		for (const thinking of [undefined, ["ultra"], ["ultra", false]]) {
			const { map, sent } = reasons(thinking);
			expect(offered(map)).toEqual({ medium: "medium" });
			expect(sent).toBe(false);
		}
	});

	it("knows Ergo's controls until Ollama says them", () => {
		expect(offered(reasons(undefined, "ergo").map)).toEqual({ off: "none", high: "high", max: "max" });
		expect(offered(reasons(["low"], "ergo").map)).toEqual({ low: "low" });
	});

	it("has none for a model that doesn't reason", () => {
		expect(reasoningOf({ id: "a", reasons: false }).map).toBeUndefined();
		expect(reasons([false]).map).toBeUndefined();
		expect(modelOf({ id: "a", contextWindow: 1000, images: false, reasons: false })).toMatchObject({
			reasoning: false,
			compat: { supportsReasoningEffort: false },
		});
	});
});

describe("facts", () => {
	const facts: OllamaCloudFacts = {
		generatedAt: "",
		maxTokens: { "flash:0101": 9000, flash: 8000, "gem:31b": 7000, "oss:20b": 6000 },
		prices: {
			flash: { input: 1, output: 2, cacheRead: 0.1 },
			gem: { input: 5, output: 6, cacheRead: 5 },
			"oss:20b": { input: 3, output: 4, cacheRead: 3 },
		},
		models: [],
	};
	const model = (id: string, contextWindow = 100_000) =>
		modelOf({ id, contextWindow, images: false, reasons: false }, facts);

	it("fills in the output limit and price, a dated version's from its family", () => {
		expect(model("flash:0101")).toMatchObject({ maxTokens: 9000, cost: { input: 1, output: 2, cacheRead: 0.1 } });
		expect(model("flash:0202")).toMatchObject({ maxTokens: 8000, cost: { input: 1 } });
		expect(model("gem:31b")).toMatchObject({ maxTokens: 7000, cost: { input: 5 } });
	});

	it("never takes one tag's facts for another's, and stays within the context", () => {
		expect(priceOf({ id: "oss:120b" }, facts)).toBeUndefined();
		expect(priceOf({ id: "flash:lite" }, facts)).toBeUndefined();
		expect(model("flash:lite").maxTokens).toBe(65_536);
		expect(model("oss:120b")).toMatchObject({ maxTokens: 65_536, cost: { input: 0, output: 0 } });
		expect(model("oss:120b", 32_000).maxTokens).toBe(32_000);
		expect(priceOf({ id: "constructor" }, facts)).toBeUndefined();
	});

	it("ship complete for every model of the first list", () => {
		expect(FACTS.models.length).toBeGreaterThan(20);
		for (const { id, contextWindow } of FACTS.models) {
			expect(FACTS.maxTokens[id], id).toBeGreaterThanOrEqual(1024);
			expect(FACTS.maxTokens[id], id).toBeLessThanOrEqual(contextWindow);
			expect(priceOf({ id }), id).toBeDefined();
		}
	});
});

it("says when a model retires, by the day Ollama names", () => {
	const now = Date.parse("2026-12-30T00:00:00Z");
	expect(retirementNotice("2027-01-07T00:00:00-08:00", now)).toBe("retires Jan 7");
	expect(retirementNotice("2027-12-07T00:00:00-08:00", now)).toBe("retires Dec 7, 2027");
	expect(retirementNotice("2026-12-01T00:00:00-08:00", now)).toBe("retired");
	expect(retirementNotice(undefined, now)).toBeUndefined();
	for (const odd of ["soon", "Jan 7, 2027", "2027-13-45"]) expect(retirementNotice(odd, now)).toBeUndefined();
});
