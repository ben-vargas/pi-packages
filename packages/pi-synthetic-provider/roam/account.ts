// A Synthetic login on the server (`SyntheticAccount`, one per thing, shared by everyone holding it): its key's token
// (`LoginValue`), its model list (`ListValue`), its fetching while it is held, and one request's auth.
//
// The key is in Secrets, gone with its thing; the login holds only the opaque token. The list is kept apart from it, with
// the token it was fetched with, and counts only while the login has that token: a key never shows another key's list,
// and the built-in aliases stand in until its own is there. A list is a cache: one made by another version of the mapping
// (`LIST_FORMAT`) is fetched again, and nothing of it can cost the login.
//
// A sign-in again puts the new key in Secrets, selects it, then removes the one it replaced. One cut off between those
// steps leaves a key no login selects; opening the account removes it. Sign-ins again run one at a time and under the
// account's life, so neither a caller who leaves nor a second sign-in cuts one off.

import {
	arr,
	bool,
	type Ctx,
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
import { getFallbackModels } from "../extensions/shared/catalog.ts";
import { SyntheticProvider, SyntheticProviderId } from "./contract.ts";
import { messages } from "./messages.ts";
import { configOf, LIST_FORMAT, type OfferedModels, offeredModels, type SavedModel, savedModel } from "./models.ts";
import { syntheticPlugin } from "./plugin.ts";
import { Refresher } from "./refresher.ts";
import { readKey, saveKey } from "./sign-in.ts";

/** A login as stored: its key's token in Secrets (`""`: none), and whether that key can't be read here (`lost`). */
export const LoginValue = syntheticPlugin.thingValue(SyntheticProvider, "login", {
	version: 1,
	schema: obj({ token: str(), lost: bool() }),
	empty: { token: "", lost: false },
});

/** A login's model list as stored (see the file's head); its times are `NO_TIME` for none. */
const StoredList = obj({
	/** `LIST_FORMAT` as it was saved. */
	format: int(),
	/** The key's token it was fetched with. */
	token: str(),
	/** `SavedModel`s: any JSON to the store, since a list of another format is dropped, never migrated. */
	models: arr(unknown()) as Schema<JsonValue[]>,
	checkedAt: EpochMs,
	/** When a failed fetch is tried again. */
	retryAt: EpochMs,
});
type StoredList = Static<typeof StoredList>;

const NO_LIST: StoredList = { format: LIST_FORMAT, token: "", models: [], checkedAt: NO_TIME, retryAt: NO_TIME };

/** Each login's model list. */
export const ListValue = syntheticPlugin.thingValue(SyntheticProvider, "models", {
	version: 1,
	schema: StoredList,
	empty: NO_LIST,
});

/** `list` as the login with the key at `token` has it: none when it is another key's, or another format's. */
function listOf(list: StoredList, token: string): StoredList {
	return list.token === token && list.format === LIST_FORMAT ? list : { ...NO_LIST, token };
}

/** One login (`provider`: its thing). Server code of this plugin only: it checks no caller. */
export const SyntheticAccount = syntheticPlugin.local("account", {
	version: 2,
	params: { provider: SyntheticProviderId },
	members: {
		/** Its key's token (`""`: none): another one after a sign-in again. */
		keyToken: str(),
		status: oneOf("signedIn", "signInAgain"),
		/** Its models: its list, or the built-in aliases until it has one. */
		rows: ModelRows,
		refreshedAt: ModelsRefreshedAt,
		/** Model `model`'s definition (pi-ai's, plain JSON); `null`: not offered. */
		definition: method(obj({ model: ModelId }), union([unknown(), nul()])),
		authorize: method(obj({}), RequestAuth),
		/** Fetches its list now; refused, in a person's words, when that fails. */
		refresh: method(obj({})),
		/** Replaces its key by `person`'s finished sign-in `attempt`. */
		signIn: method(obj({ person: PersonId, attempt: AttemptId })),
	},
});

/** The built-in aliases, for a key without a list yet. */
const ALIASES = getFallbackModels().map(savedModel);

/** A login without a key offers nothing. */
const NO_MODELS: OfferedModels = { infos: [], definitions: new Map() };

/** Serves `SyntheticAccount` on `host`. */
export function serveSyntheticAccount(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(SyntheticAccount, ({ provider }, self) => {
		const login = LoginValue.at(self, provider);
		const list = ListValue.at(self, provider);
		const secrets = self.get(Secrets, {});
		/** The login's list now; the same object while neither the login's key nor the list changed. */
		const listNow = self.derive([login.value, list.value], ([{ token }, stored]) => listOf(stored, token));
		// Made again only when the list is another.
		let offered: { readonly of: StoredList; readonly models: OfferedModels } | undefined;
		const offeredOf = (now: StoredList): OfferedModels => {
			if (offered?.of !== now) offered = { of: now, models: modelsOf(now) };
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
		/** Changes the list of the key at `token` by `change`, while the login has that key; whether it did. */
		const changeList = async (token: string, change: (now: StoredList) => StoredList): Promise<boolean> => {
			let changed = false;
			const ctx = await life.promise;
			await list.update((now) => {
				changed = login.value.value.token === token;
				return changed ? change(now) : now;
			}, ctx);
			return changed;
		};
		const refresher = new Refresher({
			key: async (token) => {
				const read = await keyAt(token, await life.promise);
				return "key" in read ? read.key : undefined;
			},
			save: (token, models) =>
				changeList(token, () => ({
					format: LIST_FORMAT,
					token,
					// JSON: strings, numbers, booleans and records of them.
					models: models.map(savedModel) as unknown as JsonValue[],
					checkedAt: epochNow(),
					retryAt: NO_TIME,
				})),
			failed: async (token, retryAt) => {
				await changeList(token, (now) => {
					if (listOf(now, token) !== now) return { ...NO_LIST, token, retryAt: epochOf(retryAt) };
					now.retryAt = epochOf(retryAt);
					return now;
				});
			},
		});
		const follow = () => {
			const { token, lost } = login.value.value;
			const { models, checkedAt, retryAt } = listNow.value;
			refresher.follow({ token: lost ? "" : token, models: savedOf(models).map(configOf), checkedAt, retryAt });
		};
		self.on(login.value, async () => follow());
		self.on(listNow, async () => follow());
		self.open(
			async (ctx) => {
				if (ctx.abortSignal !== undefined) refresher.endsWith(ctx.abortSignal);
				// What a sign-in again that was cut off left behind (see the file's head).
				const { token } = login.value.value;
				if (token !== "") await secrets.keepOnly({ thing: provider, tokens: [token] }, ctx);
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
				self.derive([listNow], ([now]) => [...offeredOf(now).infos]),
			),
			refreshedAt: self.derive([login.value, listNow], ([{ token, lost }, { checkedAt }]): ModelsRefreshedAt => {
				// Nothing to refresh without a usable key: Settings then shows no time and no Refresh.
				if (token === "" || lost) return { kind: "none" };
				return checkedAt === NO_TIME ? { kind: "never" } : { kind: "refreshed", at: checkedAt };
			}),
			definition: async ({ model }) => offeredOf(listNow.value).definitions.get(model) ?? null,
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
			refresh: async () => {
				const usable = () => login.value.value.token !== "" && !login.value.value.lost;
				if (!usable()) throw signInFirst(provider);
				// Runs to its end whether or not its caller still waits; a sign-in again or the account's end stops it.
				const outcome = await refresher.refresh();
				if (outcome.kind === "saved") return null;
				// It found the key can't be read here.
				if (!usable()) throw signInFirst(provider);
				throw refreshFailed(provider, outcome.kind === "failed" ? outcome.reason : "its key changed meanwhile");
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

/** The models of a list (`models`) of this format: what `save` wrote. */
function savedOf(models: readonly JsonValue[]): readonly SavedModel[] {
	return models as unknown as readonly SavedModel[];
}

/** What a login with `list` offers: nothing without a key, the built-in aliases until its list is there. */
function modelsOf({ token, checkedAt, models }: StoredList): OfferedModels {
	if (token === "") return NO_MODELS;
	return offeredModels(checkedAt === NO_TIME ? ALIASES : savedOf(models));
}

/** The refusal of a login without a usable key. */
function signInFirst(provider: SyntheticProviderId): PluginError {
	return new PluginError(syntheticPlugin.id("sign-in-again"), `synthetic: ${provider} needs a sign-in again`, {
		message: messages.message("signInFirst"),
	});
}

/** A failed Refresh: `reason` for the log and agents, the plugin's words for the person. */
function refreshFailed(provider: SyntheticProviderId, reason: string): PluginError {
	return new PluginError(syntheticPlugin.id("refresh-failed"), `synthetic: ${provider}'s models: ${reason}`, {
		message: messages.message("refreshFailed"),
	});
}
