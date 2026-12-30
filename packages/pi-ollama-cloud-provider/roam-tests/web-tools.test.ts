// A login's web tools on a real Pi: off until its Admin switches them on, for agents only, run with the login's key; and a
// session's agent finding and using them, whatever its worker is told.

import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PersonId,
	type PiRoamPrincipal,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, within } from "@earendil-works/pi-roam/v1/testing";
import type { OllamaCloudProviderId } from "../roam/contract.ts";
import { details, FakeOllama, type Login, made, type Person, type Pi, piOn, startPi } from "./support.ts";

let ollama: FakeOllama;
let pi: Pi;
const options = process.env.NODE_OPTIONS;
before(async () => {
	const fake = `--import=${new URL("./fake-ollama.mjs", import.meta.url).href}`;
	process.env.NODE_OPTIONS = options === undefined ? fake : `${options} ${fake}`;
	ollama = new FakeOllama();
	ollama.models = { one: details() };
	pi = await startPi();
});
after(async () => {
	try {
		await pi?.server.close(context);
	} finally {
		ollama?.close();
		if (options === undefined) delete process.env.NODE_OPTIONS;
		else process.env.NODE_OPTIONS = options;
	}
});

const agent = { kind: "worker", session: ids.session("s1") } as const;
const found = { results: [{ title: "One", url: "https://one.example/", content: "the answer" }] };

/** A person's login in Pi, which the stand-in agent may use too. */
async function login(
	name: string,
	key: string,
): Promise<{ readonly who: Person; readonly provider: OllamaCloudProviderId }> {
	const who = await pi.person(name);
	const provider = await made(pi, who, key);
	await pi.role({ kind: "agent", session: agent.session }, "viewer", provider);
	return { who, provider };
}

function turn(who: Person, provider: OllamaCloudProviderId, on: boolean): Promise<unknown> {
	return pi.holding(who, provider, (ref, ctx) => withTicks(ref, "switchWeb")!.setWebTools({ on }, ctx));
}

/** What an agent's search with login `provider` answers. */
function searched(provider: OllamaCloudProviderId, principal: PiRoamPrincipal = agent) {
	return pi.holding(principal, provider, (ref: Login, ctx: Ctx<PiRoamPrincipal>) =>
		ref.webSearch!({ query: "pi" }, ctx),
	);
}

it("are off until the login's Admin switches them on, and stay as they are through a restart", async () => {
	const key = "ollama_web_one.secret";
	const { who: mia, provider } = await login("Mia", key);
	ollama.web = () => found;
	await assert.rejects(searched(provider), /switched off/);
	assert.equal(ollama.asked("/api/web_search"), 0);
	await turn(mia, provider, true);
	assert.deepEqual(await searched(provider), [
		{ title: "One", url: "https://one.example/", text: "the answer", more: false },
	]);
	assert.equal(ollama.asked("/api/web_search", key), 1);
	pi = await piOn(await pi.server.restart(context));
	assert.equal((await searched(provider)).length, 1);
	await turn(mia, provider, false);
	await assert.rejects(searched(provider), /switched off/);
	assert.equal(ollama.asked("/api/web_search", key), 2);
});

it("are switched by people who manage the login, and used by agents alone", async () => {
	const { who: mia, provider } = await login("Mia", "ollama_web_two.secret");
	await turn(mia, provider, true);
	const rob = await pi.person("Rob");
	await pi.role({ kind: "person", person: rob.person }, "viewer", provider);
	await pi.holding(rob, provider, async (ref) => {
		assert.equal(ref.webTools.value, true, "everyone let in sees whether they are on");
		assert.equal(ref.setWebTools, undefined);
		assert.equal(ref.webSearch, undefined);
	});
	await pi.holding(mia, provider, async (ref) => assert.equal(ref.webSearch, undefined));
	await pi.holding(agent, provider, async (ref) => {
		assert.notEqual(ref.webSearch, undefined);
		assert.equal(ref.setWebTools, undefined);
	});
	// A session gets those of any login that applies to it: none is left on for the next cases.
	await turn(mia, provider, false);
});

it("give a page in parts, and say what went wrong without the key", async () => {
	const key = "ollama_web_three.secret";
	const { who: mia, provider } = await login("Mia", key);
	await turn(mia, provider, true);
	const url = "https://one.example/";
	ollama.web = (_path, body) => ({ title: String(body.url), content: "a".repeat(30_000), links: [url] });
	await pi.holding(agent, provider, async (ref, ctx) => {
		const first = await ref.webRead!({ url }, ctx);
		assert.deepEqual([first.title, first.length, first.next, first.links], [url, 30_000, 20_000, [url]]);
		const second = await ref.webRead!({ url, from: first.next! }, ctx);
		assert.deepEqual([second.text.length, second.next], [10_000, undefined]);
		assert.equal(ollama.asked("/api/web_fetch", key), 1);
		for (const [status, words] of [
			[401, /didn't accept the API key/],
			[429, /limit for web search is reached/],
			[404, /couldn't read this page/],
		] as const) {
			ollama.web = () => status;
			await assert.rejects(ref.webRead!({ url: `https://${status}.example/` }, ctx), (error: Error) => {
				assert.match(error.message, words);
				assert.ok(!String(error.stack).includes(key));
				return true;
			});
		}
		await assert.rejects(ref.webRead!({ url: "file:///etc/passwd" }, ctx), /starting with https/);
	});
	await turn(mia, provider, false);
});

/** Asks a new session's agent `text`, on login `provider`'s model; its answer. */
async function asks(mia: Person, provider: OllamaCloudProviderId, text: string): Promise<string> {
	return pi.server.host.root(async (ctx) => {
		const { workspace } = await makeWorkspace(
			await ctx.get(Things, {}),
			SessionWorkspace,
			{
				workspace: pi.pi,
				name: "Chat",
				input: { model: { provider, model: ids.model("one"), thinking: "high" }, location: null },
				by: { kind: "person", person: mia.person as PersonId },
			},
			ctx,
		);
		const control = await ctx.get(SessionControl, { session: ids.session(workspace) });
		await control.send({ text, requestId: "r1", author: { kind: "person", person: mia.person, name: mia.name } }, ctx);
		for (let waited = 0; waited < 60_000; waited += 50) {
			const { state, answers } = await control.answer({}, ctx);
			if (state === "idle" && answers.length > 0) return answers.at(-1)!.text;
			await sleep(50);
		}
		throw new Error("the session gave no answer: its turn failed, or never ran");
	}, context);
}

it("reach a session's agent only while they are on", async () => {
	const key = "ollama_web_four.secret";
	const { who: mia, provider } = await login("Mia", key);
	await pi.holding(mia, provider, (ref, ctx) =>
		until(ref.models, ({ rows }) => rows.length > 0, within("the list", ctx)),
	);
	ollama.web = () => found;
	assert.match(await asks(mia, provider, "use the web"), /no web tools/);
	assert.equal(ollama.asked("/api/web_search", key), 0);
	await turn(mia, provider, true);
	const answer = await asks(mia, provider, "use the web");
	assert.match(answer, /the answer/);
	assert.ok(!answer.includes(key));
	assert.equal(ollama.asked("/api/web_search", key), 1);
	assert.deepEqual(pi.server.errors, []);
});
