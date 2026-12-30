// A login's usage on a real Pi: who sees it, that it is read with the login's saved key and only while someone looks, no
// more often than Ollama allows, and what a failed read and a sign-in again do to it.

import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Reference,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { within } from "@earendil-works/pi-roam/v1/testing";
import type { OllamaCloudProviderId } from "../roam/contract.ts";
import { OllamaCloudUsage, type UsageNow } from "../roam/usage.ts";
import { balance, FakeOllama, made, type Pi, signedIn, startPi, used } from "./support.ts";

let ollama: FakeOllama;
let pi: Pi;
before(async () => {
	ollama = new FakeOllama();
	pi = await startPi();
});
after(async () => {
	try {
		await pi?.server.close(context);
	} finally {
		ollama?.close();
	}
});

type Usage = Reference<typeof OllamaCloudUsage>;

/** Runs `fn` with `who`'s hold of login `provider`'s usage. */
function looking<T>(
	who: PiRoamPrincipal,
	provider: OllamaCloudProviderId,
	fn: (ref: Usage, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return pi.server.host.root(
		async (ctx) => fn(await ctx.get(OllamaCloudUsage, { workspace: pi.pi, provider }), ctx),
		context,
		{ principal: who },
	);
}

const session = ({ left }: UsageNow) => left.find(({ of }) => of === "session")?.left;

it("is read with the login's saved key, only once someone looks, and not again as it is opened again", async () => {
	const key = "ollama_looks.secret";
	ollama.balance(key, () => balance(98));
	ollama.usage(key, () => used(["glm-5.4", 3], ["beam", 1]));
	const mia = await pi.person("Mia");
	const provider = await made(pi, mia, key);
	await pi.holding(mia, provider, (ref, ctx) =>
		until(ref.models, ({ rows }) => rows.length === 1, within("the list", ctx)),
	);
	assert.equal(ollama.asked("/api/balance"), 0, "holding the login reads no usage");
	for (let opened = 0; opened < 3; opened++) {
		await Promise.all(
			[1, 2].map(() =>
				looking(mia, provider, async (ref, ctx) => {
					const now = await until(ref.now, (each) => session(each) === 98, within("the usage", ctx));
					assert.deepEqual(
						now.left.map(({ of }) => of),
						["session", "weekly"],
					);
					assert.deepEqual(now.used, {
						total: { requests: 4 },
						models: [
							{ model: "glm-5.4", requests: 3 },
							{ model: "beam", requests: 1 },
						],
					});
					assert.deepEqual([now.leftTrouble, now.usedTrouble], ["none", "none"]);
				}),
			),
		);
	}
	assert.equal(ollama.asked("/api/balance", key), 1);
	assert.equal(ollama.asked("/api/usage", key), 1);
	assert.deepEqual(pi.server.errors, []);
});

it("is for people who manage the login: an Editor, someone outside and an agent are denied", async () => {
	const key = "ollama_managed.secret";
	const mia = await pi.person("Mia");
	const provider = await made(pi, mia, key);
	const agent = { kind: "worker", session: "s1" } as unknown as PiRoamPrincipal;
	for (const who of [await pi.person("Ed"), await pi.person("Olaf", "outside"), agent]) {
		await assert.rejects(
			looking(who, provider, (ref, ctx) => until(ref.now, () => true, within("the usage", ctx))),
			/for people who manage it/,
		);
	}
	assert.equal(ollama.asked("/api/balance", key), 0);
	const ann = await pi.person("Ann");
	await pi.role({ kind: "person", person: ann.person }, "admin", provider);
	await looking(ann, provider, async (ref, ctx) => {
		await until(ref.now, (now) => session(now) !== undefined, within("the usage", ctx));
		// Taken away while she looks: the hold ends.
		await pi.role({ kind: "person", person: ann.person }, "viewer", provider);
		await until(ref.state, ({ kind }) => kind !== "live" && kind !== "loading", within("the denial", ctx));
	});
});

for (const [answer, trouble] of [
	[401, "refused"],
	[403, "suspended"],
	[429, "limited"],
	[503, "unreachable"],
	[{ message: "oops" }, "unreachable"],
] as const) {
	it(`says why it can't be read: ${trouble} for ${JSON.stringify(answer)}, and shows the other half`, async () => {
		const key = `ollama_fails_${trouble}_${typeof answer}.secret`;
		ollama.balance(key, () => answer);
		ollama.usage(key, () => used(["glm-5.4", 3]));
		const mia = await pi.person("Mia");
		await looking(mia, await made(pi, mia, key), async (ref, ctx) => {
			const now = await until(ref.now, (each) => each.leftTrouble !== "none", within("the trouble", ctx));
			assert.equal(now.leftTrouble, trouble);
			assert.deepEqual(now.left, []);
			assert.equal(now.used?.total.requests, 3);
			assert.ok(!JSON.stringify(now).includes(key));
		});
		assert.equal(ollama.asked("/api/balance", key), 1, "not tried again at once");
	});
}

it("shows another account's after a sign-in again at once, never the old one's, also one still on its way", async () => {
	const late = Promise.withResolvers<unknown>();
	const asked = Promise.withResolvers<void>();
	ollama.balance("ollama_old.secret", () => {
		asked.resolve();
		return late.promise;
	});
	ollama.balance("ollama_new.secret", () => balance(90));
	const mia = await pi.person("Mia");
	const provider = await made(pi, mia, "ollama_old.secret");
	await looking(mia, provider, async (ref, ctx) => {
		await asked.promise;
		const attempt = await signedIn(pi, mia, { type: "api_key", key: "ollama_new.secret" });
		await pi.holding(mia, provider, async (login, at) => {
			await withTicks(login, "manage")!.signInAgain({ attempt }, at);
		});
		await until(ref.now, (now) => session(now) === 90, within("the new usage", ctx));
		late.resolve(balance(10));
		await new Promise((done) => setTimeout(done, 50));
		assert.equal(session(ref.now.value), 90);
	});
	assert.deepEqual(pi.server.errors, []);
});

it("asks once with a new key, however the sign-in and the opening fall together", async () => {
	const mia = await pi.person("Mia");
	const provider = await made(pi, mia, "ollama_turn_first.secret");
	for (let turn = 0; turn < 40; turn++) {
		const key = `ollama_turn_${turn}.secret`;
		const attempt = await signedIn(pi, mia, { type: "api_key", key });
		await Promise.all([
			looking(mia, provider, (ref, ctx) =>
				until(ref.now, () => ollama.asked("/api/balance", key) > 0 && ref.now.value.left.length > 0, within("it", ctx)),
			),
			pi.holding(mia, provider, async (login, at) => {
				await withTicks(login, "manage")!.signInAgain({ attempt }, at);
			}),
		]);
		assert.equal(ollama.asked("/api/balance", key), 1, key);
		assert.equal(ollama.asked("/api/usage", key), 1, key);
	}
});

it("ends at once as the pane closes, though Ollama still hasn't answered, and shows the answer later", async () => {
	const key = "ollama_slow.secret";
	const answer = Promise.withResolvers<unknown>();
	const asked = Promise.withResolvers<void>();
	ollama.balance(key, () => {
		asked.resolve();
		return answer.promise;
	});
	const mia = await pi.person("Mia");
	const provider = await made(pi, mia, key);
	await looking(mia, provider, () => asked.promise);
	const attempt = await signedIn(pi, mia, { type: "api_key", key: "ollama_slow_next.secret" });
	await pi.holding(mia, provider, async (login, at) => {
		await withTicks(login, "manage")!.signInAgain({ attempt }, at);
	});
	const started = performance.now();
	await looking(mia, provider, (ref, ctx) => until(ref.now, (now) => session(now) === 99.95, within("it", ctx)));
	assert.ok(performance.now() - started < 5_000);
	answer.resolve(balance(1));
});

it("reads at once when opened again, however soon it was closed before", async () => {
	const key = "ollama_closed.secret";
	const mia = await pi.person("Mia");
	const provider = await made(pi, mia, key);
	for (let opened = 0; opened < 5; opened++) await looking(mia, provider, async () => {});
	await looking(mia, provider, async (ref, ctx) => {
		const now = await until(
			ref.now,
			(each) => session(each) !== undefined || each.leftTrouble !== "none",
			within("it", ctx),
		);
		assert.deepEqual([now.leftTrouble, session(now)], ["none", 99.95]);
	});
	assert.equal(ollama.asked("/api/balance", key), 1);
});

it("asks for a sign-in again where the key can't be read any more", async () => {
	const mia = await pi.person("Mia");
	const provider = await made(pi, mia, "ollama_lost.secret");
	await pi.server.host.root(async (root) => (await root.get(Secrets, {})).keepOnly({ thing: provider }, root), context);
	await looking(mia, provider, async (ref, ctx) => {
		const now = await until(ref.now, (each) => each.leftTrouble !== "none", within("the trouble", ctx));
		assert.deepEqual([now.leftTrouble, now.usedTrouble], ["signIn", "signIn"]);
	});
	assert.equal(ollama.asked("/api/balance", "ollama_lost.secret"), 0);
});
