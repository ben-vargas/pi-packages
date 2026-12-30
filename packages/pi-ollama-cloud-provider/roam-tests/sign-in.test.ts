// The sign-in flow by itself: the key tried once as it is entered, and what each answer of Ollama's comes to.

import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { ollamaCloudFlow } from "../roam/sign-in.ts";
import { FakeOllama } from "./support.ts";

let ollama: FakeOllama;
before(() => {
	ollama = new FakeOllama();
});
after(() => ollama.close());

const KEY = "ollama_flow_key.secret";
type Run = ReturnType<typeof ollamaCloudFlow>["run"];
type Interaction = Parameters<Run>[0];
/** The flow, which reads neither its method nor its context. */
const RUN = ollamaCloudFlow().run as unknown as (interaction: Interaction) => ReturnType<Run>;
const signIn = (typed: string, signal = new AbortController().signal) =>
	RUN({ prompt: async () => typed, notify: () => {}, signal } as unknown as Interaction);

it("takes a key Ollama accepts, without the spaces a paste brings, and tries it once", async () => {
	assert.deepEqual(await signIn(` ${KEY}\n`), { type: "api_key", key: KEY });
	assert.equal(ollama.asked("/api/balance", KEY), 1);
});

it("refuses a wrong key and a suspended account, without the key in its words", async () => {
	for (const [status, words] of [
		[401, /didn't accept this API key/],
		[403, /refused this account/],
	] as const) {
		ollama.balance(KEY, () => status);
		await assert.rejects(signIn(KEY), (error: Error) => words.test(error.message) && !error.message.includes(KEY));
	}
});

it("takes the key where Ollama can't say now", async () => {
	for (const answer of [
		() => 503,
		() => 429,
		() => ({ something: "new" }),
		() => Promise.reject(new Error("offline")),
	]) {
		ollama.balance(KEY, answer);
		assert.deepEqual(await signIn(KEY), { type: "api_key", key: KEY });
	}
});

it("asks Ollama nothing about what can't be a key, and ends when the sign-in does", async () => {
	for (const typed of ["", "short", "two words here"])
		await assert.rejects(signIn(typed), /Enter your Ollama Cloud API key/);
	assert.equal(ollama.asked("/api/balance", "short"), 0);
	const ended = new AbortController();
	ollama.balance(KEY, () => {
		ended.abort(new Error("closed"));
		return 503;
	});
	await assert.rejects(signIn(KEY, ended.signal), /closed/);
});
