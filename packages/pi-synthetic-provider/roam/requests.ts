// Synthetic's request code on a session's worker: pi-ai's OpenAI-compatible chat API, made at its first request. It lists
// no models and resolves no auth: the held model provider gives both (`authorize`), so a key is never kept here.
//
// A request's error is kept in the conversation, where people and the model read it, and its text is what a server or
// the transport said, which may quote the key: it is taken out here (`withoutKey`), before anything else sees the event.
// The rest of the text stays: pi tells a full context and a rate limit by it.

import type { Api, Model, Provider } from "@earendil-works/pi-roam/v1";
import {
	type AssistantMessage,
	type AssistantMessageEvent,
	lazyStream,
	openAICompletionsApi,
	type StreamOptions,
} from "@earendil-works/pi-roam/v1/worker";
import { SYNTHETIC_NAME, SYNTHETIC_TYPE } from "./contract.ts";

/** Synthetic as pi-ai's provider shape. */
export function syntheticRequests(): Provider {
	const { stream, streamSimple } = openAICompletionsApi();
	const cleaned = (
		model: Model<Api>,
		options: StreamOptions | undefined,
		send: () => AsyncIterable<AssistantMessageEvent>,
	) => lazyStream(model, async () => withoutKey(send, options?.apiKey ?? ""), undefined, options?.signal);
	return {
		id: SYNTHETIC_TYPE,
		name: SYNTHETIC_NAME,
		auth: { apiKey: { name: "API key", resolve: async () => undefined } },
		getModels: () => [],
		stream: (model, context, options) => cleaned(model, options, () => stream(model, context, options)),
		streamSimple: (model, context, options) => cleaned(model, options, () => streamSimple(model, context, options)),
	};
}

/** The events of the request `send` makes, `key` taken out of what an error says, thrown or told. */
async function* withoutKey(
	send: () => AsyncIterable<AssistantMessageEvent>,
	key: string,
): AsyncGenerator<AssistantMessageEvent> {
	try {
		for await (const event of send()) {
			// Each event with a message of its own: pi-ai's go on sharing one, which may say its error before the last event
			// and while an earlier one is still being read.
			if (event.type === "error") yield { ...event, error: messageWithout(event.error, key) };
			else if (event.type === "done") yield { ...event, message: messageWithout(event.message, key) };
			else yield { ...event, partial: messageWithout(event.partial, key) };
		}
	} catch (error) {
		throw new Error(cleanedOf(error instanceof Error ? error.message : String(error), key));
	}
}

/**
 * `message` as it is now, `key` taken out of all a server's answer may fill: its error, its raw stop reason, its
 * diagnostics, its ids. The fields pi-ai sets itself stay as they are, and the model's own content does.
 */
function messageWithout(message: AssistantMessage, key: string): AssistantMessage {
	const { role, api, provider, model, content, usage, stopReason, timestamp, ...said } = message;
	return { ...cleanedOf(said, key), role, api, provider, model, content, usage, stopReason, timestamp };
}

/** How much of a key's start tells it: a text cut short may end inside one. */
const KEY_START = 8;

/** `value` (a text, or JSON data holding some) with `key`, also its cut-off start, taken out of every text. */
function cleanedOf<T>(value: T, key: string): T {
	if (typeof value === "string") {
		// A key is of characters no JSON or shell escapes (`isKey`), so a text quotes it as it is.
		const start = key.slice(0, KEY_START).replace(/[.+]/g, "\\$&");
		const text = key === "" ? value : value.replace(new RegExp(`${start}[\\w.~+/=-]*`, "g"), "[redacted]");
		return text.replace(/\bBearer\s+[^\s"',}]+/gi, "Bearer [redacted]") as T;
	}
	if (Array.isArray(value)) return value.map((each) => cleanedOf(each, key)) as T;
	if (value === null || typeof value !== "object") return value;
	return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, cleanedOf(each, key)])) as T;
}
