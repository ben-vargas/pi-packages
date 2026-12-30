// What the server tests share: Ollama Cloud's answers in place of the network, and a whole Pi with the plugin.

import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type Party,
	type PiRoamPrincipal,
	type Reference,
	type Rung,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { makeThing, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { CredentialSignIns } from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	person,
	type TestServer,
	type TestThings,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { ListValue, LoginValue } from "../roam/account.ts";
import { OllamaCloudProvider, type OllamaCloudProviderId } from "../roam/contract.ts";
import { FLOW } from "../roam/sign-in.ts";

/** The package: the Pi Roam plugin in `roam/`, and the code it shares with the Pi extension beside it. */
export const PACKAGE = fileURLToPath(new URL("../", import.meta.url));

/** A person of the test's. */
export type Person = Extract<PiRoamPrincipal, { kind: "person" }>;

/** A model as Ollama's `/api/show` describes it: one that chats, uses tools and reasons at two levels. */
export function details(fields: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		capabilities: ["completion", "tools", "thinking"],
		thinking: { values: [false, "low", "high"], default: "high" },
		model_info: { "general.architecture": "", ".context_length": 262_144 },
		...fields,
	};
}

/** What `/api/balance` answered an older plan on 2026-12-29, its times from now. */
export function balance(session = 99.95): Record<string, unknown> {
	const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
	return {
		included: {
			session: { remaining_percent: session, resets_at: at(186.5) },
			weekly: { remaining_percent: 40, resets_at: at(4 * 1440 + 19 * 60 + 0.5) },
		},
		purchased: { balance_usd: 0 },
	};
}

/** What `/api/usage` answers: requests by model, as for an older plan. */
export function used(...models: [model: string, requests: number][]): Record<string, unknown> {
	const requests = models.reduce((sum, [, count]) => sum + count, 0);
	return {
		totals: { request_count: requests, groups: models.map(([model, request_count]) => ({ model, request_count })) },
	};
}

type Answered = unknown | number | Response;
export type Answer = () => Answered | Promise<Answered>;

/**
 * Ollama Cloud's own API for a whole test file: lists are fetched in the background too, so no request may reach the
 * network, whichever case is running. The model list is one for everyone; what is left and used is each key's.
 */
export class FakeOllama {
	readonly #real = globalThis.fetch;
	/** The models listed, by id: each its details, or what its details' request is answered with. */
	models: Record<string, Answered | Answer> = { "first-model": details() };
	/** Answers the list itself, over `models`. */
	list: Answer | undefined;
	/** The pricing page. */
	pricing: Answer = () => 404;
	readonly #balances = new Map<string, Answer>();
	readonly #usages = new Map<string, Answer>();
	/** Answers a search and a page, from their request. */
	web: (path: string, body: Record<string, unknown>) => Answered = () => 404;
	readonly #asked: { readonly path: string; readonly key: string }[] = [];

