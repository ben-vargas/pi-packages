/**
 * Ollama Cloud as a Pi provider: its key, its models and its requests.
 *
 * Models come from Pi's saved list, or the one shipped with this package until there is one, so nothing waits for the
 * network when Pi starts. Pi asks for a new list later, and only once a key is set. What the saved list holds is what
 * Ollama said of its models. Output limits, prices and compatibility flags are always this version's own
 * (`shared/catalog.ts`), so an update of the package counts at once.
 */

import {
	type Api,
	type ApiKeyAuth,
	type AssistantMessage,
	type AssistantMessageEvent,
	type AssistantMessageEventStream,
	lazyStream,
	type Model,
	type Provider,
	type RefreshModelsContext,
	type StreamOptions,
} from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/compat";
import {
	fetchLiveModels,
	isDate,
	isModelId,
	type LiveModel,
	modelOf,
	OLLAMA_CLOUD_BASE_URL,
	retirementNotice,
} from "./shared/catalog.ts";
import { explainChatError, withoutKey } from "./shared/errors.ts";
import { FACTS } from "./shared/facts.generated.ts";
import { isRecord, OLLAMA_CLOUD_HOST, OllamaCloudHttpError } from "./shared/http.ts";
import { fetchBalance } from "./shared/usage.ts";

export const PROVIDER = "ollama-cloud";
export const API_KEY_VARIABLE = "OLLAMA_API_KEY";
const API = "openai-completions";

/** How long a list is used before Pi's next refresh reads it again. */
const FRESH_MS = 4 * 60 * 60 * 1000;

/** How long a whole refresh may take: Pi's model picker gives up after 15 seconds. */
const REFRESH_MS = 12_000;

/** What the saved list's models hold (`savedLive`): raise it when that changes. A list of another format is ignored. */
const LIST_FORMAT = "ollama-cloud/1";

const HINTS = {
	signIn: `Run /login ${PROVIDER} to enter a new one, or correct ${API_KEY_VARIABLE}.`,
};

type ChatModel = Model<typeof API>;
/** A model in Pi's saved list, with what Ollama said of it beside the fields Pi reads. */
type SavedModel = ChatModel & { ollama: LiveModel };

export interface OllamaCloudProvider extends Provider<typeof API> {
	/** The models as Ollama described them last. */
	live(): readonly LiveModel[];
}

export function ollamaCloudProvider(): OllamaCloudProvider {
	let live: readonly LiveModel[] = FACTS.models;
	let models: readonly ChatModel[] = live.map(chatModel);
	/** When the list in use was read from Ollama; 0 for the shipped one. */
	let checkedAt = 0;
	const use = (next: readonly LiveModel[], at: number) => {
		models = next.map(chatModel);
		live = next;
		checkedAt = at;
	};
	const api = openAICompletionsApi();
	return {
		id: PROVIDER,
		name: "Ollama Cloud",
		baseUrl: OLLAMA_CLOUD_BASE_URL,
		auth: { apiKey: apiKeyAuth() },
		live: () => live,
		getModels: () => models,
		// The model list is public: a refresh needs a configured login, and never its key.
		refreshModelsAuth: "configured",
		refreshModels: async (context) => {
			const saved = savedLive(context.stored);
			// Pi also reads its saved list again later: an older one never replaces what was read since.
			if (saved !== undefined && saved.checkedAt > checkedAt) {
				await context.publish({ update: () => use(saved.live, saved.checkedAt) });
			}
			if (!context.allowNetwork || context.signal.aborted) return;
			const age = Date.now() - checkedAt;
			if (!context.force && age >= 0 && age < FRESH_MS) return;
			const read = await readLive(context.signal, live);
			if (read === undefined) return;
			const at = Date.now();
			const persist = {
				models: read.map((one): SavedModel => ({ ...chatModel(one), ollama: one })),
				checkedAt: at,
				source: LIST_FORMAT,
			};
			try {
				await context.publish({ persist, update: () => use(read, at) });
			} catch (error) {
				if (context.signal.aborted) return;
				// A list that can't be saved is still used until Pi ends.
				await context.publish({ update: () => use(read, at) });
				throw error;
			}
		},
		stream: (model, context, options) =>
			guarded(model, options, (own) => api.stream(model, context, { ...options, ...own })),
		streamSimple: (model, context, options) =>
			guarded(model, options, (own) => api.streamSimple(model, context, { ...options, ...own })),
	};
}

