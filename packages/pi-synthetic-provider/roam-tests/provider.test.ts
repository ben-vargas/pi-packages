// The Synthetic kind in a whole Pi, built as a Pi builds it, with Auth and Secrets for real and Synthetic faked: the
// cases every model provider passes, then its own: the key, a list per key, a refresh that fails or is overtaken, and
// what goes with a login. One server for the file (a start takes seconds), a login and a key of its own for each case.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context, type Source, until } from "@earendil-works/pi-roam/v1";
import type { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { ids, modelProviderCases, within } from "@earendil-works/pi-roam/v1/testing";
import { ListValue, SyntheticAccount } from "../roam/account.ts";
import { SyntheticProvider, type SyntheticProviderId } from "../roam/contract.ts";
import {
	FakeSynthetic,
	keyKept,
	type Login,
	made,
	type Person,
	type Pi,
	piOn,
	row,
	signedIn,
	startPi,
	stored,
} from "./support.ts";

let synthetic: FakeSynthetic;
let pi: Pi;
before(async () => {
	synthetic = new FakeSynthetic();
	pi = await startPi();
	await pi.role({ kind: "agent", session: agent.session }, "viewer");
});
after(async () => {
	try {
		await pi?.server.close(context);
	} finally {
		synthetic?.close();
	}
});

/** A session's agents, let in on the logins of Pi's workspace. */
const agent = { kind: "worker", session: ids.session("s1") } as const;

let logins = 0;
/** A new person with a login of a new key, which Synthetic answers with models `list`. */
async function login(...list: string[]): Promise<{ mia: Person; provider: SyntheticProviderId; key: string }> {
	const key = `syn_key_${++logins}`;
	synthetic.answer(key, () => list.map((id) => row(id)));
	const mia = await pi.person("Mia");
	return { mia, provider: await made(pi, mia, key), key };
}

/** The models `ref` lists once `model` is among them. */
async function listing(ref: Login, model: string): Promise<string[]> {
	const { rows } = await until(
		ref.models,
		({ rows }) => rows.some((each) => each.model === model),
		within(`${model} listed`, context),
	);
	return rows.map((each) => each.model);
}

modelProviderCases("Synthetic", async () => {
	const { mia, provider } = await login("hf:b/two", "hf:a/one");
	const reader = await pi.person("Rob");
	await pi.role({ kind: "person", person: reader.person }, "viewer", provider);
	return {
		host: pi.server.host,
		Kind: SyntheticProvider,
		workspace: pi.pi,
		provider,
		maker: mia,
		reader,
		outsider: await pi.person("Oda", "outside"),
		agent,
	};
});

describe("a Synthetic login's models", () => {
	it("are the built-in aliases until Synthetic's list for its key is there, then that list", async () => {
		const answer = Promise.withResolvers<void>();
		const { mia, provider, key } = await login();
		synthetic.answer(key, async () => {
			await answer.promise;
			return [row("hf:a/one"), row("hf:no/tools", { supported_features: ["reasoning"] })];
		});
		await pi.holding(mia, provider, async (ref) => {
			assert.ok((await listing(ref, "syn:large:text")).includes("syn:small:text"));
			answer.resolve();
			assert.deepEqual(await listing(ref, "hf:a/one"), ["hf:a/one"]);
		});
	});

	it("stay the last good list when a refresh fails or brings none Pi can use, which says so", async () => {
		const { mia, provider, key } = await login("hf:a/one");
		await pi.holding(mia, provider, async (ref, ctx) => {
			await listing(ref, "hf:a/one");
			const before = ref.modelsRefreshedAt.value;
			for (const answer of [() => 503, () => [], () => [row("hf:off", { always_on: false })]]) {
				synthetic.answer(key, answer);
				await assert.rejects(ref.refreshModels!({}, ctx), { code: "benvargas.synthetic.refresh-failed" });
			}
			assert.deepEqual(ref.modelsRefreshedAt.value, before);
			assert.deepEqual(await listing(ref, "hf:a/one"), ["hf:a/one"]);
			synthetic.answer(key, () => [row("hf:b/two")]);
			await ref.refreshModels!({}, ctx);
			assert.deepEqual(await listing(ref, "hf:b/two"), ["hf:b/two"]);
		});
	});

	it("are asked for again only after a while when a fetch failed, however often the login is held", async () => {
		const { mia, provider, key } = await login();
		synthetic.answer(key, () => 503);
		await pi.holding(mia, provider, async () => {
			while ((await stored(pi, provider)).models === undefined) await sleep(10);
		});
		for (let hold = 0; hold < 3; hold++) {
			await pi.holding(mia, provider, async (ref) => {
				await listing(ref, "syn:large:text");
				await sleep(50);
			});
		}
		assert.equal(synthetic.asked(key), 1);
	});

	it("saved by another version of the mapping are fetched again, the login untouched", async () => {
		const { mia, provider, key } = await login("hf:a/one");
		await pi.holding(mia, provider, (ref) => listing(ref, "hf:a/one"));
		const { token } = await stored(pi, provider);
		const old = { format: 0, token: token!, models: [{ other: "shape" }], checkedAt: Date.now(), retryAt: 0 };
		await pi.server.host.root(async (ctx) => {
			await (await ctx.get(ListValue["~owner"].Store, {})).start({ thing: provider, value: old }, ctx);
		}, context);
		await pi.holding(mia, provider, async (ref) => {
			assert.deepEqual(await listing(ref, "hf:a/one"), ["hf:a/one"]);
			assert.equal(ref.info.value.status, "signedIn");
		});
		assert.equal(synthetic.asked(key), 2);
	});

	it("are defined for a session's requests as Synthetic's, and only the ones listed", async () => {
		const { mia, provider } = await login("hf:a/one");
		await pi.holding(mia, provider, (ref) => listing(ref, "hf:a/one"));
		await pi.server.host.root(async (ctx) => {
			const account = await ctx.get(SyntheticAccount, { provider });
			const definition = (await account.definition({ model: ids.model("hf:a/one") }, ctx)) as object;
			assert.equal((definition as { api?: unknown }).api, "openai-completions");
			assert.equal(await account.definition({ model: ids.model("syn:large:text") }, ctx), null);
		}, context);
	});
});

describe("a Synthetic login's key", () => {
	it("answers an agent's requests, and no person sees it", async () => {
		const { mia, provider, key } = await login("hf:a/one");
		await pi.holding(agent, provider, async (ref, ctx) => {
			assert.deepEqual(await ref.authorize!({}, ctx), { auth: { apiKey: key } });
		});
		await pi.holding(mia, provider, async (ref) => {
			assert.equal(ref.authorize, undefined);
			const { rows } = await until(ref.models, ({ rows }) => rows.length > 0, within("the models", context));
			assert.ok(!JSON.stringify([ref.info.value, rows]).includes(key));
		});
	});

	it("is in no failed refresh's words, whatever Synthetic answered", async () => {
		const { mia, provider, key } = await login("hf:a/one");
		const echo = `Bearer ${key}`;
		const answers = [
			() => new Response("", { status: 401, statusText: `bad ${echo}` }),
			() => new Response(`${key} is no key`, { status: 200 }),
			() => new Response(JSON.stringify({ data: key }), { status: 200 }),
			() => [row(`hf:model/${key}`)],
			() => Promise.reject(new Error(`connect failed for ${echo}`)),
		];
		await pi.holding(mia, provider, async (ref, ctx) => {
			await listing(ref, "hf:a/one");
			for (const answer of answers) {
				synthetic.answer(key, answer);
				await assert.rejects(ref.refreshModels!({}, ctx), (error: Error & { details?: unknown }) => {
					assert.match(error.message, /'s models: Synthetic /);
					return !`${error.stack} ${JSON.stringify(error.details)}`.includes(key);
				});
			}
		});
	});

	it("replaced by a sign-in again: its own list, the old key gone, a fetch with the old one overtaken", async () => {
		const { mia, provider, key } = await login("hf:a/one");
		await pi.holding(mia, provider, async (ref, ctx) => {
			await listing(ref, "hf:a/one");
			const asked = Promise.withResolvers<void>();
			const answer = Promise.withResolvers<void>();
			synthetic.answer(key, async () => {
				asked.resolve();
				await answer.promise;
				return [row("hf:old/model")];
			});
			const refresh = assert.rejects(ref.refreshModels!({}, ctx), { code: "benvargas.synthetic.refresh-failed" });
			await asked.promise;
			const { token } = await stored(pi, provider);
			synthetic.answer(`${key}_new`, () => [row("hf:new/model")]);
			const attempt = await signedIn(pi, mia, { type: "api_key", key: `${key}_new` });
			await ref.signInAgain!({ attempt }, ctx);
			// The old key's fetch ends without its answer, which then counts for nothing.
			await refresh;
			answer.resolve();
			assert.deepEqual(await listing(ref, "hf:new/model"), ["hf:new/model"]);
			assert.equal(await keyKept(pi, provider, token!), false);
			assert.deepEqual((await stored(pi, provider)).models, ["hf:new/model"]);
		});
		await pi.holding(agent, provider, async (ref, ctx) => {
			assert.deepEqual(await ref.authorize!({}, ctx), { auth: { apiKey: `${key}_new` } });
		});
	});

	it("replaced twice at once: one of the two is kept, and it works", async () => {
		const { mia, provider, key } = await login("hf:a/one");
		await pi.holding(mia, provider, async (ref, ctx) => {
			for (const each of ["a", "b"]) synthetic.answer(`${key}_${each}`, () => [row(`hf:${each}/model`)]);
			const attempts = await Promise.all(
				["a", "b"].map((each) => signedIn(pi, mia, { type: "api_key", key: `${key}_${each}` })),
			);
			await Promise.all(attempts.map((attempt) => ref.signInAgain!({ attempt }, ctx)));
		});
		await pi.holding(agent, provider, async (ref, ctx) => {
			const { auth } = await ref.authorize!({}, ctx);
			assert.match(auth.apiKey ?? "", new RegExp(`^${key}_[ab]$`));
		});
	});

	it("replaced while requests ask for it fails none, and is not handed out after", async () => {
		const { mia, provider, key } = await login("hf:a/one");
		await pi.holding(mia, provider, async (ref, ctx) => {
			let latest = key;
			for (let turn = 0; turn < 10; turn++) {
				const next = `${key}_turn_${turn}`;
				synthetic.answer(next, () => [row("hf:a/one")]);
				const attempt = await signedIn(pi, mia, { type: "api_key", key: next });
				const asking = pi.holding(agent, provider, (held, agentCtx) =>
					Promise.all(Array.from({ length: 5 }, () => held.authorize!({}, agentCtx))),
				);
				await ref.signInAgain!({ attempt }, ctx);
				// One that asked before the key was replaced may have the old one; none fails.
				for (const { auth } of await asking) assert.ok(auth.apiKey === latest || auth.apiKey === next);
				latest = next;
				await pi.holding(agent, provider, async (held, agentCtx) => {
					assert.deepEqual(await held.authorize!({}, agentCtx), { auth: { apiKey: next } });
				});
			}
		});
	});

	it("that can't be read any more asks for a sign-in again, which mends it", async () => {
		const { mia, provider, key } = await login("hf:a/one");
		await pi.holding(mia, provider, async (ref, ctx) => {
			await listing(ref, "hf:a/one");
			await pi.server.host.root(
				async (root) => (await root.get(Secrets, {})).keepOnly({ thing: provider }, root),
				context,
			);
			await assert.rejects(ref.refreshModels!({}, ctx), { code: "benvargas.synthetic.sign-in-again" });
			await until(ref.info, ({ status }) => status === "signInAgain", within("the status", ctx));
			await until(ref.modelsRefreshedAt, ({ kind }) => kind === "none", within("nothing to refresh", ctx));
			const attempt = await signedIn(pi, mia, { type: "api_key", key });
			await ref.signInAgain!({ attempt }, ctx);
			await until(ref.info, ({ status }) => status === "signedIn", within("the status", ctx));
		});
	});

	it("is a person's own finished sign-in: a make without one makes nothing", async () => {
		const mia = await pi.person("Mia");
		const bob = await pi.person("Bob");
		const attempt = await signedIn(pi, mia, { type: "api_key", key: "syn_key_make" });
		const make = (by: Source, attempt: AttemptId) =>
			pi.things.make({ kind: SyntheticProvider.name, name: "S", workspace: pi.pi, input: { attempt }, by }, context);
		const byMia = { kind: "person", person: mia.person } as const;
		await assert.rejects(make(byMia, "none" as AttemptId), "no attempt");
		await assert.rejects(make({ kind: "person", person: bob.person }, attempt), "another person's");
		await assert.rejects(make({ kind: "plugin", plugin: ids.plugin("test.maker") }, attempt), "no person");
		for (const credential of [
			{ type: "api_key", key: "two words" },
			{ type: "api_key", key: "short" },
			{ type: "api_key", key: '"syn_quoted_key"' },
			null,
		]) {
			await assert.rejects(make(byMia, await signedIn(pi, mia, credential)), JSON.stringify(credential));
		}
	});
});

it("a deleted login leaves no key and no list behind", async () => {
	const { mia, provider } = await login("hf:a/one");
	await pi.holding(mia, provider, (ref) => listing(ref, "hf:a/one"));
	const { token } = await stored(pi, provider);
	await pi.things.remove({ workspace: pi.pi, thing: provider }, context);
	// All go with the thing's retirement, a moment after it: the case's limit bounds the wait.
	while (await keyKept(pi, provider, token!)) await sleep(20);
	const gone = { token: undefined, models: undefined };
	while (JSON.stringify(await stored(pi, provider)) !== JSON.stringify(gone)) await sleep(20);
});

it("what the server reported is failed refreshes, in the plugin's own words", () => {
	const reported = pi.server.errors.map((error) => JSON.stringify(error, errorText));
	const others = reported.filter(
		(each) => !/models were not refreshed.*Synthetic answered with HTTP status 503/.test(each),
	);
	assert.deepEqual(others, []);
});

/** `JSON.stringify`'s replacer giving an error by its message. */
function errorText(_key: string, value: unknown): unknown {
	return value instanceof Error ? value.message : value;
}

it("a restarted Pi shows the saved list without a request, and drops a key a cut-off sign-in left", async () => {
	const { mia, provider, key } = await login("hf:a/one");
	await pi.holding(mia, provider, (ref) => listing(ref, "hf:a/one"));
	const asked = synthetic.asked(key);
	const left = await pi.server.host.root(
		async (ctx) => (await ctx.get(Secrets, {})).put({ thing: provider, value: new Uint8Array([1]) }, ctx),
		context,
	);
	assert.equal(await keyKept(pi, provider, left), true);
	pi = await piOn(await pi.server.restart(context));
	await pi.holding(mia, provider, async (ref) => {
		assert.deepEqual(await listing(ref, "hf:a/one"), ["hf:a/one"]);
	});
	assert.equal(synthetic.asked(key), asked);
	assert.equal(await keyKept(pi, provider, left), false);
	await pi.holding(agent, provider, async (ref, ctx) => {
		assert.deepEqual(await ref.authorize!({}, ctx), { auth: { apiKey: key } });
	});
});
