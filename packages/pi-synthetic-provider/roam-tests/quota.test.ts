// A login's quota on a real Pi: who sees it, that it is read with the login's saved key and only while someone looks,
// what a failed read and a sign-in again do to it.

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
import { within } from "@earendil-works/pi-roam/v1/testing";
import type { SyntheticProviderId } from "../roam/contract.ts";
import { type QuotaNow, SyntheticQuota } from "../roam/quota.ts";
import { FakeSynthetic, made, type Pi, quotaAnswer, row, signedIn, startPi } from "./support.ts";

let synthetic: FakeSynthetic;
let pi: Pi;
before(async () => {
	synthetic = new FakeSynthetic();
	pi = await startPi();
});
after(async () => {
	try {
		await pi?.server.close(context);
	} finally {
		synthetic?.close();
	}
});

type Quota = Reference<typeof SyntheticQuota>;

/** Runs `fn` with `who`'s hold of login `provider`'s quota. */
function looking<T>(
	who: PiRoamPrincipal,
	provider: SyntheticProviderId,
	fn: (ref: Quota, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return pi.server.host.root(
		async (ctx) => fn(await ctx.get(SyntheticQuota, { workspace: pi.pi, provider }), ctx),
		context,
		{ principal: who },
	);
}

const weekly = ({ limits }: QuotaNow) => limits.find(({ of }) => of === "weekly")?.left;

it("is read with the login's saved key, only once someone looks, and again at Refresh", async () => {
	synthetic.answer("syn_looks", () => [row("hf:a/one")]);
	let left = 98;
	synthetic.quota("syn_looks", () => quotaAnswer(left));
	const mia = await pi.person("Mia");
	const provider = await made(pi, mia, "syn_looks");
	await pi.holding(mia, provider, async (ref, ctx) => {
		await until(ref.models, ({ rows }) => rows.length === 1, within("the list", ctx));
	});
	assert.equal(synthetic.quotasAsked("syn_looks"), 0, "holding the login reads no quota");
	await looking(mia, provider, async (ref, ctx) => {
		const first = await until(ref.now, (now) => weekly(now) === 98, within("the quota", ctx));
		assert.deepEqual(
			first.limits.map(({ of }) => of),
			["weekly", "search"],
		);
		assert.equal(first.problem, "none");
		assert.equal(synthetic.quotasAsked("syn_looks"), 1);
		left = 97;
		await ref.refresh({}, ctx);
		await until(ref.now, (now) => weekly(now) === 97, within("the new quota", ctx));
		assert.equal(synthetic.quotasAsked("syn_looks"), 2);
	});
	assert.deepEqual(pi.server.errors, []);
});

it("shares one read among everyone looking", async () => {
	synthetic.answer("syn_shared", () => [row("hf:a/one")]);
	const answer = Promise.withResolvers<unknown>();
	synthetic.quota("syn_shared", () => answer.promise);
	const mia = await pi.person("Mia");
	const provider = await made(pi, mia, "syn_shared");
	await looking(mia, provider, async (ref, ctx) => {
		const asked = [
			ref.refresh({}, ctx),
			ref.refresh({}, ctx),
			looking(mia, provider, (own, at) => own.refresh({}, at)),
		];
		answer.resolve(quotaAnswer(50));
		await Promise.all(asked);
		await until(ref.now, (now) => weekly(now) === 50, within("the quota", ctx));
	});
	assert.equal(synthetic.quotasAsked("syn_shared"), 1);
});

it("is for people who manage the login: an Editor and someone outside are denied", async () => {
	synthetic.answer("syn_managed", () => [row("hf:a/one")]);
	synthetic.quota("syn_managed", () => quotaAnswer());
	const mia = await pi.person("Mia");
	const provider = await made(pi, mia, "syn_managed");
	for (const who of [await pi.person("Ed"), await pi.person("Olaf", "outside")]) {
		await assert.rejects(
			looking(who, provider, (ref, ctx) => ref.refresh({}, ctx)),
			/for people who manage it/,
		);
	}
	assert.equal(synthetic.quotasAsked("syn_managed"), 0);
	const ann = await pi.person("Ann");
	await pi.role({ kind: "person", person: ann.person }, "admin", provider);
	await looking(ann, provider, async (ref, ctx) => {
		await until(ref.now, (now) => weekly(now) !== undefined, within("the quota", ctx));
		// Taken away while she looks: the hold ends.
		await pi.role({ kind: "person", person: ann.person }, "viewer", provider);
		await until(ref.state, ({ kind }) => kind !== "live" && kind !== "loading", within("the denial", ctx));
	});
});

it("keeps the last quota through a failed read, and says a refused key", async () => {
	synthetic.answer("syn_fails", () => [row("hf:a/one")]);
	let answer: unknown = quotaAnswer(60);
	synthetic.quota("syn_fails", () => answer);
	const mia = await pi.person("Mia");
	const provider = await made(pi, mia, "syn_fails");
	await looking(mia, provider, async (ref, ctx) => {
		let good = await until(ref.now, (now) => weekly(now) === 60, within("the quota", ctx));
		for (const [answered, problem] of [
			[503, "unreachable"],
			["no quota", "unreachable"],
			[{ message: "oops" }, "unreachable"],
			[401, "refused"],
		] as const) {
			answer = answered;
			await ref.refresh({}, ctx);
			const now = await until(ref.now, (value) => value.problem === problem, within(problem, ctx));
			assert.deepEqual(now, { ...good, problem });
			answer = quotaAnswer(60);
			await ref.refresh({}, ctx);
			good = await until(ref.now, (value) => value.problem === "none", within("a good read", ctx));
		}
	});
	assert.deepEqual(pi.server.errors, []);
});

it("drops the old key's quota at a sign-in again, also one still on its way", async () => {
	synthetic.answer("syn_old_key", () => [row("hf:a/one")]);
	synthetic.answer("syn_new_key", () => [row("hf:a/one")]);
	const late = Promise.withResolvers<unknown>();
	const asked = Promise.withResolvers<void>();
	synthetic.quota("syn_old_key", () => {
		if (synthetic.quotasAsked("syn_old_key") === 1) return quotaAnswer(10);
		asked.resolve();
		return late.promise;
	});
	synthetic.quota("syn_new_key", () => quotaAnswer(90));
	const mia = await pi.person("Mia");
	const provider = await made(pi, mia, "syn_old_key");
	await looking(mia, provider, async (ref, ctx) => {
		await until(ref.now, (now) => weekly(now) === 10, within("the old quota", ctx));
		const refreshed = ref.refresh({}, ctx);
		await asked.promise;
		const attempt = await signedIn(pi, mia, { type: "api_key", key: "syn_new_key" });
		await pi.holding(mia, provider, async (login, at) => {
			await withTicks(login, "manage")!.signInAgain({ attempt }, at);
		});
		await until(ref.now, (now) => weekly(now) === 90, within("the new quota", ctx));
		late.resolve(quotaAnswer(10));
		await refreshed;
		await ref.refresh({}, ctx);
		assert.equal(weekly(ref.now.value), 90);
	});
	assert.deepEqual(pi.server.errors, []);
});

it("reads with a new key at once, not after the old key's read", async () => {
	synthetic.answer("syn_stalled", () => [row("hf:a/one")]);
	synthetic.answer("syn_prompt", () => [row("hf:a/one")]);
	const asked = Promise.withResolvers<void>();
	synthetic.quota("syn_stalled", () => {
		asked.resolve();
		return new Promise(() => {});
	});
	synthetic.quota("syn_prompt", () => quotaAnswer(90));
	const mia = await pi.person("Mia");
	const provider = await made(pi, mia, "syn_stalled");
	await looking(mia, provider, async (ref, ctx) => {
		await asked.promise;
		const attempt = await signedIn(pi, mia, { type: "api_key", key: "syn_prompt" });
		const started = performance.now();
		await pi.holding(mia, provider, async (login, at) => {
			await withTicks(login, "manage")!.signInAgain({ attempt }, at);
		});
		await until(ref.now, (now) => weekly(now) === 90, within("the new quota", ctx));
		// The stalled read alone would have taken its ten seconds.
		assert.ok(performance.now() - started < 8_000);
	});
	assert.deepEqual(pi.server.errors, []);
});