/** `live` in Pi's own shape. A retiring model says when, and gives way to others in a search. */
function chatModel(live: LiveModel): ChatModel {
	const notice = retirementNotice(live.retiresOn);
	return {
		...modelOf(live),
		provider: PROVIDER,
		api: API,
		baseUrl: OLLAMA_CLOUD_BASE_URL,
		...(notice === undefined ? {} : { label: notice, rank: 1 }),
	};
}

/** The list from Ollama; `undefined` once `signal` ended it. */
async function readLive(signal: AbortSignal, previous: readonly LiveModel[]): Promise<LiveModel[] | undefined> {
	const deadline = AbortSignal.timeout(REFRESH_MS);
	try {
		return await fetchLiveModels(AbortSignal.any([signal, deadline]), previous);
	} catch (error) {
		if (signal.aborted) return undefined;
		if (deadline.aborted) throw new Error(`Ollama Cloud didn't answer within ${REFRESH_MS / 1000} seconds`);
		throw error;
	}
}

/** The models Pi saved, as Ollama described them, each checked; `undefined` for no list, or one of another format. */
function savedLive(
	stored: RefreshModelsContext["stored"],
): { readonly live: LiveModel[]; readonly checkedAt: number } | undefined {
	if (stored?.source !== LIST_FORMAT || !Array.isArray(stored.models as unknown)) return undefined;
	const { checkedAt } = stored;
	if (typeof checkedAt !== "number" || !Number.isFinite(checkedAt) || checkedAt > Date.now()) return undefined;
	const live: LiveModel[] = [];
	for (const row of stored.models as readonly unknown[]) {
		const one = isRecord(row) ? row.ollama : undefined;
		if (!isRecord(one) || !isModelId(one.id) || typeof one.contextWindow !== "number") return undefined;
		if (!Number.isSafeInteger(one.contextWindow) || one.contextWindow <= 0) return undefined;
		if (typeof one.images !== "boolean" || typeof one.reasons !== "boolean") return undefined;
		if (live.some(({ id }) => id === one.id)) return undefined;
		const thinking = Array.isArray(one.thinking)
			? one.thinking.filter((value) => typeof value === "string" || typeof value === "boolean")
			: undefined;
		live.push({
			id: one.id,
			contextWindow: one.contextWindow,
			images: one.images,
			reasons: one.reasons,
			...(thinking === undefined || thinking.length === 0 ? {} : { thinking }),
			...(isDate(one.retiresOn) ? { retiresOn: one.retiresOn } : {}),
		});
	}
	return live.length === 0 ? undefined : { live, checkedAt };
}

/** A key saved by `/login`, else the environment's. A typed one is tried once, as it is entered. */
function apiKeyAuth(): ApiKeyAuth {
	return {
		name: "Ollama Cloud API key",
		login: async (interaction) => {
			interaction.notify({
				type: "info",
				message: "Ollama Cloud needs an API key. No local Ollama is needed.",
				links: [{ url: `${OLLAMA_CLOUD_HOST}/settings/keys`, label: "Create a key" }],
			});
			const key = (await interaction.prompt({ type: "secret", message: "Enter Ollama Cloud API key" })).trim();
			interaction.signal.throwIfAborted();
			if (!/^[\x21-\x7e]+$/.test(key)) throw new Error("Enter the API key, without spaces or line breaks.");
			interaction.notify({ type: "progress", message: "Checking the key…" });
			if (!(await keyWorks(key, interaction.signal))) {
				const answer = await interaction.prompt({
					type: "select",
					message: "Ollama Cloud can't check this key right now. Save it anyway?",
					options: [
						{ id: "save", label: "Save it" },
						{ id: "cancel", label: "Cancel" },
					],
				});
				if (answer !== "save") throw new Error("The key wasn't saved.");
			}
			return { type: "api_key", key };
		},
		resolve: async ({ ctx, credential, signal }) => {
			signal.throwIfAborted();
			const saved = credential?.key?.trim();
			if (saved) return { auth: { apiKey: saved }, source: "stored credential" };
			const key = (await ctx.env(API_KEY_VARIABLE))?.trim();
			return key ? { auth: { apiKey: key }, source: API_KEY_VARIABLE } : undefined;
		},
	};
}

/**
 * Refuses a key Ollama doesn't take: the model list is public, so nothing else would show it before the first message.
 * False where Ollama can't say now.
 */
