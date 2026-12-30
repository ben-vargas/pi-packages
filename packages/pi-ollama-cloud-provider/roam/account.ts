// An Ollama Cloud login on the server (`OllamaCloudAccount`, one per thing, shared by everyone holding it): its key's token
// (`LoginValue`), its model list (`ListValue`), its fetching while it is held, and one request's auth.
//
// The key is in Secrets, gone with its thing; the login holds only the opaque token. The list is Ollama's public one, the
// same for every key, so a sign-in again keeps it; a login without a usable key shows none. The list this version ships
// stands in until the login's first. A list is a cache: one of another format (`LIST_FORMAT`) is fetched again, and
// nothing of it can cost the login.
//
// A sign-in again puts the new key in Secrets, selects it, then removes the one it replaced. One cut off between those
// steps leaves a key no login selects; opening the account removes it. Sign-ins again run one at a time and under the
// account's life, so neither a caller who leaves nor a second sign-in cuts one off.

import {
	type Admission,
	arr,
	bool,
	type Ctx,
	deny,
	EpochMs,
	epochNow,
	epochOf,
	type FacetHost,
	int,
	type JsonValue,
	method,
	NO_TIME,
	nul,
	obj,
	oneOf,
	PersonId,
	type PiRoamPrincipal,
	PluginError,
	type Schema,
	type Static,
	str,
	union,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { ModelId, ModelsRefreshedAt, RequestAuth } from "@earendil-works/pi-roam/v1/providers";
import { ModelRows, modelRows } from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets, valueUnavailable } from "@earendil-works/pi-roam/v1/server/secrets";
import { type LiveModel, savedModels } from "../extensions/shared/catalog.ts";
import { FACTS } from "../extensions/shared/facts.generated.ts";
import { admitWith } from "./admission.ts";
import { OllamaCloudProvider, OllamaCloudProviderId } from "./contract.ts";
import { messages } from "./messages.ts";
import { ModelDetails, OllamaCloudModels } from "./model-details.ts";
import { LIST_FORMAT, modelDetails, type OfferedModels, offeredModels } from "./models.ts";
import { ollamaCloudPlugin } from "./plugin.ts";
import { Refresher } from "./refresher.ts";
import { readKey, saveKey } from "./sign-in.ts";

/** A login as stored: its key's token in Secrets (`""`: none), and whether that key can't be read here (`lost`). */
export const LoginValue = ollamaCloudPlugin.thingValue(OllamaCloudProvider, "login", {
	version: 1,
	schema: obj({ token: str(), lost: bool() }),
	empty: { token: "", lost: false },
});

/** A login's model list as stored (see the file's head); its times are `NO_TIME` for none. */
const StoredList = obj({
	/** `LIST_FORMAT` as it was saved. */
	format: int(),
	/** `LiveModel`s: any JSON to the store, since a list of another format is dropped, never migrated. */
	models: arr(unknown()) as Schema<JsonValue[]>,
	checkedAt: EpochMs,
	/** When a failed fetch is tried again. */
	retryAt: EpochMs,
});
type StoredList = Static<typeof StoredList>;

const NO_LIST: StoredList = { format: LIST_FORMAT, models: [], checkedAt: NO_TIME, retryAt: NO_TIME };

/** Each login's model list. */
export const ListValue = ollamaCloudPlugin.thingValue(OllamaCloudProvider, "models", {
	version: 1,
	schema: StoredList,
	empty: NO_LIST,
});

/** One login (`provider`: its thing). Server code of this plugin only: it checks no caller. */
export const OllamaCloudAccount = ollamaCloudPlugin.local("account", {
	version: 1,
	params: { provider: OllamaCloudProviderId },
	members: {
		/** Its key's token (`""`: none): another one after a sign-in again. */
		keyToken: str(),
		status: oneOf("signedIn", "signInAgain"),
		/** Its models: its list, or this version's until it has one. */
		rows: ModelRows,
		refreshedAt: ModelsRefreshedAt,
		/** The models of its list for people to read about, also while it needs a sign-in: the list is public. */
		details: arr(ModelDetails),
		/** Model `model`'s definition (pi-ai's, plain JSON); `null`: not offered. */
		definition: method(obj({ model: ModelId }), union([unknown(), nul()])),
		authorize: method(obj({}), RequestAuth),
		/** The key at `token`, for one request; `null` once the login has another. */
		keyAt: method(obj({ token: str() }), union([str(), nul()])),
		/** Fetches its list now; refused, in a person's words, when that fails. */
		refresh: method(obj({})),
		/** Replaces its key by `person`'s finished sign-in `attempt`. */
		signIn: method(obj({ person: PersonId, attempt: AttemptId })),
	},
});

