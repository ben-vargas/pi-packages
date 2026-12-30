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

/** Ollama's pricing page with `rows` in its table. */
export function pricingPage(rows: string[][], head = ["Model", "Input", "Cached input", "Output"]): string {
	const row = (cells: string[], tag: string) =>
		`<tr class="x">\n${cells.map((cell) => `<${tag} class="y"><span>${cell}</span>\n</${tag}>`).join("")}</tr>`;
	return `<!doctype html><p>Prices are per million tokens. Off-peak prices apply outside 12:00–18:00 UTC on
		weekdays and all day on weekends.</p><table><thead>${row(head, "th")}</thead><tbody>${rows.map((one) => row(one, "td")).join("")}</tbody></table>`;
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
