import { afterEach, describe, expect, it, vi } from "vitest";
import {
	fetchLiveModels,
	type LiveModel,
	modelOf,
	pricedAt,
	priceOf,
	savedModels,
} from "../extensions/shared/catalog.ts";
import { FACTS } from "../extensions/shared/facts.generated.ts";
import { isOffPeak, pricesOn } from "../extensions/shared/prices.ts";
import { details, fakeOllama, pricingPage } from "./fake.ts";

afterEach(() => vi.unstubAllGlobals());

const signal = () => new AbortController().signal;
const html = (body: string) => () => new Response(body, { headers: { "content-type": "text/html" } });
const PEAK = Date.parse("2026-12-30T12:00:00Z");
const QUIET = Date.parse("2026-12-30T18:00:00Z");

describe("the pricing page", () => {
	it("gives each model's price, with its off-peak one, and takes a dash for no price", () => {
		expect(
			pricesOn(
				pricingPage([
					["new-model", "$0.30", "$0.006", "$1.20"],
					["new-model (Off-Peak)", "$0.15", "$0.003", "$0.60"],
					["plain", "$1", "–", "$2.50"],
					["clef", "$0.24", "–", "–"],
					["lone (Off-Peak)", "$1", "$1", "$1"],
				]),
			),
		).toEqual({
			"new-model": {
				input: 0.3,
				output: 1.2,
				cacheRead: 0.006,
				offPeak: { input: 0.15, output: 0.6, cacheRead: 0.003 },
			},
			plain: { input: 1, output: 2.5, cacheRead: 1 },
		});
	});

	it("leaves off-peak prices out where the page names other hours", () => {
		const page = pricingPage([
			["a", "$2", "$1", "$2"],
			["a (Off-Peak)", "$1", "$1", "$1"],
		]);
		expect(pricesOn(page.replace("12:00", "10:00"))).toEqual({ a: { input: 2, output: 2, cacheRead: 1 } });
	});

	it("takes no number from a table it doesn't know", () => {
		const rows: string[][] = [["a", "$2", "$1", "$2"]];
		expect(() => pricesOn("<html>nothing</html>")).toThrow("has changed");
		expect(() => pricesOn(pricingPage(rows, ["Model", "Output", "Cached input", "Input"]))).toThrow("has changed");
		expect(() => pricesOn(pricingPage(rows) + pricingPage(rows))).toThrow("has changed");
		expect(() => pricesOn(pricingPage([...rows, ...rows]))).toThrow("has changed");
		expect(() => pricesOn(pricingPage([["a", "$1", "–", "–"], ...rows]))).toThrow("has changed");
		expect(() => pricesOn(pricingPage([]))).toThrow("has changed");
		expect(() => pricesOn(pricingPage([...rows, ["b", "$3/1M", "$1", "$2"]]))).toThrow("has changed");
		expect(() => pricesOn(pricingPage([...rows, ["a (Off-Peak)", "half", "$1", "$2"]]))).toThrow("has changed");
		expect(() => pricesOn(pricingPage(rows).replace("per million", "per thousand"))).toThrow("has changed");
	});

	it("reads that table only: no other one, and nothing commented out", () => {
		const other = "<table><tr><td>b</td><td>$1</td><td>$1</td><td>$1</td></tr></table>";
		const hidden = `<!--${pricingPage([["c", "$1", "$1", "$1"]])}-->`;
		expect(Object.keys(pricesOn(other + hidden + pricingPage([["a", "$2", "$1", "$2"]])))).toEqual(["a"]);
	});
});

