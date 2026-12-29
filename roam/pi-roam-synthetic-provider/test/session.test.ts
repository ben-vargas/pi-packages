// A session's agent on a Synthetic model, end to end: a real worker process holds the login, asks the server for the
// model's definition and for one request's key, and sends the chat request, which a preloaded fake answers.

import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, within } from "@earendil-works/pi-roam/v1/testing";
import { FakeSynthetic, made, type Pi, ROOT, row, startPi } from "./support.ts";

let synthetic: FakeSynthetic;
let pi: Pi;
const options = process.env.NODE_OPTIONS;
before(async () => {
	// A worker inherits the environment: its network is the fake's from its first line.
	const fake = `--import=${pathToFileURL(`${ROOT}test/fake-synthetic.mjs`).href}`;
	process.env.NODE_OPTIONS = options === undefined ? fake : `${options} ${fake}`;
	synthetic = new FakeSynthetic();
	pi = await startPi();
});
after(async () => {
	try {
		await pi?.server.close(context);
	} finally {
		synthetic?.close();
		if (options === undefined) delete process.env.NODE_OPTIONS;
		else process.env.NODE_OPTIONS = options;
	}
});

it("answers a message with a Synthetic model, sending the login's key and the chosen effort", async () => {
	synthetic.answer("syn_session", () => [row("hf:a/one")]);
	const mia = await pi.person("Mia");
	const provider = await made(pi, mia, "syn_session");
	await pi.holding(mia, provider, async (ref, ctx) => {
		await until(ref.models, ({ rows }) => rows.some(({ model }) => model === "hf:a/one"), within("the list", ctx));
	});
	const answer = await pi.server.host.root(async (ctx) => {
		const { workspace } = await makeWorkspace(
			await ctx.get(Things, {}),
			SessionWorkspace,
			{
				workspace: pi.pi,
				name: "Chat",
				input: { model: { provider, model: ids.model("hf:a/one"), thinking: "high" }, location: null },
				by: { kind: "person", person: mia.person },
			},
			ctx,
		);
		const control = await ctx.get(SessionControl, { session: ids.session(workspace) });
		await control.send(
			{ text: "Hello", requestId: "r1", author: { kind: "person", person: mia.person, name: mia.name } },
			ctx,
		);
		// A turn that fails leaves no answer: looked for long enough for a slow machine, then said so.
		for (let waited = 0; waited < 60_000; waited += 50) {
			const { state, answers } = await control.answer({}, ctx);
			if (state === "idle" && answers.length > 0) return answers[0]!.text;
			await sleep(50);
		}
		throw new Error("the session gave no answer: its turn failed, or never ran");
	}, context);
	assert.deepEqual(JSON.parse(answer), { key: "Bearer syn_session", model: "hf:a/one", effort: "high" });
	assert.deepEqual(pi.server.errors, []);
});
