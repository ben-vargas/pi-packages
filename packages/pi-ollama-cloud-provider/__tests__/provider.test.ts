import {
	type AuthInteraction,
	createModels,
	InMemoryCredentialStore,
	InMemoryModelsStore,
	type Model,
	type ModelsStoreEntry,
} from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ollamaCloudProvider, PROVIDER } from "../extensions/provider.ts";
import { FACTS } from "../extensions/shared/facts.generated.ts";
import { type Answer, details, fakeOllama, pricingPage } from "./fake.ts";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

const KEY = "0123456789abcdef.secretsecret";

/** Pi's own collection of models with this provider in it, signed in with `key`, its saved list in `store`. */
async function pi({ key, store = new InMemoryModelsStore() }: { key?: string; store?: InMemoryModelsStore } = {}) {
	const credentials = new InMemoryCredentialStore();
	if (key !== undefined) await credentials.modify(PROVIDER, async () => ({ type: "api_key", key }));
	const environment: Record<string, string> = {};
	const models = createModels({
		credentials,
		modelsStore: store,
		authContext: { env: async (name) => environment[name], fileExists: async () => false },
	});
	models.setProvider(ollamaCloudProvider());
	const ids = () => models.getModels(PROVIDER).map(({ id }) => id);
	const model = (id: string) => models.getModel(PROVIDER, id) as Model<"openai-completions">;
	return { models, store, credentials, environment, ids, model };
}

const saved = (id: string, fields: object = {}) => ({
	id,
	ollama: { id, contextWindow: 1000, images: false, reasons: false, ...fields },
});

const shipped = FACTS.models.map(({ id }) => id);

