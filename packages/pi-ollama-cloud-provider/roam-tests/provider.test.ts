// The Ollama Cloud kind in a whole Pi, built as a Pi builds it, with Auth and Secrets for real and Ollama faked: the cases
// every model provider passes, then its own: the public list, a refresh that fails, the key, and what goes with a login.
// One server for the file (a start takes seconds), a login and a key of its own for each case.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context, type Source, until } from "@earendil-works/pi-roam/v1";
import type { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { ids, modelProviderCases, within } from "@earendil-works/pi-roam/v1/testing";
import { ListValue, OllamaCloudAccount } from "../roam/account.ts";
import { OllamaCloudProvider, type OllamaCloudProviderId } from "../roam/contract.ts";
import { LIST_FORMAT } from "../roam/models.ts";
import {
	details,
	FakeOllama,
	keyKept,
	type Login,
	made,
	type Person,
	type Pi,
	piOn,
	signedIn,
	startPi,
	stored,
} from "./support.ts";

let ollama: FakeOllama;
let pi: Pi;
before(async () => {
	ollama = new FakeOllama();
	pi = await startPi();
	await pi.role({ kind: "agent", session: agent.session }, "viewer");
});
after(async () => {
	try {
		await pi?.server.close(context);
	} finally {
		ollama?.close();
	}
});

/** A session's agents, let in on the logins of Pi's workspace. */
const agent = { kind: "worker", session: ids.session("s1") } as const;

let logins = 0;
/** A new person with a login of a new key, Ollama listing `models` from now on. */
async function login(...models: string[]): Promise<{ mia: Person; provider: OllamaCloudProviderId; key: string }> {
	list(...models);
	const key = `ollama_key_${++logins}.secret`;
	const mia = await pi.person("Mia");
	return { mia, provider: await made(pi, mia, key), key };
}

/** Has Ollama list `models`. */
function list(...models: string[]): void {
	ollama.list = undefined;
	ollama.models = Object.fromEntries(models.map((id) => [id, details()]));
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

modelProviderCases("Ollama Cloud", async () => {
	const { mia, provider } = await login("two", "one");
	const reader = await pi.person("Rob");
	await pi.role({ kind: "person", person: reader.person }, "viewer", provider);
	return {
		host: pi.server.host,
		Kind: OllamaCloudProvider,
		workspace: pi.pi,
		provider,
		maker: mia,
		reader,
		outsider: await pi.person("Oda", "outside"),
		agent,
	};
});

describe("an Ollama Cloud login's models", () => {
	it("are this version's until Ollama's list is there, then that list; reading it never takes the key", async () => {
		const answer = Promise.withResolvers<void>();
		const { mia, provider, key } = await login();
		ollama.models = {
			one: async () => {
				await answer.promise;
				return details();
			},
			"no-tools": details({ capabilities: ["completion"] }),
		};
		await pi.holding(mia, provider, async (ref) => {
			assert.ok((await listing(ref, "glm-5.4")).length > 20);
			answer.resolve();
			assert.deepEqual(await listing(ref, "one"), ["one"]);
		});
		assert.equal(ollama.asked("/api/tags", key), 0);
		assert.equal(ollama.asked("/api/show", key), 0);
	});

	it("say how each reasons and when it retires", async () => {
		const { mia, provider } = await login();
		const day = new Date(Date.now() + 10 * 86_400_000).toISOString();
		ollama.models = {
			leaving: details({ retirement_on: day, thinking: { values: ["low", "max"] } }),
			plain: details(),
		};
		await pi.holding(mia, provider, async (ref) => {
			const listed = ({ rows }: { rows: readonly { model: string }[] }) => rows.some(({ model }) => model === "plain");
			const { rows } = await until(ref.models, listed, within("the list", context));
			const [leaving, plain] = rows;
			assert.match(leaving!.name, /^leaving \(retires \w+ \d+\)$/);
			assert.deepEqual(leaving!.thinkingLevels, ["low", "max"]);
			assert.equal(plain!.name, "plain");
			assert.deepEqual(plain!.thinkingLevels, ["off", "low", "high"]);
		});
	});

	it("stay the last good list when a refresh fails or brings none Pi can use, which says so", async () => {
		const { mia, provider } = await login("one");
		await pi.holding(mia, provider, async (ref, ctx) => {
			await listing(ref, "one");
			const before = ref.modelsRefreshedAt.value;
			for (const answer of [() => 503, () => ({ models: [] }), () => ({ models: "none" })]) {
				ollama.list = answer;
				await assert.rejects(ref.refreshModels!({}, ctx), { code: "benvargas.ollama-cloud.refresh-failed" });
			}
			list("one");
			ollama.models.two = 500;
			await assert.rejects(ref.refreshModels!({}, ctx), { code: "benvargas.ollama-cloud.refresh-failed" });
			assert.deepEqual(ref.modelsRefreshedAt.value, before);
			assert.deepEqual(await listing(ref, "one"), ["one"]);
			list("two");
			await ref.refreshModels!({}, ctx);
			assert.deepEqual(await listing(ref, "two"), ["two"]);
		});
	});

	it("are asked for again only after a while when a fetch failed, however often the login is held", async () => {
		const { mia, provider } = await login();
		ollama.list = () => 503;
		const before = ollama.asked("/api/tags");
		await pi.holding(mia, provider, async () => {
			while ((await stored(pi, provider)).models === undefined) await sleep(10);
		});
		for (let hold = 0; hold < 3; hold++) {
			await pi.holding(mia, provider, async (ref) => {
				await listing(ref, "glm-5.4");
				await sleep(50);
			});
		}
		assert.equal(ollama.asked("/api/tags") - before, 1);
	});

	it("are read once for everyone who refreshes meanwhile", async () => {
		const { mia, provider } = await login("one");
		await pi.holding(mia, provider, async (ref, ctx) => {
			await listing(ref, "one");
			const before = ollama.asked("/api/tags");
			await Promise.all(Array.from({ length: 5 }, () => ref.refreshModels!({}, ctx)));
			assert.equal(ollama.asked("/api/tags") - before, 1);
		});
	});

	it("saved in another format are fetched again, the login untouched", async () => {
		const { mia, provider } = await login("one");
		await pi.holding(mia, provider, (ref) => listing(ref, "one"));
		const before = ollama.asked("/api/tags");
		const old = { format: 0, models: [{ other: "shape" }], checkedAt: Date.now(), retryAt: 0 };
		await pi.server.host.root(async (ctx) => {
			await (await ctx.get(ListValue["~owner"].Store, {})).start({ thing: provider, value: old }, ctx);
		}, context);
		await pi.holding(mia, provider, async (ref) => {
			assert.deepEqual(await listing(ref, "one"), ["one"]);
			assert.equal(ref.info.value.status, "signedIn");
		});
		assert.equal(ollama.asked("/api/tags") - before, 1);
	});

	it("damaged as they were saved are fetched again, the login untouched", async () => {
		const { mia, provider } = await login("one");
		await pi.holding(mia, provider, (ref) => listing(ref, "one"));
		const odd = { id: "odd", contextWindow: 1000, images: false, reasons: true, thinking: {} };
		await pi.server.host.root(async (ctx) => {
			const value = { format: LIST_FORMAT, models: [odd], checkedAt: Date.now(), retryAt: 0 };
			await (await ctx.get(ListValue["~owner"].Store, {})).start({ thing: provider, value }, ctx);
		}, context);
		await pi.holding(mia, provider, async (ref) => assert.deepEqual(await listing(ref, "odd"), ["odd"]));
		for (const models of [[null], [{ id: "one" }], []]) {
			const damaged = { format: LIST_FORMAT, models, checkedAt: Date.now(), retryAt: 0 };
			await pi.server.host.root(async (ctx) => {
				await (await ctx.get(ListValue["~owner"].Store, {})).start({ thing: provider, value: damaged }, ctx);
			}, context);
			await pi.holding(mia, provider, async (ref) => {
				assert.deepEqual(await listing(ref, "one"), ["one"]);
				assert.equal(ref.info.value.status, "signedIn");
			});
		}
	});

	it("newer than this version have the price of Ollama's pricing page, also once saved", async () => {
		const { mia, provider } = await login();
		ollama.models = { "newer-model": details() };
		ollama.pricing = () =>
			new Response(
				"Prices are per million tokens.<table><tr><th>Model</th><th>Input</th><th>Cached input</th><th>Output</th></tr><tr><td>newer-model</td><td>$3</td><td>$1</td><td>$4</td></tr></table>",
			);
		try {
			for (let turn = 0; turn < 2; turn++) {
				await pi.holding(mia, provider, async (ref) => {
					await until(
						ref.models,
						({ rows }) => {
							const row = rows.find(({ model }) => model === "newer-model");
							if (row !== undefined) assert.deepEqual(row.cost, { input: 3, output: 4, cacheRead: 1, cacheWrite: 0 });
							return row !== undefined;
						},
						within("the list", context),
					);
					// Then only the saved list can have it.
					ollama.pricing = () => 404;
				});
			}
		} finally {
			ollama.pricing = () => 404;
		}
	});

	it("keep one of this version's that the first list says nothing of the size of", async () => {
		const { mia, provider } = await login();
		ollama.models = { one: details(), "glm-5.4": details({ model_info: {} }) };
		await pi.holding(mia, provider, async (ref) => {
			assert.deepEqual(await listing(ref, "one"), ["glm-5.4", "one"]);
		});
	});

	it("are defined for a session's requests as Ollama's, and only the ones listed", async () => {
		const { mia, provider } = await login("one");
		await pi.holding(mia, provider, (ref) => listing(ref, "one"));
		await pi.server.host.root(async (ctx) => {
			const account = await ctx.get(OllamaCloudAccount, { provider });
			const definition = (await account.definition({ model: ids.model("one") }, ctx)) as Record<string, unknown>;
			assert.equal(definition.api, "openai-completions");
			assert.equal(definition.baseUrl, "https://ollama.com/v1");
			assert.equal(definition.maxTokens, 65_536);
			assert.equal(await account.definition({ model: ids.model("glm-5.4") }, ctx), null);
		}, context);
	});
});

describe("an Ollama Cloud login's key", () => {
	it("answers an agent's requests, and no person sees it", async () => {
		const { mia, provider, key } = await login("one");
		await pi.holding(agent, provider, async (ref, ctx) => {
			assert.deepEqual(await ref.authorize!({}, ctx), { auth: { apiKey: key } });
		});
		await pi.holding(mia, provider, async (ref) => {
			assert.equal(ref.authorize, undefined);
			const { rows } = await until(ref.models, ({ rows }) => rows.length > 0, within("the models", context));
			assert.ok(!JSON.stringify([ref.info.value, rows]).includes(key));
		});
	});

	it("replaced by a sign-in again: the old key is gone, the list stays", async () => {
		const { mia, provider, key } = await login("one");
		await pi.holding(mia, provider, async (ref, ctx) => {
			await listing(ref, "one");
			const before = ollama.asked("/api/tags");
			const { token } = await stored(pi, provider);
			const attempt = await signedIn(pi, mia, { type: "api_key", key: `${key}_new` });
			await ref.signInAgain!({ attempt }, ctx);
			assert.deepEqual(await listing(ref, "one"), ["one"]);
			assert.equal(await keyKept(pi, provider, token!), false);
			assert.equal(ollama.asked("/api/tags"), before);
		});
		await pi.holding(agent, provider, async (ref, ctx) => {
			assert.deepEqual(await ref.authorize!({}, ctx), { auth: { apiKey: `${key}_new` } });
		});
	});

	it("replaced twice at once: one of the two is kept, and it works", async () => {
		const { mia, provider, key } = await login("one");
		await pi.holding(mia, provider, async (ref, ctx) => {
			const attempts = await Promise.all(
				["a", "b"].map((each) => signedIn(pi, mia, { type: "api_key", key: `${key}_${each}` })),
			);
			await Promise.all(attempts.map((attempt) => ref.signInAgain!({ attempt }, ctx)));
		});
		await pi.holding(agent, provider, async (ref, ctx) => {
			const { auth } = await ref.authorize!({}, ctx);
			assert.ok(auth.apiKey === `${key}_a` || auth.apiKey === `${key}_b`);
		});
	});

	it("replaced while requests ask for it fails none, and is not handed out after", async () => {
		const { mia, provider, key } = await login("one");
		await pi.holding(mia, provider, async (ref, ctx) => {
			let latest = key;
			for (let turn = 0; turn < 10; turn++) {
				const next = `${key}_turn_${turn}`;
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
		const { mia, provider, key } = await login("one");
		await pi.holding(mia, provider, async (ref, ctx) => {
			await listing(ref, "one");
			await pi.server.host.root(
				async (root) => (await root.get(Secrets, {})).keepOnly({ thing: provider }, root),
				context,
			);
			await assert.rejects(
				pi.holding(agent, provider, (held, agentCtx) => held.authorize!({}, agentCtx)),
				{ code: "benvargas.ollama-cloud.sign-in-again" },
			);
			await until(ref.info, ({ status }) => status === "signInAgain", within("the status", ctx));
			await until(ref.modelsRefreshedAt, ({ kind }) => kind === "none", within("nothing to refresh", ctx));
			await until(ref.models, ({ rows }) => rows.length === 0, within("no models", ctx));
			await assert.rejects(ref.refreshModels!({}, ctx), { code: "benvargas.ollama-cloud.sign-in-again" });
			const attempt = await signedIn(pi, mia, { type: "api_key", key });
			await ref.signInAgain!({ attempt }, ctx);
			await until(ref.info, ({ status }) => status === "signedIn", within("the status", ctx));
			assert.deepEqual(await listing(ref, "one"), ["one"]);
		});
	});

	it("is a person's own finished sign-in: a make without one makes nothing", async () => {
		const mia = await pi.person("Mia");
		const bob = await pi.person("Bob");
		const attempt = await signedIn(pi, mia, { type: "api_key", key: "ollama_key_make" });
		const make = (by: Source, attempt: AttemptId) =>
			pi.things.make({ kind: OllamaCloudProvider.name, name: "S", workspace: pi.pi, input: { attempt }, by }, context);
		const byMia = { kind: "person", person: mia.person } as const;
		await assert.rejects(make(byMia, "none" as AttemptId), "no attempt");
		await assert.rejects(make({ kind: "person", person: bob.person }, attempt), "another person's");
		await assert.rejects(make({ kind: "plugin", plugin: ids.plugin("test.maker") }, attempt), "no person");
		for (const credential of [{ type: "api_key", key: "two words" }, { type: "api_key", key: "short" }, null]) {
			await assert.rejects(make(byMia, await signedIn(pi, mia, credential)), JSON.stringify(credential));
		}
	});
});

it("a deleted login leaves no key and no list behind", async () => {
	const { mia, provider } = await login("one");
	await pi.holding(mia, provider, (ref) => listing(ref, "one"));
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
		(each) =>
			!/models were not refreshed.*Ollama Cloud answered \/api\/tags with HTTP status 503/.test(each) &&
			// A case let go of its login just as its list was saved: Pi says it wasn't, and the next hold fetches it again.
			!/"transaction_cancelled","object":"benvargas\.ollama-cloud\.models".*"reason":"ended"/.test(each),
	);
	assert.deepEqual(others, []);
});

/** `JSON.stringify`'s replacer giving an error by its message. */
function errorText(_key: string, value: unknown): unknown {
	return value instanceof Error ? value.message : value;
}

it("a restarted Pi shows the saved list without a request, and drops a key a cut-off sign-in left", async () => {
	const { mia, provider, key } = await login("one");
	await pi.holding(mia, provider, (ref) => listing(ref, "one"));
	const asked = ollama.asked("/api/tags");
	const left = await pi.server.host.root(
		async (ctx) => (await ctx.get(Secrets, {})).put({ thing: provider, value: new Uint8Array([1]) }, ctx),
		context,
	);
	assert.equal(await keyKept(pi, provider, left), true);
	pi = await piOn(await pi.server.restart(context));
	await pi.holding(mia, provider, async (ref) => {
		assert.deepEqual(await listing(ref, "one"), ["one"]);
	});
	assert.equal(ollama.asked("/api/tags"), asked);
	assert.equal(await keyKept(pi, provider, left), false);
	await pi.holding(agent, provider, async (ref, ctx) => {
		assert.deepEqual(await ref.authorize!({}, ctx), { auth: { apiKey: key } });
	});
});
