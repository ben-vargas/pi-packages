import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerModelsCommand, tokens } from "../extensions/commands/models.ts";
import { balanceLines, problemOf, registerUsageCommand, usageLines, whenOf } from "../extensions/commands/usage.ts";
import extension from "../extensions/index.ts";
import { ollamaCloudProvider } from "../extensions/provider.ts";
import { FACTS } from "../extensions/shared/facts.generated.ts";
import { OllamaCloudHttpError } from "../extensions/shared/http.ts";
import { fakeOllama } from "./fake.ts";

const theme = {
	fg: (_color: string, text: string) => text,
	bg: (_color: string, text: string) => text,
	bold: (text: string) => text,
} as unknown as Theme;

type Command = { handler: (args: string, ctx: never) => Promise<void> };

/** A Pi with the command `register` adds, and what a person would see of it. */
function run(register: (pi: ExtensionAPI) => void) {
	let command: Command | undefined;
	const setModel = vi.fn(async (_model: { id: string }) => true);
	register({ registerCommand: (_name: string, one: Command) => (command = one), setModel } as unknown as ExtensionAPI);
	const said: string[] = [];
	const terminal = { rows: 60, columns: 120 };
	let panel: (Component & { handleInput(data: string): void }) | undefined;
	let closed = false;
	const refresh = vi.fn(async (_options: object) => ({ errors: new Map<string, Error>() }));
	const ctx = {
		hasUI: true,
		isIdle: () => true,
		model: undefined as { provider: string; id: string } | undefined,
		modelRegistry: {
			getApiKeyForProvider: async (): Promise<string | undefined> => "the-key",
			refresh,
			find: (_provider: string, id: string) => ({ id, contextWindow: 1000, maxTokens: 100 }),
		},
		ui: {
			notify: (text: string) => said.push(text),
			custom: async (make: (...args: unknown[]) => typeof panel) => {
				const tui = { terminal, requestRender: () => {} };
				panel = make(tui, theme, undefined, () => (closed = true));
			},
		},
	};
	return {
		ctx,
		terminal,
		said,
		setModel,
		refresh,
		call: (args = "") => (command as Command).handler(args, ctx as never),
		text: (width = 110) => (panel?.render(width) ?? []).join("\n"),
		/** The same on one line, as a person reads wrapped text. */
		prose: () => (panel?.render(110) ?? []).join(" ").replace(/\s+/g, " "),
		press: (data: string) => panel?.handleInput(data),
		closed: () => closed,
		shown: () => panel !== undefined,
	};
}

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-30T00:00:00Z") }));
afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

it("adds the provider and its commands, and asks nothing when it loads", () => {
	// Away from the settings of whoever runs this.
	vi.stubEnv("PI_CODING_AGENT_DIR", "/nonexistent");
	const asked = fakeOllama({});
	const pi = { registerProvider: vi.fn(), registerCommand: vi.fn(), on: vi.fn() };
	extension(pi as unknown as ExtensionAPI);
	expect(pi.registerProvider.mock.calls[0]?.[0]).toMatchObject({ id: "ollama-cloud", name: "Ollama Cloud" });
	expect(pi.registerCommand.mock.calls.map(([name]) => name)).toEqual([
		"ollama-cloud-models",
		"ollama-cloud-usage",
		"ollama-cloud-web-search",
	]);
	expect(pi.on).not.toHaveBeenCalled();
	expect(asked).toEqual([]);
});

