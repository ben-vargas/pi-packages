/**
 * What both apps put around Pi's own OpenAI-compatible request code for a chat with Ollama Cloud: a network that goes
 * nowhere else and shows the key to nobody, and errors that say what to do.
 */

import { type ErrorHints, explainChatError, withoutKey } from "./errors.ts";
import { OLLAMA_CLOUD_HOST } from "./http.ts";

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** The parts of Pi's assistant message an error or a server's answer may fill. */
interface Message {
	readonly stopReason: string;
	readonly errorMessage?: string | undefined;
	readonly rawStopReason?: string | undefined;
	readonly diagnostics?: unknown;
}

/** Pi's event of an answer under way: its message under a name that depends on its type. */
type Event<M> =
	| { readonly type: "error"; readonly error: M }
	| { readonly type: "done"; readonly message: M }
	| { readonly type: string; readonly partial: M };

/**
 * The events of the request `send` makes with the network it is given, errors explained and the key taken out.
 * `apiKey` is the login's key; one the request's headers carry instead is found as it is sent.
 */
export async function* guardedEvents<E extends { readonly type: string }>(
	send: (fetch: Fetch) => AsyncIterable<E>,
	{
		apiKey,
		fetch,
		hints,
	}: { readonly apiKey?: string | undefined; readonly fetch?: Fetch | undefined; readonly hints: ErrorHints },
): AsyncGenerator<E> {
	const keys = new Set(apiKey ? [apiKey] : []);
	const explain = (text: string) => explainChatError(withoutKeys(text, keys), "", hints);
	// Each event gets a message of its own: Pi's all share one, which may get its error while an earlier event is still
	// waiting to be read.
	const clean = <M extends Message>(message: M): M => {
		const { errorMessage, rawStopReason, diagnostics, stopReason } = message;
		return {
			...message,
			...(errorMessage === undefined
				? {}
				: { errorMessage: stopReason === "aborted" ? withoutKeys(errorMessage, keys) : explain(errorMessage) }),
			...(rawStopReason === undefined ? {} : { rawStopReason: withoutKeys(rawStopReason, keys) }),
			...(diagnostics === undefined ? {} : { diagnostics: JSON.parse(withoutKeys(JSON.stringify(diagnostics), keys)) }),
		};
	};
	try {
		for await (const event of send(guardedFetch(fetch, keys))) {
			// Pi's events, told apart by the member that holds the message.
			const each = event as unknown as Event<Message>;
			if ("error" in each) yield { ...event, error: clean(each.error) };
			else if ("message" in each) yield { ...event, message: clean(each.message) };
			else yield { ...event, partial: clean(each.partial) };
		}
	} catch (error) {
		throw new Error(explain(error instanceof Error ? error.message : String(error)));
	}
}

/**
 * The network as a chat request gets it: Ollama Cloud only, never on to another address, and an error's text without the
 * key before anything reads it (Pi's log, its messages). Adds the key it saw sent to `keys`.
 */
function guardedFetch(fetchWith: Fetch | undefined, keys: Set<string>): Fetch {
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

function withoutKeys(text: string, keys: ReadonlySet<string>): string {
	return [...keys].reduce(withoutKey, withoutKey(text, ""));
}