	constructor() {
		globalThis.fetch = async (input, init) => {
			const url = new URL(input instanceof Request ? input.url : input);
			if (url.hostname === "127.0.0.1") return this.#real(input, init);
			if (url.origin !== "https://ollama.com") throw new Error(`the test has no network: ${url}`);
			init?.signal?.throwIfAborted();
			const key = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "") ?? "";
			this.#asked.push({ path: url.pathname, key });
			const ended = Promise.withResolvers<never>();
			ended.promise.catch(() => {});
			init?.signal?.addEventListener("abort", () => ended.reject(init.signal?.reason), { once: true });
			const answer = await Promise.race([this.#answer(url.pathname, key, init?.body), ended.promise]);
			if (answer instanceof Response) return answer;
			// An error's text quotes the key, as a server's may.
			if (typeof answer === "number") return new Response(`refused: ${key}`, { status: answer });
			return Response.json(answer);
		};
	}

	async #answer(path: string, key: string, body: unknown): Promise<Answered> {
		switch (path) {
			case "/api/tags":
				return this.list?.() ?? { models: Object.keys(this.models).map((name) => ({ name })) };
			case "/api/web_search":
			case "/api/web_fetch":
				return this.web(path, JSON.parse(String(body)) as Record<string, unknown>);
			case "/pricing":
				return this.pricing();
			case "/api/show": {
				const model = this.models[(JSON.parse(String(body)) as { model: string }).model] ?? 404;
				return typeof model === "function" ? (model as Answer)() : model;
			}
			case "/api/balance":
				return (this.#balances.get(key) ?? (() => balance()))();
			case "/api/usage":
				return (this.#usages.get(key) ?? (() => used()))();
		}
		throw new Error(`the test has no answer for ${path}`);
	}

	/** Answers `/api/balance` for `key` from now on: a body, or a status. */
	balance(key: string, answer: Answer): void {
		this.#balances.set(key, answer);
	}

	/** Answers `/api/usage` for `key` from now on: a body, or a status. */
	usage(key: string, answer: Answer): void {
		this.#usages.set(key, answer);
	}

	/** How many requests came for `path`, with `key` where one is given. */
	asked(path: string, key?: string): number {
		return this.#asked.filter((each) => each.path === path && (key === undefined || each.key === key)).length;
	}

	/** Gives the network back. */
	close(): void {
		globalThis.fetch = this.#real;
	}
}

/** A whole Pi in the test's process, with the plugin as a Pi builds it. */
export type Pi = {
	readonly server: TestServer;
	readonly things: TestThings;
	/** Pi's workspace, where the cases' logins live. */
	readonly pi: WorkspaceId;
	/** A new person, an Editor of Pi's workspace unless `outside`. */
	person(name: string, outside?: "outside"): Promise<Person>;
	role(who: Party, role: Rung, thing?: OllamaCloudProviderId): Promise<unknown>;
	/** Runs `fn` with `who`'s hold of login `provider`. */
	holding<T>(
		who: PiRoamPrincipal,
		provider: OllamaCloudProviderId,
		fn: (ref: Login, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
	): Promise<T>;
};

/** A login as a caller holds it. */
export type Login = Reference<typeof OllamaCloudProvider.contract>;

/** Starts a Pi with the plugin of package `plugin` (this one by default) and the built-ins a login needs. */
export async function startPi(plugin = PACKAGE): Promise<Pi> {
	return piOn(await testServer({ plugins: [plugin], leaveOut: LEFT_OUT }, context));
}

/** The Pi of `server`, its vault ready. */
export async function piOn(server: TestServer): Promise<Pi> {
	const things = await thingsStore(server.host, context);
	const { pi } = things;
	// A key is refused until the Pi has made its vault, a moment after its start.
	await server.host.root(async (ctx) => {
		const vault = (await ctx.get(OneThing, { kind: FileVaultKind.name })).thing;
		await until(vault, (id) => id !== "", within("the file vault", ctx));
	}, context);
	return {
		server,
		things,
		pi,
		person: (name, outside) => person(server, { name, in: outside === undefined ? [pi] : [] }, context),
		role: (party, role, thing) =>
			things.setRole(
				{ workspace: pi, party, role, source: MANUAL, by: MANUAL, ...(thing === undefined ? {} : { thing }) },
				context,
			),
		holding: (principal, provider, fn) =>
			server.host.root(
				async (ctx) => fn(await ctx.get(OllamaCloudProvider.contract, { workspace: pi, thing: provider }), ctx),
				context,
				{ principal },
			),
	};
}

/** Who sets a case's roles. */
const MANUAL = { kind: "manual" } as const;

/** The built-in plugins a login's cases don't need. */
const LEFT_OUT = [
	"agent-to-agent",
	"backup",
	"canvas",
	"debug",
	"host-bridge",
	"html-widgets",
	"markdown-documents",
	"radius",
	"ssh",
	"terminals",
	"vcs",
];

/** A finished sign-in of `person` holding `credential`, as the flow leaves one. */
export async function signedIn({ server }: Pi, { person }: Person, credential: unknown): Promise<AttemptId> {
	return server.host.root(
		async (ctx) => (await ctx.get(CredentialSignIns, { person })).hold({ flow: FLOW, credential }, ctx),
		context,
	);
}

/** `person`'s Ollama Cloud login in Pi, made with `key`; its maker is its Admin. */
export async function made(pi: Pi, person: Person, key: string): Promise<OllamaCloudProviderId> {
	const attempt = await signedIn(pi, person, { type: "api_key", key });
	const provider = await pi.server.host.root(async (ctx) => {
		const { thing } = await makeThing(
			await ctx.get(Things, {}),
			OllamaCloudProvider,
			{ workspace: pi.pi, name: "Ollama Cloud", input: { attempt }, by: { kind: "person", person: person.person } },
			ctx,
		);
		return thing;
	}, context);
	await pi.role({ kind: "person", person: person.person }, "admin", provider);
	return provider;
}

/** Login `provider` as stored: its key's token and its saved models' ids; `undefined` where nothing is. */
export async function stored(
	{ server }: Pi,
	provider: OllamaCloudProviderId,
): Promise<{ readonly token: string | undefined; readonly models: readonly string[] | undefined }> {
	return server.host.root(async (ctx) => {
		// Each value's own shape (`LoginValue`, `ListValue`), which its owner's contract doesn't name.
		const read = async <T>(Value: typeof LoginValue | typeof ListValue) => {
			const { values } = await ctx.get(Value["~owner"].Store, {});
			return ((await values.get(provider, ctx)) as unknown as { readonly value: T } | undefined)?.value;
		};
		const login = await read<{ readonly token: string }>(LoginValue);
		const list = await read<{ readonly models: readonly { readonly id: string }[] }>(ListValue);
		return { token: login?.token, models: list?.models.map(({ id }) => id) };
	}, context);
}

/** Whether Secrets still has a key of `provider` at `token`. */
export function keyKept({ server }: Pi, provider: OllamaCloudProviderId, token: string): Promise<boolean> {
	return server.host.root(
		async (ctx) =>
			(await ctx.get(Secrets, {})).get({ thing: provider, token }, ctx).then(
				() => true,
				() => false,
			),
		context,
	);
}