describe("/ollama-cloud-models", () => {
	const models = () => run((pi) => registerModelsCommand(pi, ollamaCloudProvider()));

	it("shows every model, the retiring ones last, and switches to the chosen one", async () => {
		const pi = models();
		await pi.call();
		const text = pi.text();
		for (const { id } of FACTS.models) expect(text).toContain(id);
		expect(text).toMatch(/glm-5\.2 .*retires Jan 7/);
		expect(text.indexOf("glm-5.2 ")).toBeGreaterThan(text.indexOf("nemotron-3.5-super"));
		expect(text).toContain("ollama-cloud/beam");
		expect(text).toContain("$0.125 in · $0.015 cached · $0.40 out");
		pi.press("\x1b[B");
		expect(pi.text()).toContain("ollama-cloud/deepseek-v4.1-flash");
		expect(pi.text()).toContain("$0.30 in · $0.006 cached · $1.20 out");
		expect(pi.text()).toContain("$0.15 in · $0.003 cached · $0.60 out (now)");
		pi.press("\r");
		await vi.waitFor(() => expect(pi.closed()).toBe(true));
		expect(pi.setModel).toHaveBeenCalledWith(expect.objectContaining({ id: "deepseek-v4.1-flash" }));
	});

	it("starts at the model in use, and says how a model without levels reasons", async () => {
		const pi = models();
		pi.ctx.model = { provider: "ollama-cloud", id: "mistral-large-4" };
		await pi.call();
		expect(pi.text()).toContain("ollama-cloud/mistral-large-4");
		expect(pi.text()).toContain("always, as the model decides");
	});

	it("shows the limits Pi uses, changed by models.json", async () => {
		const pi = models();
		pi.ctx.modelRegistry.find = (_provider, id) => ({ id, contextWindow: 200_000, maxTokens: 13_001 });
		await pi.call();
		expect(pi.text()).toContain("up to 13,001 tokens");
	});

	it("reads the list again only when asked, and shows the last one where that fails", async () => {
		const pi = models();
		await pi.call();
		expect(pi.refresh).toHaveBeenLastCalledWith({ providers: ["ollama-cloud"], force: false });
		pi.refresh.mockResolvedValueOnce({
			errors: new Map([["ollama-cloud", new Error("Ollama Cloud couldn't be reached")]]),
		});
		await pi.call("refresh");
		expect(pi.refresh).toHaveBeenLastCalledWith({ providers: ["ollama-cloud"], force: true });
		expect(pi.said.at(-1)).toBe("Ollama Cloud couldn't be reached. This is the last list Pi has.");
		expect(pi.shown()).toBe(true);
	});

	it("says in the panel why it can't switch", async () => {
		const pi = models();
		pi.setModel.mockResolvedValueOnce(false);
		await pi.call();
		pi.press("\r");
		await vi.waitFor(() => expect(pi.text()).toContain("Add an API key with /login ollama-cloud to use it"));
		expect(pi.closed()).toBe(false);
		pi.press("\x1b[B");
		expect(pi.text()).not.toContain("Add an API key");
	});

	it("says that a refresh needs a key", async () => {
		const pi = models();
		pi.ctx.modelRegistry.getApiKeyForProvider = async () => undefined;
		await pi.call("refresh");
		expect(pi.said).toEqual([
			"Add an API key with /login ollama-cloud to read the list again. This is the last one Pi has.",
		]);
		expect(pi.shown()).toBe(true);
	});

	it("marks off-peak prices only while they apply, and shows a price looked up", async () => {
		vi.setSystemTime(Date.parse("2026-12-30T13:00:00Z"));
		const provider = ollamaCloudProvider();
		const price = { input: 3, output: 4, cacheRead: 1 };
		provider.live = () => [
			...FACTS.models.filter(({ id }) => id === "deepseek-v4.1-flash"),
			{ id: "new-model", contextWindow: 1000, images: false, reasons: false, price },
		];
		const pi = run((pi) => registerModelsCommand(pi, provider));
		await pi.call();
		expect(pi.text()).toContain("$0.60 out");
		expect(pi.text()).not.toContain("(now)");
		pi.press("\x1b[B");
		expect(pi.text()).toContain("$3.00 in · $1.00 cached · $4.00 out");
	});

	it.each([
		[80, 24, "kimi-k2.6"],
		[80, 20, "kimi-k2.6"],
		[80, 20, "deepseek-v4-pro:0813"],
		[100, 40, "deepseek-v4-pro:0813"],
		[160, 60, "kimi-k2.6"],
	])("fits a terminal of %d by %d, with its hint and the whole of %s's row", async (columns, rows, id) => {
		const pi = models();
		Object.assign(pi.terminal, { columns, rows });
		pi.ctx.model = { provider: "ollama-cloud", id };
		await pi.call();
		const lines = pi.text(columns - 2).split("\n");
		expect(lines.length).toBeLessThanOrEqual(Math.floor(rows * 0.92));
		expect(lines.join("\n")).toContain("Esc closes");
		expect(lines.find((line) => line.includes("→"))).toContain("retires Jan 7");
		expect(lines.find((line) => line.includes("→"))).toContain(id);
	});
});