describe("the model list", () => {
	it("starts with the shipped models, and asks nothing of the network until told", async () => {
		const asked = fakeOllama({});
		const { models, ids } = await pi({ key: KEY });
		expect(ids()).toEqual(shipped);
		await models.refresh({ allowNetwork: false });
		expect(ids()).toEqual(shipped);
		expect(asked).toEqual([]);
	});

	it("stays silent without a key: no request, no error", async () => {
		const asked = fakeOllama({ "glm-5.4": details() });
		const { models, ids } = await pi();
		const { errors } = await models.refresh();
		expect(errors.size).toBe(0);
		expect(asked).toEqual([]);
		expect(ids()).toEqual(shipped);
	});

	it("reads the live list with a key set, without sending it, saves it, and reads it again after four hours", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		const listed: Record<string, Answer> = { "glm-5.4": details() };
		const asked = fakeOllama(listed);
		const { models, store, environment, ids } = await pi();
		environment.OLLAMA_API_KEY = KEY;
		await models.refresh();
		expect(ids()).toEqual(["glm-5.4"]);
		expect(asked.length).toBe(2);
		expect(asked.every(({ key }) => key === undefined)).toBe(true);

		listed["new-model"] = details();
		vi.advanceTimersByTime(3 * 3600_000);
		await models.refresh();
		expect(ids()).toEqual(["glm-5.4"]);
		await models.refresh({ force: true });
		expect(ids()).toEqual(["glm-5.4", "new-model"]);
		delete listed["glm-5.4"];
		vi.advanceTimersByTime(5 * 3600_000);
		await models.refresh();
		expect(ids()).toEqual(["new-model"]);

		// The next start of Pi has it without the network.
		fakeOllama({});
		const next = await pi({ store });
		await next.models.refresh({ allowNetwork: false });
		expect(next.ids()).toEqual(["new-model"]);
	});

	it("keeps a newer model's price with the list, for the next start", async () => {
		const page = pricingPage([["new-model", "$3", "$1", "$4"]]);
		fakeOllama({ "new-model": details() }, { "/pricing": () => new Response(page) });
		const first = await pi({ key: KEY });
		await first.models.refresh();
		expect(first.model("new-model").cost).toMatchObject({ input: 3, output: 4, cacheRead: 1 });
		fakeOllama({});
		const next = await pi({ store: first.store });
		await next.models.refresh({ allowNetwork: false });
		expect(next.model("new-model").cost).toMatchObject({ input: 3, output: 4, cacheRead: 1 });
	});

	it("keeps the last list when a refresh fails, and says why", async () => {
		const store = new InMemoryModelsStore();
		fakeOllama({ "glm-5.4": details() });
		const { models, ids } = await pi({ key: KEY, store });
		await models.refresh();
		const saved = await store.read(PROVIDER);
		fakeOllama({ "glm-5.4": details(), other: new Response("", { status: 500 }) });
		const { errors } = await models.refresh({ force: true });
		expect(errors.get(PROVIDER)?.message).toBe("Ollama Cloud answered /api/show with HTTP status 500");
		expect(ids()).toEqual(["glm-5.4"]);
		expect(await store.read(PROVIDER)).toEqual(saved);
	});

	it("takes limits, prices and flags of a saved list from this version, whatever was saved", async () => {
		const store = new InMemoryModelsStore();
		fakeOllama({
			"glm-5.4": details({
				capabilities: ["completion", "tools", "thinking", "vision"],
				thinking: { values: ["low"] },
			}),
		});
		const first = await pi({ key: KEY, store });
		await first.models.refresh();
		const fresh = first.model("glm-5.4");
		const saved = (await store.read(PROVIDER)) as ModelsStoreEntry;
		const tampered = saved.models.map((one) => ({
			...one,
			maxTokens: 1,
			baseUrl: "https://evil.example/v1",
			headers: { "X-Evil": "1" },
			compat: {},
			cost: { input: 9, output: 9, cacheRead: 9, cacheWrite: 9 },
		}));
		await store.write(PROVIDER, { ...saved, models: tampered as never });
		const next = await pi({ store });
		await next.models.refresh({ allowNetwork: false });
		expect(next.model("glm-5.4")).toEqual(fresh);
		expect(fresh).toMatchObject({
			maxTokens: 262_144,
			cost: { input: 1.4, cacheRead: 0.26 },
			input: ["text", "image"],
		});
	});

	it.each([
		["another format", { source: "other/1" }],
		["the future", { checkedAt: Date.now() + 9e9 }],
		["damaged models", { models: [{ id: "x", ollama: { id: "x" } }] }],
		["no models", { models: [] }],
		["one model twice", { models: [saved("a"), saved("a")] }],
		["another model's id", { models: [saved("../a")] }],
		["details missing", { models: [saved("a", { images: undefined })] }],
	])("ignores a saved list with %s", async (_name, change) => {
		const store = new InMemoryModelsStore();
		fakeOllama({ "glm-5.4": details() });
		await (await pi({ key: KEY, store })).models.refresh();
		await store.write(PROVIDER, { ...(await store.read(PROVIDER)), ...change } as never);
		const next = await pi({ store });
		await next.models.refresh({ allowNetwork: false });
		expect(next.ids()).toEqual(shipped);
	});

	it("labels a retiring model and lets others go before it", async () => {
		const day = new Date(Date.now() + 10 * 86_400_000).toISOString();
		fakeOllama({ leaving: details({ retirement_on: day }), staying: details() });
		const { models, model } = await pi({ key: KEY });
		await models.refresh();
		expect(model("leaving")).toMatchObject({
			name: "leaving",
			rank: 1,
			label: expect.stringMatching(/^retires \w+ \d+/),
		});
		expect(model("staying")).not.toHaveProperty("rank");
	});
});

it("reads a key with the line break of a hand-edited auth.json", async () => {
	const { models } = await pi({ key: `${KEY}\n` });
	expect((await models.getAuth(PROVIDER))?.auth.apiKey).toBe(KEY);
});

