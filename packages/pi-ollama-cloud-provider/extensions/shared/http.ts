/**
 * Requests to Ollama Cloud's own API (the model list, usage), for both apps. Chat requests go through Pi.
 *
 * What a server answers may quote the key it was asked with, so an error says only the status, never the answer.
 */

/** The one place requests go, and the API key with them. */
export const OLLAMA_CLOUD_HOST = "https://ollama.com";

/** A refused request: its status, and how long Ollama asks to wait (seconds, from `Retry-After`). */
export class OllamaCloudHttpError extends Error {
	readonly status: number;
	readonly retryAfter: number | undefined;

	constructor(path: string, status: number, retryAfter?: number) {
		super(`Ollama Cloud answered ${path} with HTTP status ${status}`);
		this.name = "OllamaCloudHttpError";
		this.status = status;
		this.retryAfter = retryAfter;
	}
}

export interface OllamaCloudRequest {
	readonly key?: string | undefined;
	/** Sent as JSON with POST; without it the request is a GET. */
	readonly body?: unknown;
	/** Ends the request, its answer's body included. */
	readonly signal: AbortSignal;
}

/** The JSON Ollama Cloud answers `path` with. Throws `OllamaCloudHttpError`, or a plain error without an answer. */
export async function requestOllamaCloud(path: string, request: OllamaCloudRequest): Promise<unknown> {
	return ask(path, "application/json", request, (response) => response.json());
}

/** The page of Ollama's website at `path`, of at most `longest` bytes. It gets no key. Throws as `requestOllamaCloud` does. */
export async function readOllamaPage(path: string, signal: AbortSignal, longest: number): Promise<string> {
	return ask(path, "text/html", { signal }, async ({ body }) => {
		const decoder = new TextDecoder();
		const reader = body?.getReader();
		let text = "";
		for (let size = 0; reader !== undefined; ) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > longest) {
				void reader.cancel().catch(() => undefined);
				throw new Error("too long");
			}
			text += decoder.decode(value, { stream: true });
		}
		return text + decoder.decode();
	});
}

async function ask<T>(
	path: string,
	accept: string,
	{ key, body, signal }: OllamaCloudRequest,
	read: (response: Response) => Promise<T>,
): Promise<T> {
	let response: Response;
	try {
		response = await fetch(`${OLLAMA_CLOUD_HOST}${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers: {
				Accept: accept,
				...(body === undefined ? {} : { "Content-Type": "application/json" }),
				...(key === undefined ? {} : { Authorization: `Bearer ${key}` }),
			},
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
			// Another address must never get the key.
			redirect: "error",
			signal,
		});
	} catch (error) {
		if (signal.aborted) throw error;
		throw new Error("Ollama Cloud couldn't be reached");
	}
	if (!response.ok) {
		// Not read, and not waited for.
		void response.body?.cancel().catch(() => undefined);
		throw new OllamaCloudHttpError(path.replace(/\?.*/, ""), response.status, retryAfterOf(response.headers));
	}
	try {
		return await read(response);
	} catch (error) {
		if (signal.aborted) throw error;
		throw new Error(`Ollama Cloud's answer to ${path.replace(/\?.*/, "")} couldn't be read`);
	}
}

/** The seconds `Retry-After` names, also where it is a date; `undefined` for none. */
function retryAfterOf(headers: Headers): number | undefined {
	const value = headers.get("retry-after");
	if (value === null || value.trim() === "") return undefined;
	const seconds = Number(value);
	const wait = Number.isFinite(seconds) ? seconds : (Date.parse(value) - Date.now()) / 1000;
	return Number.isFinite(wait) && wait > 0 ? Math.ceil(wait) : undefined;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