describe("/ollama-cloud-usage", () => {
	const usage = () => run(registerUsageCommand);
	const balance = {
		included: {
			session: { remaining_percent: 99.95, resets_at: "2026-12-30T07:00:00Z" },
			weekly: { remaining_percent: 12, resets_at: "2027-01-04T00:00:00Z" },
		},
		purchased: { balance_usd: 0 },
	};
	const USED = "/api/usage?range=7d&group_by=model";

	it("shows an older plan's limits and requests by model", async () => {
		const totals = {
			request_count: 3,
			groups: [{ model: "glm-5.4", request_count: 2 }],
			remainder: { request_count: 1 },
		};
		const asked = fakeOllama({}, { "/api/balance": balance, [USED]: { totals } });
		const pi = usage();
		await pi.call();
		const text = pi.text();
		for (const words of ["99.95% left", "Resets in 7h 0m", "12% left", "Resets in 5d 0h", "glm-5.4", "2 requests"]) {
			expect(text).toContain(words);
		}
		expect(text).toMatch(/Other models +1 request\b/);
		expect(text).not.toContain("Purchased");
		expect(asked.map(({ path }) => path).sort()).toEqual(["/api/balance", USED]);
		pi.press("\x1b");
		expect(pi.closed()).toBe(true);
	});

	it("still shows what is left when usage by model can't be read", async () => {
		fakeOllama({}, { "/api/balance": balance, [USED]: () => new Response("", { status: 503 }) });
		const pi = usage();
		await pi.call();
		expect(pi.text()).toContain("99.95% left");
		expect(pi.prose()).toContain("Usage by model: Ollama Cloud can't say right now");
	});

	it("asks Ollama once a minute at most, and waits as long as Ollama says", async () => {
		let answer: () => unknown = () => balance;
		const asked = fakeOllama({}, { "/api/balance": () => answer(), [USED]: { totals: { request_count: 0 } } });
		const count = () => asked.filter(({ path }) => path === "/api/balance").length;
		const pi = usage();
		await Promise.all([pi.call(), pi.call()]);
		await pi.call();
		expect(count()).toBe(1);
		vi.advanceTimersByTime(61_000);
		answer = () => new Response("", { status: 429, headers: { "Retry-After": "80" } });
		await pi.call();
		expect(count()).toBe(2);
		expect(pi.text()).toContain("99.95% left");
		expect(pi.prose()).toContain("Try again in 80 seconds");
		vi.advanceTimersByTime(70_000);
		await pi.call();
		expect(count()).toBe(2);
		expect(pi.prose()).toContain("Try again in 10 seconds");
		vi.advanceTimersByTime(11_000);
		answer = () => balance;
		await pi.call();
		expect(count()).toBe(3);
		// Another account's numbers are never this one's.
		pi.ctx.modelRegistry.getApiKeyForProvider = async () => "another-key";
		await pi.call();
		expect(asked.at(-1)?.key).toBe("another-key");
	});

	it("scrolls where the terminal is too low for all of it", async () => {
		const groups = Array.from({ length: 10 }, (_, at) => ({ model: `model-${at}`, request_count: 10 - at }));
		fakeOllama({}, { "/api/balance": balance, [USED]: { totals: { request_count: 60, groups } } });
		const pi = usage();
		pi.terminal.rows = 24;
		await pi.call();
		expect(pi.text().split("\n").length).toBeLessThanOrEqual(22);
		expect(pi.text()).toContain("↑↓ scroll");
		expect(pi.text()).not.toContain("Total");
		for (let at = 0; at < 30; at++) pi.press("\x1b[B");
		expect(pi.text()).toContain("Total");
		expect(pi.text()).toContain("model-9");
		for (let at = 0; at < 30; at++) pi.press("\x1b[A");
		expect(pi.text()).toContain("Session");
	});

	it.each([20, 24, 40, 80])("keeps within a terminal of %d rows, however much there is", async (rows) => {
		const groups = Array.from({ length: 90 }, (_, at) => ({ model: `model-${at}`, request_count: 1 }));
		fakeOllama({}, { "/api/balance": balance, [USED]: { totals: { request_count: 90, groups } } });
		const pi = usage();
		pi.terminal.rows = rows;
		await pi.call();
		expect(pi.text().split("\n").length).toBeLessThanOrEqual(Math.floor(rows * 0.92));
		expect(pi.text(30)).toContain("…");
	});

	it("says from when the usage is, where only that couldn't be read again", async () => {
		let answer: () => unknown = () => ({
			totals: { request_count: 5, groups: [{ model: "glm-5.4", request_count: 5 }] },
		});
		fakeOllama({}, { "/api/balance": balance, [USED]: () => answer() });
		const pi = usage();
		await pi.call();
		vi.advanceTimersByTime(3_600_000);
		answer = () => new Response("", { status: 503 });
		await pi.call();
		expect(pi.text()).toContain("5 requests");
		expect(pi.prose()).toMatch(/Usage by model: this is from \d+:00 [AP]M\. Ollama Cloud can't say right now/);
	});

	it("says what to do without a key, with a wrong one, and after too many reads", async () => {
		const pi = usage();
		pi.ctx.modelRegistry.getApiKeyForProvider = async () => undefined;
		await pi.call();
		expect(pi.said.at(-1)).toContain("Run /login ollama-cloud");
		fakeOllama({}, { "/api/balance": () => new Response("", { status: 401 }) });
		pi.ctx.modelRegistry.getApiKeyForProvider = async () => "wrong";
		await pi.call();
		expect(pi.said.at(-1)).toContain("didn't accept your API key");
		expect(pi.shown()).toBe(false);
		const nextAt = Date.now() + 80_000;
		expect(problemOf({ problem: new OllamaCloudHttpError("/api/balance", 429, 80), nextAt })).toContain(
			"in 80 seconds",
		);
		expect(problemOf({ problem: new DOMException("late", "TimeoutError"), nextAt })).toContain("didn't answer in time");
	});

	it("shows monthly and bought credits, and cost where Ollama says it", () => {
		const renewsAt = Date.now() + 90 * 60_000;
		const text = balanceLines({ monthly: { left: 15, allowance: 60, renewsAt }, purchased: 25 }, theme).join("\n");
		expect(text).toContain("$15.00 of $60.00 left");
		expect(text).toContain("Renews in 1h 30m");
		expect(text).toContain("$25.00 left");
		expect(balanceLines({ purchased: 0 }, theme).join()).toContain("$0.00 left");
		const used = { requests: 1200, cost: 0.004, tokens: 2_500_000 };
		expect(usageLines({ total: used, models: [{ model: "a", ...used }] }, theme)[1]).toBe(
			"a      1,200 requests · 2.5M tokens · under $0.01",
		);
		expect(usageLines({ total: { requests: 0 }, models: [] }, theme)).toContain("Nothing yet");
		const long = usageLines({ total: used, models: [{ model: "m".repeat(64), ...used }] }, theme);
		expect(long[1]).toBe(`${"m".repeat(31)}…  1,200 requests · 2.5M tokens · under $0.01`);
	});
});

it("says times and sizes shortly", () => {
	const now = Date.now();
	expect(whenOf("Resets", now + 30_000)).toBe("Resets in less than a minute");
	expect(whenOf("Resets", now + 5 * 60_000)).toBe("Resets in 5m");
	expect(whenOf("Resets", now - 1)).toBeUndefined();
	expect(whenOf("Resets", undefined)).toBeUndefined();
	expect([999, 65_536, 262_144, 1_048_576, 2_500_000].map(tokens)).toEqual(["999", "65K", "262K", "1M", "2.5M"]);
});
