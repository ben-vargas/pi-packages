// What the server tests share: Synthetic's answers in place of the network, and a whole Pi with the plugin.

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
import { SYNTHETIC_MODELS_ENDPOINT, type SyntheticModel } from "../extensions/shared/catalog.ts";
import { SYNTHETIC_QUOTAS_ENDPOINT } from "../extensions/shared/quota.ts";
import { ListValue, LoginValue } from "../roam/account.ts";
import { SyntheticProvider, type SyntheticProviderId } from "../roam/contract.ts";
import { FLOW } from "../roam/sign-in.ts";

/** The package: the Pi Roam plugin in `roam/`, and the code it shares with the Pi extension beside it. */
export const PACKAGE = fileURLToPath(new URL("../", import.meta.url));

/** A person of the test's. */
export type Person = Extract<PiRoamPrincipal, { kind: "person" }>;

/** A catalog row as Synthetic answers it, `id` a model that takes tools and reasoning efforts. */
export function row(id: string, fields: Partial<SyntheticModel> = {}): SyntheticModel {
	return {
		id,
		hugging_face_id: id.replace(/^hf:/, ""),
		name: id.replace(/^hf:/, ""),
		input_modalities: ["text"],
		output_modalities: ["text"],
		context_length: 200_000,
		max_output_length: 32_000,
		pricing: { prompt: "0.000001", completion: "0.000002", input_cache_reads: "0.0000001" },
		supported_features: ["tools", "reasoning"],
		reasoning_parameters: { efforts: ["low", "high"] },
		always_on: true,
		...fields,
	};
}

/** What the model endpoint answers a request with one key: rows, a status, or a response of the case's own. */
type Answered = readonly SyntheticModel[] | number | Response;
export type Answer = () => Answered | Promise<Answered>;

/** Synthetic's quota answer to an account of the current plans, as it was on 2026-12-30; its times `minutes` from now. */
export function quotaAnswer(left = 98.14002476190477, minutes = 186.5): Record<string, unknown> {
	const at = (after: number) => new Date(Date.now() + after * 60_000).toISOString();
	return {
		subscription: { limit: 500, requests: 0, renewsAt: at(300) },
		search: { hourly: { limit: 250, requests: 15, renewsAt: at(38.5) } },
		planWeeklyLimit: { nextRegenAt: at(minutes), percentRemaining: left, nextRegenPercent: 2 },
	};
}

/**
 * Synthetic's model and quota endpoints for a whole test file: a login's list is fetched in the background too, so no request may
 * reach the network, whichever case is running. Each case answers for keys of its own.
 */
export class FakeSynthetic {
	readonly #real = globalThis.fetch;
	readonly #answers = new Map<string, Answer>();
	readonly #asked: string[] = [];
	readonly #quotas = new Map<string, () => unknown>();
	readonly #quotasAsked: string[] = [];

	constructor() {
		globalThis.fetch = async (url, init) => {
			const address = url instanceof Request ? url.url : String(url);
			if (new URL(address).hostname === "127.0.0.1") return this.#real(url, init);
			const key = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "") ?? "";
			if (address === SYNTHETIC_QUOTAS_ENDPOINT) {
				this.#quotasAsked.push(key);
				const quota = await (this.#quotas.get(key) ?? (() => 401))();
				if (typeof quota === "number") return new Response(`refused: ${key}`, { status: quota });
				return Response.json(quota);
			}
			if (address !== SYNTHETIC_MODELS_ENDPOINT) throw new Error(`the test has no network: ${address}`);
			this.#asked.push(key);
			const answered = await (this.#answers.get(key) ?? (() => 401))();
			if (answered instanceof Response) return answered;
			if (typeof answered === "number") return new Response("refused", { status: answered });
			return Response.json({ data: answered });
		};
	}

	/** Answers requests with `key` by `answer` from now on. */
	answer(key: string, answer: Answer): void {
		this.#answers.set(key, answer);
	}

	/** Answers quota requests with `key` by `answer` from now on: a body, or a status. */
	quota(key: string, answer: () => unknown): void {
		this.#quotas.set(key, answer);
	}

	/** How many quota requests came with `key`. */
	quotasAsked(key: string): number {
		return this.#quotasAsked.filter((each) => each === key).length;
	}

	/** How many requests came with `key`. */
	asked(key: string): number {
		return this.#asked.filter((each) => each === key).length;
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
	role(who: Party, role: Rung, thing?: SyntheticProviderId): Promise<unknown>;
	/** Runs `fn` with `who`'s hold of login `provider`. */
	holding<T>(
		who: PiRoamPrincipal,
		provider: SyntheticProviderId,
		fn: (ref: Login, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
	): Promise<T>;
};

/** A login as a caller holds it. */
export type Login = Reference<typeof SyntheticProvider.contract>;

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
				async (ctx) => fn(await ctx.get(SyntheticProvider.contract, { workspace: pi, thing: provider }), ctx),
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

/** `person`'s Synthetic login in Pi, made with `key`; its maker is its Admin. */
export async function made(pi: Pi, person: Person, key: string): Promise<SyntheticProviderId> {
	const attempt = await signedIn(pi, person, { type: "api_key", key });
	const provider = await pi.server.host.root(async (ctx) => {
		const { thing } = await makeThing(
			await ctx.get(Things, {}),
			SyntheticProvider,
			{ workspace: pi.pi, name: "Synthetic", input: { attempt }, by: { kind: "person", person: person.person } },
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
	provider: SyntheticProviderId,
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
export function keyKept({ server }: Pi, provider: SyntheticProviderId, token: string): Promise<boolean> {
	return server.host.root(
		async (ctx) =>
			(await ctx.get(Secrets, {})).get({ thing: provider, token }, ctx).then(
				() => true,
				() => false,
			),
		context,
	);
}
