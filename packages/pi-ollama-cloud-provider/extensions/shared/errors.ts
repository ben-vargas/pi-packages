/**
 * What went wrong with a chat request, in words that say what to do about it, for both apps.
 *
 * Pi decides by an error's text whether to send the request again and whether to shorten the conversation. Ollama's own
 * text of a refused key reads to Pi like a passing fault (`"type":"api_error"`), and that of a used-up plan like too many
 * requests, so both would be sent again for nothing. What Pi should act on by itself keeps Ollama's text: too many
 * requests at once, a fault on Ollama's side, a conversation too long for the model.
 */

/** How to sign in again, which differs between the apps. */
export interface ErrorHints {
	readonly signIn: string;
}

/** Where 402 and 403 are mended. Pi never sends a request again whose error names billing, whatever else Ollama says. */
const ACCOUNT = "Check your account and billing at https://ollama.com/settings";

/** `text` (Pi's error text of a chat request with `key`), explained where people can do something, without the key. */
export function explainChatError(text: string, key: string, { signIn }: ErrorHints): string {
	const clean = withoutKey(text, key);
	// An error in the middle of an answer comes without a status.
	const status = Number(/^\W*(\d{3})\b/.exec(clean)?.[1] ?? Number.NaN);
	const said = saidOf(clean);
	// Pi doesn't try again where a quota is exceeded. Its own words around Ollama's ("Server requested 1200s retry
	// delay") would have it try.
	if (/usage limit/i.test(clean) && (Number.isNaN(status) || status === 429)) {
		return `Ollama Cloud quota exceeded: ${said ?? "your plan's usage limit is reached"}`;
	}
	if (Number.isNaN(status)) {
		// Pi tries again later, as it does with a status.
		return /concurrent requests/i.test(clean) ? `Too many requests at once: ${said ?? clean}` : clean;
	}
	switch (status) {
		case 401:
			return `Ollama Cloud didn't accept your API key. ${signIn}`;
		case 402:
			return `Ollama Cloud needs payment for this: ${said ?? "your credits are used up, or your plan doesn't include this model"}. ${ACCOUNT}`;
		case 403:
			return `Ollama Cloud refused this request: ${said ?? "your account or plan doesn't allow it"}. ${ACCOUNT}`;
		case 404:
		case 410:
			return `Ollama Cloud doesn't have this model any more: ${said ?? "it may have been retired"}. Choose another model.`;
	}
	// Any other request Ollama refuses for what is in it fails the same way again: without the `api_error` beside its
	// words, Pi doesn't send it again, and still knows a conversation too long by them.
	const refused = status >= 400 && status < 500 && ![408, 409, 425, 429].includes(status);
	return refused && said !== undefined ? `${status}: ${said}` : clean;
}

/**
 * Ollama's own sentence in an error's text: its `message` or `error`, or the one quoted after the status, which is what
 * is left of a plain `{"error":"…"}`. Without the reference it adds.
 */
function saidOf(text: string): string | undefined {
	const quoted =
		/"(?:message|error)"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(text)?.[1] ??
		/^\d{3}:?\s+("(?:[^"\\]|\\.)*")\s*$/.exec(text)?.[1];
	if (quoted === undefined) return undefined;
	try {
		const said = String(JSON.parse(quoted))
			.replace(/\s*\(ref: [\w-]+\)/, "")
			.replace(/[.\s]+$/, "");
		return said === "" ? undefined : said;
	} catch {
		return undefined;
	}
}

/** How much of a key's start tells it: a text cut short may end inside one. */
const KEY_START = 12;

/** `text` with `key`, also its cut-off start, and any bearer token taken out. */
export function withoutKey(text: string, key: string): string {
	const start = key.slice(0, KEY_START).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const clean =
		key.length < 8
			? text
			: text.replaceAll(key, "[API key]").replace(new RegExp(`${start}[\\w.~+/=-]*`, "g"), "[API key]");
	return clean.replace(/\bBearer\s+(?!\[API key\])[^\s"',}]+/gi, "Bearer [API key]");
}