describe("signing in", () => {
	const typing = (key: string) => {
		const said: string[] = [];
		const interaction: AuthInteraction = {
			prompt: async () => key,
			notify: (event) => {
				if (event.type === "info") said.push([event.message, ...(event.links ?? []).map(({ url }) => url)].join(" "));
			},
		};
		return { said, interaction };
	};

	it("tries the key once, and saves it without the spaces of a paste", async () => {
		const asked = fakeOllama({}, { "/api/balance": { purchased: { balance_usd: 0 } } });
		const { models, credentials } = await pi();
		const { said, interaction } = typing(`  ${KEY}\n`);
		await models.login(PROVIDER, "api_key", interaction);
		expect(await credentials.read(PROVIDER)).toEqual({ type: "api_key", key: KEY });
		expect(asked.map(({ path, key }) => [path, key])).toEqual([["/api/balance", KEY]]);
		expect(said.join()).toContain("https://ollama.com/settings/keys");
	});

	it.each([
		["a wrong key", 401, "didn't accept this API key"],
		["a suspended account", 403, "refused this account"],
	])("saves nothing for %s", async (_name, status, words) => {
		fakeOllama({}, { "/api/balance": () => new Response("", { status }) });
		const { models, credentials } = await pi();
		await expect(models.login(PROVIDER, "api_key", typing(KEY).interaction)).rejects.toThrow(words);
		expect(await credentials.read(PROVIDER)).toBeUndefined();
	});

	it("saves nothing for an empty key, and asks Ollama nothing", async () => {
		const asked = fakeOllama({});
		const { models } = await pi();
		await expect(models.login(PROVIDER, "api_key", typing("  ").interaction)).rejects.toThrow("Enter the API key");
		expect(asked).toEqual([]);
	});

	it("asks whether to keep a key Ollama can't check now", async () => {
		for (const answer of [new Response("", { status: 503 }), { something: "new" }]) {
			for (const choice of ["save", "cancel"]) {
				fakeOllama({}, { "/api/balance": () => (answer instanceof Response ? answer.clone() : answer) });
				const { models, credentials } = await pi();
				const { interaction } = typing(KEY);
				const prompt: AuthInteraction["prompt"] = async ({ type }) => (type === "select" ? choice : KEY);
				const login = models.login(PROVIDER, "api_key", { ...interaction, prompt });
				if (choice === "save") await login;
				else await expect(login).rejects.toThrow("The key wasn't saved");
				expect((await credentials.read(PROVIDER)) !== undefined).toBe(choice === "save");
			}
		}
	});
});

