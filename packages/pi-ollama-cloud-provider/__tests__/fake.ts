/** Ollama Cloud's own API in place of the network, for one test. */

import { vi } from "vitest";

export type Answer = unknown | Response | (() => unknown | Promise<unknown>);

export interface Asked {
	readonly path: string;
	readonly key: string | undefined;
	readonly body: unknown;
	readonly redirect: string | undefined;
}

/** A model's `/api/show` answer: one that chats and uses tools unless told otherwise. */
export function details(fields: Record<string, unknown> = {}, context = 262_144): Record<string, unknown> {
	return {
		capabilities: ["completion", "tools"],
		model_info: { "general.architecture": "", ".context_length": context },
		...fields,
	};
}

/** Answers `/api/tags` and `/api/show` with `models`, and other paths with `others`; what was asked is in the result. */
export function fakeOllama(models: Record<string, Answer>, others: Record<string, Answer> = {}): Asked[] {
	const asked: Asked[] = [];
	vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
		init.signal?.throwIfAborted();
		const url = new URL(input);
		if (url.origin !== "https://ollama.com") throw new Error(`the test has no network: ${url}`);
		const path = `${url.pathname}${url.search}`;
		const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
		const key = new Headers(init.headers).get("authorization")?.replace("Bearer ", "");
		asked.push({ path, key, body, redirect: init.redirect });
		let answer: Answer = others[path];
		if (path === "/api/tags") answer = others[path] ?? { models: Object.keys(models).map((name) => ({ name })) };
		if (path === "/api/show") answer = models[(body as { model: string }).model];
		if (typeof answer === "function") answer = await (answer as () => unknown)();
		if (answer instanceof Response) return answer;
		return answer === undefined ? new Response("nothing here", { status: 404 }) : Response.json(answer);
	});
	return asked;
}