/** A login without a key offers nothing. */
const NO_MODELS: OfferedModels = { infos: [], definitions: new Map() };

/** Serves `OllamaCloudAccount` on `host`. */
export function serveOllamaCloudAccount(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(OllamaCloudAccount, ({ provider }, self) => {
		const login = LoginValue.at(self, provider);
		const list = ListValue.at(self, provider);
		const secrets = self.get(Secrets, {});
		/** The login's list now: none when it is of another format, or damaged. */
		const listNow = self.derive([list.value], ([stored]) => wholeOf(stored));
		// Made again only when the list is another, or the day is: a model's name says when it retires.
		let offered: { readonly of: StoredList; readonly day: string; readonly models: OfferedModels } | undefined;
		const offeredOf = ({ token, lost }: { token: string; lost: boolean }, now: StoredList): OfferedModels => {
			if (token === "" || lost) return NO_MODELS;
			const day = new Date().toDateString();
			if (offered?.of !== now || offered.day !== day) {
				offered = { of: now, day, models: offeredModels(liveOf(now)) };
			}
			return offered.models;
		};
		// The account's own context, once it is live: a fetch and a sign-in again run under it, not under their caller.
		const life = Promise.withResolvers<Ctx<PiRoamPrincipal>>();
		/**
		 * The key at `token`, for one request; or, when that isn't to be had, the token the login has now: another one
		 * after a sign-in again, the same one for a key that can't be read here (its vault's key missing after a restore,
		 * say). Such a login needs a sign-in again, until its key can be read once more; a vault failing now is its own
		 * error.
		 */
		const keyAt = async (
			token: string,
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<{ readonly key: string } | { readonly now: string }> => {
			/** Says whether the key is `lost`, while the login has it; the login's token now. */
			const mark = async (lost: boolean): Promise<string> => {
				let current = "";
				await login.update((now) => {
					current = now.token;
					if (current === token) now.lost = lost;
					return now;
				}, ctx);
				return current;
			};
			let key: string;
			try {
				key = await readKey(secrets, provider, token, ctx);
			} catch (error) {
				if (!valueUnavailable(error)) throw error;
				return { now: await mark(true) };
			}
			if (login.value.value.lost) await mark(false);
			// Replaced while it was read: a key taken back is never handed out.
			const { token: now } = login.value.value;
			return now === token ? { key } : { now };
		};
		const refresher = new Refresher({
			save: async (models) => {
				await list.update(
					// JSON: strings, numbers, booleans and records of them.
					() => ({ ...NO_LIST, models: models as unknown as JsonValue[], checkedAt: epochNow() }),
					await life.promise,
				);
			},
			failed: async (retryAt) => {
				await list.update((now) => ({ ...wholeOf(now), retryAt: epochOf(retryAt) }), await life.promise);
			},
		});
		const follow = () => {
			const { token, lost } = login.value.value;
			const { checkedAt, retryAt } = listNow.value;
			refresher.follow({ signedIn: token !== "" && !lost, models: liveOf(listNow.value), checkedAt, retryAt });
		};
		self.on(login.value, async () => follow());
		self.on(listNow, async () => follow());
		self.open(
			async (ctx) => {
				if (ctx.abortSignal !== undefined) refresher.endsWith(ctx.abortSignal);
				// What a sign-in again that was cut off left behind (see the file's head).
				const { token } = login.value.value;
				await secrets.keepOnly({ thing: provider, tokens: token === "" ? [] : [token] }, ctx);
				follow();
			},
			() => {},
		);
		self.onLive((ctx) => {
			life.resolve(ctx);
			return refresher.run(provider, ctx);
		});
		// Sign-ins again, one at a time (see the file's head).
		let signIns: Promise<unknown> = Promise.resolve();
		return {
			keyToken: self.derive([login.value], ([now]) => now.token),
			status: self.derive([login.value], ([now]) => (now.token === "" || now.lost ? "signInAgain" : "signedIn")),
			rows: modelRows(
				self,
				self.derive([login.value, listNow], ([signedIn, now]) => [...offeredOf(signedIn, now).infos]),
			),
			refreshedAt: self.derive([login.value, listNow], ([{ token, lost }, { checkedAt }]): ModelsRefreshedAt => {
				// Nothing to refresh without a usable key: Settings then shows no time and no Refresh.
				if (token === "" || lost) return { kind: "none" };
				return checkedAt === NO_TIME ? { kind: "never" } : { kind: "refreshed", at: checkedAt };
			}),
			details: self.derive([listNow], ([now]) => liveOf(now).map(modelDetails)),
			definition: async ({ model }) => offeredOf(login.value.value, listNow.value).definitions.get(model) ?? null,
			authorize: async (_args, ctx) => {
				// Once more when a sign-in again replaced the key as it was read: the request goes out with the new one.
				let { token } = login.value.value;
				for (let tries = 0; tries < 2 && token !== ""; tries++) {
					const read = await keyAt(token, ctx);
					if ("key" in read) return { auth: { apiKey: read.key } };
					if (read.now === token) break;
					token = read.now;
				}
				throw signInFirst(provider);
			},
			keyAt: async ({ token }, ctx) => {
				if (token === "") throw signInFirst(provider);
				const read = await keyAt(token, ctx);
				if ("key" in read) return read.key;
				if (read.now === token) throw signInFirst(provider);
				return null;
			},
			refresh: async () => {
				const usable = () => login.value.value.token !== "" && !login.value.value.lost;
				if (!usable()) throw signInFirst(provider);
				// Runs to its end whether or not its caller still waits; only the account's end stops it.
				const outcome = await refresher.refresh();
				if (outcome.kind === "saved") return null;
				throw refreshFailed(provider, outcome.kind === "failed" ? outcome.reason : "the login ended meanwhile");
			},
			signIn: async ({ person, attempt }) => {
				const run = signIns.then(async () => {
					const ctx = await life.promise;
					const token = await saveKey({ person, attempt, provider }, ctx);
					let replaced = "";
					await login.update((now) => {
						replaced = now.token;
						return { token, lost: false };
					}, ctx);
					// One it can't remove now goes as the account opens next.
					if (replaced !== "") {
						await secrets.remove({ thing: provider, token: replaced }, ctx).catch(() => undefined);
					}
				});
				signIns = run.catch(() => undefined);
				await run;
				return null;
			},
		};
	});
}

/** One value, so an unchanged admission re-admits nobody. */
const READERS_ONLY: Admission<never> = deny(
	"ollama-cloud: a login's models are for people who may read it",
	messages.message("modelsReadersOnly"),
);

/** Serves `OllamaCloudModels` on `host`. */
export function serveOllamaCloudModels(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		OllamaCloudModels,
		({ provider }, _principal, _admitted, self) => ({ models: self.get(OllamaCloudAccount, { provider }).details }),
		{ admit: admitWith("read", READERS_ONLY) },
	);
}