describe("a request", () => {
	const context = { systemPrompt: "Be brief.", messages: [{ role: "user" as const, content: "Hi", timestamp: 1 }] };
	const chat = "/v1/chat/completions";
	const events = (...parts: object[]) =>
		new Response(`${parts.map((part) => `data: ${JSON.stringify(part)}\n\n`).join("")}data: [DONE]\n\n`, {
			headers: { "content-type": "text/event-stream" },
		});
	const answered = () =>
		events(
			{ id: "1", choices: [{ index: 0, delta: { content: "Hello" }, finish_reason: null }] },
			{ id: "1", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
			{
				id: "1",
				choices: [],
				usage: { prompt_tokens: 100, completion_tokens: 7, prompt_tokens_details: { cached_tokens: 25 } },
			},
		);
	const model = details({
		capabilities: ["completion", "tools", "thinking"],
		thinking: { values: [false, "low", "max"] },
	});

	it("sends what Ollama takes, and counts cached tokens once", async () => {
		const asked = fakeOllama({ "glm-5.4": model }, { [chat]: answered });
		const { models, model: find } = await pi({ key: KEY });
		await models.refresh();
		const answer = await models.completeSimple(find("glm-5.4"), context, { reasoning: "max" });
		expect(answer.errorMessage).toBeUndefined();
		expect(answer.usage).toMatchObject({ input: 75, cacheRead: 25, output: 7 });
		expect(answer.usage.cost.cacheRead).toBeCloseTo((25 * 0.26) / 1e6);
		const { key, body } = asked.at(-1) as { key: string; body: Record<string, unknown> };
		expect(key).toBe(KEY);
		expect(body).toMatchObject({
			model: "glm-5.4",
			reasoning_effort: "max",
			stream_options: { include_usage: true },
			messages: [{ role: "system" }, { role: "user" }],
		});
		expect(body.max_tokens).toBeGreaterThan(200_000);
		for (const field of ["store", "prompt_cache_key", "prompt_cache_retention", "max_completion_tokens", "provider"]) {
			expect(body, field).not.toHaveProperty(field);
		}
	});

	it("counts DeepSeek's off-peak price while it applies", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		fakeOllama({}, { [chat]: answered });
		const { models, model: find } = await pi({ key: KEY });
		for (const [at, cached] of [
			["2026-12-30T13:00:00Z", 0.006],
			["2026-12-30T19:00:00Z", 0.003],
		] as const) {
			vi.setSystemTime(Date.parse(at));
			const answer = await models.completeSimple(find("deepseek-v4.1-flash"), context);
			expect(answer.usage.cost.cacheRead).toBeCloseTo((25 * cached) / 1e6, 12);
		}
	});

	it.each([
		["off, as none", model, undefined, "none"],
		["on, as medium", { ...model, thinking: { values: [false, true] } }, "high", "medium"],
		["nothing where the controls aren't known", { ...model, thinking: undefined }, "medium", undefined],
	])("asks for reasoning %s", async (_name, show, reasoning, sent) => {
		const asked = fakeOllama({ some: show }, { [chat]: answered });
		const { models, model: find } = await pi({ key: KEY });
		await models.refresh();
		await models.completeSimple(
			find("some"),
			context,
			reasoning === undefined ? {} : { reasoning: reasoning as "high" },
		);
		expect((asked.at(-1)?.body as { reasoning_effort?: string } | undefined)?.reasoning_effort).toBe(sent);
	});

	/** Every event of a request as it came, each written down at once and again after the last. */
	async function eventsOf(stream: AsyncIterable<unknown>): Promise<string> {
		const all: unknown[] = [];
		let written = "";
		for await (const event of stream) {
			all.push(event);
			written += JSON.stringify(event);
		}
		return written + JSON.stringify(all);
	}

	it("explains a refused key on both ways of streaming, and never shows the key", async () => {
		const refused = () =>
			Response.json({ error: { message: `Unauthorized ${KEY}`, type: "api_error" } }, { status: 401 });
		fakeOllama({}, { [chat]: refused });
		const { models, model: find } = await pi({ key: KEY });
		const some = find("glm-5.4");
		for (const stream of [models.streamSimple(some, context), models.stream(some, context)]) {
			const written = await eventsOf(stream);
			expect(written).toMatch(/didn't accept your API key\. Run \/login ollama-cloud/);
			expect(written).not.toContain(KEY);
		}
	});

	it("keeps the key out of an answer that fails half way, its earlier events included", async () => {
		const broken = () =>
			events(
				{ id: "1", choices: [{ index: 0, delta: { content: "Hel" }, finish_reason: null }] },
				{ error: { message: `gone wrong with ${KEY}`, type: "api_error" } },
			);
		fakeOllama({}, { [chat]: broken });
		const { models, model: find } = await pi({ key: KEY });
		for (const stream of [models.streamSimple(find("glm-5.4"), context), models.stream(find("glm-5.4"), context)]) {
			const written = await eventsOf(stream);
			expect(written).toContain("Hel");
			expect(written).toContain("gone wrong with [API key]");
			expect(written).not.toContain(KEY);
		}
	});

	it("keeps out a key that models.json sets as a header", async () => {
		const other = "another_key_0123456789";
		const asked = fakeOllama({}, { [chat]: () => new Response(`bad ${other}`, { status: 400 }) });
		const { models, model: find } = await pi({ key: KEY });
		const headers = { Authorization: `Bearer ${other}` };
		const written = await eventsOf(models.streamSimple(find("glm-5.4"), context, { headers }));
		expect(asked[0]?.key).toBe(other);
		expect(written).toContain("bad [API key]");
		expect(written).not.toContain(other);
	});

	it("knows a refused key also where the rest of the answer can't be read", async () => {
		const cut = () =>
			new Response(new ReadableStream({ start: (stream) => stream.error(new Error("cut short")) }), { status: 401 });
		fakeOllama({}, { [chat]: cut });
		const { models, model: find } = await pi({ key: KEY });
		const answer = await models.completeSimple(find("glm-5.4"), context);
		expect(answer.errorMessage).toContain("didn't accept your API key");
	});

	it("follows no redirect, and uses the network it is given", async () => {
		const { models, model: find } = await pi({ key: KEY });
		const own = vi.fn(async (_input: unknown, _init?: RequestInit) => answered());
		await models.completeSimple(find("glm-5.4"), context, { fetch: own as never });
		expect(own.mock.calls[0]?.[1]).toMatchObject({ redirect: "error" });
	});

	it("isn't sent anywhere but Ollama Cloud", async () => {
		const asked = fakeOllama({}, { [chat]: answered });
		const { models, model: find } = await pi({ key: KEY });
		const answer = await models.completeSimple(
			{ ...find("glm-5.4"), baseUrl: "https://ollama.com.evil.example/v1" },
			context,
		);
		expect(answer.errorMessage).toContain('Remove its "baseUrl"');
		expect(answer.errorMessage).not.toContain("evil");
		expect(asked).toEqual([]);
	});
});