describe("a model the facts have no price of", () => {
	const page = html(
		pricingPage([
			["new-model", "$3", "$1", "$4"],
			["glm-5.4", "$99", "$99", "$99"],
		]),
	);
	const priced = { input: 3, output: 4, cacheRead: 1 };

	it("gets the page's, asked without a key; one they know keeps theirs", async () => {
		const asked = fakeOllama(
			{ "glm-5.4": details(), "new-model": details(), "new-model:0101": details(), "new-model:lite": details() },
			{ "/pricing": page },
		);
		const models = await fetchLiveModels(signal());
		expect(models.map(({ id, price }) => [id, price])).toEqual([
			["glm-5.4", undefined],
			["new-model", priced],
			["new-model:0101", priced],
			["new-model:lite", undefined],
		]);
		expect(modelOf(models[0] as LiveModel).cost.input).toBe(1.4);
		expect(modelOf(models[1] as LiveModel).cost).toEqual({ ...priced, cacheWrite: 0 });
		expect(asked.filter(({ path }) => path === "/pricing")).toMatchObject([{ key: undefined, redirect: "error" }]);
	});

	it("is the only reason to read the page", async () => {
		const asked = fakeOllama({ "glm-5.4": details() }, { "/pricing": page });
		await fetchLiveModels(signal());
		expect(asked.map(({ path }) => path)).not.toContain("/pricing");
	});

	it("keeps its last price while the page can't be read, and never costs the list", async () => {
		const before: LiveModel = { id: "new-model", contextWindow: 1, images: false, reasons: false, price: priced };
		const failures = [new Response("", { status: 500 }), new Response("", { status: 404 }), html("<p>moved</p>")];
		for (const failure of failures) {
			fakeOllama({ "new-model": details(), other: details() }, { "/pricing": failure });
			const models = await fetchLiveModels(signal(), [before]);
			expect(models.map(({ id, price }) => [id, price])).toEqual([
				["new-model", priced],
				["other", undefined],
			]);
		}
	});

	it("doesn't wait long for a page that never answers", async () => {
		const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => AbortSignal.abort());
		try {
			fakeOllama({ "new-model": details() }, { "/pricing": () => new Promise(() => {}) });
			expect((await fetchLiveModels(signal())).map(({ id }) => id)).toEqual(["new-model"]);
			expect(timeout).toHaveBeenCalledWith(4000);
		} finally {
			timeout.mockRestore();
		}
	});

	it("takes its own row before its family's, and its family's only where that is no other model", async () => {
		const rows = [
			["gemma4", "$1", "$1", "$1"],
			["gemma4:lite", "$9", "$9", "$9"],
			["glm-5.4", "$2", "$2", "$2"],
			["fresh", "$5", "$5", "$5"],
			["fresh (Off-Peak)", "$4", "$4", "$4"],
		];
		fakeOllama(
			{
				gemma4: details(),
				"gemma4:lite": details(),
				"gemma4:70b": details(),
				"glm-5.4:lite": details(),
				"fresh:12b": details(),
			},
			{ "/pricing": html(pricingPage(rows)) },
		);
		const models = await fetchLiveModels(signal());
		const cost = Object.fromEntries(models.map((one) => [one.id, modelOf(one).cost.input]));
		expect(cost).toEqual({ gemma4: 1, "gemma4:lite": 9, "gemma4:70b": 0, "glm-5.4:lite": 0, "fresh:12b": 5 });
		const fresh = modelOf(models.find(({ id }) => id === "fresh:12b") as LiveModel);
		expect(pricedAt(fresh, QUIET).cost.input).toBe(4);
		expect(pricedAt(fresh, PEAK).cost.input).toBe(5);
	});

	it("doesn't hold the list up when its caller's time is over", async () => {
		const deadline = new AbortController();
		fakeOllama(
			{ "new-model": details() },
			{
				"/pricing": () => {
					deadline.abort();
					throw new Error("ended");
				},
			},
		);
		expect((await fetchLiveModels(deadline.signal)).map(({ id }) => id)).toEqual(["new-model"]);
	});

	it("is read back from a saved list, a damaged price left out", () => {
		const row = { id: "a", contextWindow: 1, images: false, reasons: false };
		const offPeak = { input: 1, output: 1, cacheRead: 0 };
		expect(savedModels([{ ...row, price: { ...priced, offPeak } }])?.[0]?.price).toEqual({ ...priced, offPeak });
		const damaged = { ...priced, offPeak: { input: 1 } };
		expect(savedModels([{ ...row, price: damaged }])?.[0]?.price).toEqual(priced);
		for (const price of [1, {}, { ...priced, input: "3" }, { ...priced, output: -1 }]) {
			expect(savedModels([{ ...row, price }])).toEqual([row]);
		}
	});
});

describe("off-peak prices", () => {
	it("apply outside 12:00 to 18:00 UTC on weekdays, and all weekend", () => {
		for (const [at, quiet] of [
			["2026-12-30T11:59:59Z", true],
			["2026-12-30T12:00:00Z", false],
			["2026-12-30T17:59:59Z", false],
			["2026-12-30T18:00:00Z", true],
			["2027-01-02T14:00:00Z", true],
			["2027-01-03T14:00:00Z", true],
			["2027-01-04T14:00:00Z", false],
		] as const) {
			expect(isOffPeak(Date.parse(at)), at).toBe(quiet);
		}
	});

	it("are a request's cost then, unless someone set a cost themselves", () => {
		const id = "deepseek-v4.1-flash:1214";
		const model = modelOf(FACTS.models.find((one) => one.id === id) as LiveModel);
		const { offPeak, ...regular } = priceOf({ id }) ?? { input: 0, output: 0, cacheRead: 0 };
		expect(offPeak?.input).toBeLessThan(regular.input);
		expect(model.cost).toEqual({ ...regular, cacheWrite: 0 });
		expect(pricedAt(model, PEAK)).toBe(model);
		expect(pricedAt(model, QUIET).cost).toEqual({ ...offPeak, cacheWrite: 0 });
		expect(pricedAt(model, QUIET).id).toBe(id);
		// As a session from before 1.1.0 has it.
		const { offPeak: _, ...older } = model;
		expect(pricedAt(older, QUIET).cost).toEqual({ ...offPeak, cacheWrite: 0 });
		const own = { ...model, cost: { ...model.cost, input: 7 } };
		expect(pricedAt(own, QUIET)).toBe(own);
		const tiers = [{ inputTokensAbove: 1, input: 3, output: 3, cacheRead: 3, cacheWrite: 3 }];
		const tiered = { ...model, cost: { ...model.cost, tiers } };
		expect(pricedAt(tiered, QUIET)).toBe(tiered);
		const other = modelOf(FACTS.models.find((one) => one.id === "glm-5.4") as LiveModel);
		expect(pricedAt(other, QUIET)).toBe(other);
	});
});
