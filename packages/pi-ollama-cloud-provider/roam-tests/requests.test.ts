// What a session's worker sends to Ollama Cloud: one chat request with the key and address it is given, in the shape
// Ollama Cloud takes, and the answer read back with a tool call; and that no error it ends with holds the key. The network is
// faked.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { Model, Provider } from "@earendil-works/pi-roam/v1";
import { type LiveModel, OLLAMA_CLOUD_BASE_URL } from "../extensions/shared/catalog.ts";
import { offeredModels } from "../roam/models.ts";
import { ollamaCloudRequests } from "../roam/requests.ts";

/** A transcript as Pi Roam's harness hands it over: pi-ai marks one it made with a type alone. */
const transcript = {
	messages: [
		{ role: "system", content: "Be brief.", timestamp: 0 },
		{ role: "user", content: "List the files.", timestamp: 0 },
	],
} as unknown as Parameters<Provider["streamSimple"]>[1];

const LIVE: LiveModel = { id: "one", contextWindow: 262_144, images: false, reasons: true, thinking: [false, "high"] };

/** A model's definition as a worker gets it. */
function model(): Model<"openai-completions"> {
	return offeredModels([LIVE]).definitions.get("one") as unknown as Model<"openai-completions">;
}

it("sends the chat request with the login's key and reads a tool call back", async (t) => {
	const sent: { url: string; authorization: string | null; body: Record<string, unknown> }[] = [];
	t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
		const request = new Request(input, init);
		sent.push({
			url: request.url,
			authorization: request.headers.get("authorization"),
			body: (await request.json()) as Record<string, unknown>,
		});
		const chunk = (delta: object, finish_reason: string | null) =>
			`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
		const call = { index: 0, id: "c1", type: "function", function: { name: "ls", arguments: '{"path":"."}' } };
		return new Response(`${chunk({ tool_calls: [call] }, null)}${chunk({}, "tool_calls")}data: [DONE]\n\n`, {
			headers: { "content-type": "text/event-stream" },
		});
	});
	const options = { apiKey: "ollama_key_one", reasoning: "high" } as const;
	const answer = await ollamaCloudRequests().streamSimple(model(), transcript, options).result();
	assert.equal(answer.stopReason, "toolUse", answer.errorMessage);
	assert.deepEqual(
		answer.content.filter((part) => part.type === "toolCall").map(({ name, arguments: args }) => [name, args]),
		[["ls", { path: "." }]],
	);
	assert.equal(sent.length, 1);
	const { url, authorization, body } = sent[0]!;
	assert.equal(url, `${OLLAMA_CLOUD_BASE_URL}/chat/completions`);
	assert.equal(authorization, "Bearer ollama_key_one");
	assert.equal(body.model, "one");
	assert.equal(body.reasoning_effort, "high");
	// Ollama Cloud takes `system`, not `developer`, `max_tokens`, and no `store`.
	assert.equal((body.messages as { role: string }[])[0]!.role, "system");
	assert.ok(!("max_completion_tokens" in body) && !("store" in body));
	assert.deepEqual(body.stream_options, { include_usage: true });
});

it("counts an answer at the price that applies when it starts", async (t) => {
	const usage = { prompt_tokens: 1_000_000, completion_tokens: 1_000_000, total_tokens: 2_000_000 };
	t.mock.method(
		globalThis,
		"fetch",
		async () =>
			new Response(
				`data: ${JSON.stringify({ id: "1", choices: [{ index: 0, delta: { content: "Hi" }, finish_reason: "stop" }], usage })}\n\ndata: [DONE]\n\n`,
				{ headers: { "content-type": "text/event-stream" } },
			),
	);
	const id = "deepseek-v4.1-flash";
	// As a worker gets it: JSON.
	const definition = JSON.parse(JSON.stringify(offeredModels([{ ...LIVE, id }]).definitions.get(id)));
	for (const [at, total] of [
		["2026-12-30T13:00:00Z", 1.5],
		["2026-12-30T19:00:00Z", 0.75],
	] as const) {
		t.mock.timers.enable({ apis: ["Date"], now: Date.parse(at) });
		const answer = await ollamaCloudRequests().streamSimple(definition, transcript, { apiKey: "k" }).result();
		t.mock.timers.reset();
		assert.equal(answer.errorMessage, undefined);
		assert.ok(Math.abs(answer.usage.cost.total - total) < 1e-9, `${at}: ${answer.usage.cost.total}`);
	}
});

it("an error the request ends with doesn't hold the key, however it came", async (t) => {
	const key = "ollama_secret_123456";
	const failures: Record<string, () => Response> = {
		"a refusal quoting it": () => Response.json({ error: { message: `no such key: ${key}` } }, { status: 401 }),
		"a refusal quoting part of it": () => new Response(`Authorization: Bearer ${key.slice(0, 12)}`, { status: 403 }),
		"a long refusal cut off inside it": () =>
			new Response(`${"x".repeat(4000 - key.length + 1)}${key}`, { status: 401 }),
		"a finish reason quoting it, beside a text": () =>
			new Response(
				`data: ${JSON.stringify({ id: "1", choices: [{ index: 0, delta: { content: "Hi" }, finish_reason: `bad ${key}` }] })}\n\ndata: [DONE]\n\n`,
				{ headers: { "content-type": "text/event-stream" } },
			),
		"an error in the stream": () =>
			new Response(`data: ${JSON.stringify({ error: { message: `key ${key} expired`, code: 401 } })}\n\n`, {
				headers: { "content-type": "text/event-stream" },
			}),
		"a transport's error": () => {
			throw new Error(`could not send Bearer ${key}`);
		},
	};
	for (const [name, fail] of Object.entries(failures)) {
		t.mock.method(globalThis, "fetch", async () => fail());
		for (const kind of ["stream", "streamSimple"] as const) {
			const events = ollamaCloudRequests()[kind](model(), transcript, { apiKey: key, maxRetries: 0 });
			// Each as it was when it came: later ones share its message.
			const seen: string[] = [];
			for await (const event of events) seen.push(JSON.stringify(event));
			const answer = await events.result();
			assert.equal(answer.stopReason, "error", `${kind}, ${name}`);
			assert.ok(answer.errorMessage, `${kind}, ${name}: it says something`);
			assert.ok(!JSON.stringify([seen, answer]).includes(key.slice(0, 12)), `${kind}, ${name}: ${answer.errorMessage}`);
		}
	}
});

it("an error's message stays one, whatever word the key starts with", async (t) => {
	t.mock.method(globalThis, "fetch", async () => new Response("no", { status: 401 }));
	for (const key of ["assistant_1", "ollama-cloud", "openai-completions"]) {
		const { role, api, provider } = await ollamaCloudRequests()
			.streamSimple(model(), transcript, { apiKey: key, maxRetries: 0 })
			.result();
		assert.deepEqual([role, api, provider], ["assistant", "openai-completions", "ollama-cloud"]);
	}
});

it("keeps the rest of an error's text, by which pi tells a full context", async (t) => {
	const message = "This model's maximum context length is 1000 tokens. However, your messages resulted in 2000 tokens";
	t.mock.method(globalThis, "fetch", async () => Response.json({ error: { message } }, { status: 400 }));
	const options = { apiKey: "ollama_secret_123456", maxRetries: 0 };
	const answer = await ollamaCloudRequests().streamSimple(model(), transcript, options).result();
	assert.ok(answer.errorMessage?.includes(message), answer.errorMessage);
});

it("says what to do about a refused key, in Pi Roam's words, and goes nowhere but to Ollama", async (t) => {
	const fetch = t.mock.method(globalThis, "fetch", async () =>
		Response.json({ error: { message: "Unauthorized", type: "api_error" } }, { status: 401 }),
	);
	const options = { apiKey: "ollama_secret_123456", maxRetries: 0 };
	const refused = await ollamaCloudRequests().streamSimple(model(), transcript, options).result();
	assert.equal(
		refused.errorMessage,
		"Ollama Cloud didn't accept your API key. Open Ollama Cloud in Settings and choose Sign in again.",
	);
	const asked = fetch.mock.callCount();
	const elsewhere = { ...model(), baseUrl: "https://evil.example/v1" };
	const answer = await ollamaCloudRequests().streamSimple(elsewhere, transcript, options).result();
	assert.equal(answer.stopReason, "error");
	assert.equal(fetch.mock.callCount(), asked);
});