/** `stored` with its models checked; no list where it is of another format, or any of them is damaged. */
function wholeOf(stored: StoredList): StoredList {
	if (stored.format !== LIST_FORMAT) return NO_LIST;
	if (stored.checkedAt === NO_TIME) return { ...stored, models: [] };
	const models = savedModels(stored.models);
	return models === undefined ? NO_LIST : { ...stored, models: models as unknown as JsonValue[] };
}

/** The models of the login's list; this version's until it has one. */
function liveOf({ models, checkedAt }: StoredList): readonly LiveModel[] {
	return checkedAt === NO_TIME ? FACTS.models : (models as unknown as readonly LiveModel[]);
}

/** The refusal of a login without a usable key. */
function signInFirst(provider: OllamaCloudProviderId): PluginError {
	return new PluginError(ollamaCloudPlugin.id("sign-in-again"), `ollama-cloud: ${provider} needs a sign-in again`, {
		message: messages.message("signInFirst"),
	});
}

/** A failed Refresh: `reason` for the log and agents, the plugin's words for the person. */
function refreshFailed(provider: OllamaCloudProviderId, reason: string): PluginError {
	return new PluginError(ollamaCloudPlugin.id("refresh-failed"), `ollama-cloud: ${provider}'s models: ${reason}`, {
		message: messages.message("refreshFailed"),
	});
}