async function keyWorks(key: string, signal: AbortSignal): Promise<boolean> {
	try {
		await fetchBalance(key, signal);
		return true;
	} catch (error) {
		signal.throwIfAborted();
		const status = error instanceof OllamaCloudHttpError ? error.status : undefined;
		if (status === 401) throw new Error("Ollama Cloud didn't accept this API key. Check it and try again.");
		if (status === 403) throw new Error("Ollama Cloud refused this account. See https://ollama.com/settings");
		return false;
	}
}

/** What this provider reads of a request's options. */
type Options = Pick<StreamOptions, "apiKey" | "fetch" | "signal">;

/**
 * The events of the request `send` makes, its errors explained and the key taken out of them. A request that would go
 * anywhere but Ollama Cloud isn't sent: `models.json` can give this provider another address, and the key would go there.
 */
function guarded(
	model: Model<Api>,
	options: Options | undefined,
	send: (own: Options) => AsyncIterable<AssistantMessageEvent>,
): AssistantMessageEventStream {
	return lazyStream(
		model,
		async () => {
			if (model.baseUrl !== OLLAMA_CLOUD_BASE_URL) {
				throw new Error(
					`Your models.json gives ${PROVIDER} another address. Remove its "baseUrl" there, or give that provider another name.`,
				);
			}
			// The key as it is sent: `models.json` can set the header itself.
			const keys = new Set(options?.apiKey ? [options.apiKey] : []);
			return explained(() => send({ fetch: guardedFetch(options?.fetch, keys) }), keys);
		},
		undefined,
		options?.signal,
	);
}

/**
 * The network as a chat request gets it: Ollama Cloud only, never on to another address, and an error's text without the
 * key before anything reads it (Pi's log, its messages). Adds the key it saw sent to `keys`.
 */
function guardedFetch(fetchWith: Options["fetch"], keys: Set<string>): NonNullable<Options["fetch"]> {
	return async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : input);
		if (url.origin !== OLLAMA_CLOUD_HOST) throw new Error("This request isn't for Ollama Cloud");
		const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
		const sent = /^Bearer\s+(\S+)$/i.exec(headers.get("authorization") ?? "")?.[1];
		if (sent !== undefined) keys.add(sent);
		const response = await (fetchWith ?? globalThis.fetch)(input, { ...init, redirect: "error" });
		if (response.ok) return response;
		const { status, statusText } = response;
		const kept = new Headers(response.headers);
		// The text's own size and packing are gone with it.
		for (const name of ["content-length", "content-encoding", "transfer-encoding"]) kept.delete(name);
		// A text that can't be read still leaves the status, which says most.
		const text = await response.text().catch((error: unknown) => {
			if (init?.signal?.aborted) throw error;
			return "";
		});
		return new Response(withoutKeys(text, keys), { status, statusText, headers: kept });
	};
}

async function* explained(
	send: () => AsyncIterable<AssistantMessageEvent>,
	keys: ReadonlySet<string>,
): AsyncGenerator<AssistantMessageEvent> {
	const explain = (text: string) => explainChatError(withoutKeys(text, keys), "", HINTS);
	// Each event gets a message of its own: Pi's all share one, which may get its error while an earlier event is still
	// waiting to be read.
	const clean = (message: AssistantMessage): AssistantMessage => {
		const { errorMessage, rawStopReason, diagnostics } = message;
		return {
			...message,
			...(errorMessage === undefined
				? {}
				: {
						errorMessage: message.stopReason === "aborted" ? withoutKeys(errorMessage, keys) : explain(errorMessage),
					}),
			...(rawStopReason === undefined ? {} : { rawStopReason: withoutKeys(rawStopReason, keys) }),
			...(diagnostics === undefined ? {} : { diagnostics: JSON.parse(withoutKeys(JSON.stringify(diagnostics), keys)) }),
		};
	};
	try {
		for await (const event of send()) {
			if (event.type === "error") yield { ...event, error: clean(event.error) };
			else if (event.type === "done") yield { ...event, message: clean(event.message) };
			else yield { ...event, partial: clean(event.partial) };
		}
	} catch (error) {
		throw new Error(explain(error instanceof Error ? error.message : String(error)));
	}
}

function withoutKeys(text: string, keys: ReadonlySet<string>): string {
	return [...keys].reduce(withoutKey, withoutKey(text, ""));
}
