// The web tools of an Ollama Cloud login on the server: whether they are on (`WebToolsValue`), and the searches and pages
// agents ask for, run here with the login's key, so neither the key nor the choice is the worker's to keep.

import { bool, type Ctx, type PiRoamPrincipal, PluginError } from "@earendil-works/pi-roam/v1";
import { OllamaWeb, type WebPage, type WebResult } from "../extensions/shared/web.ts";
import { OLLAMA_CLOUD_NAME, OllamaCloudProvider, type OllamaCloudProviderId } from "./contract.ts";
import { ollamaCloudPlugin } from "./plugin.ts";

/** Whether a login gives agents its web tools: off until someone who manages it turns them on. */
export const WebToolsValue = ollamaCloudPlugin.thingValue(OllamaCloudProvider, "web-tools", {
	version: 1,
	schema: bool(),
	empty: false,
});

/** How many logins' lately read pages are kept. */
const LOGINS = 50;

/** What a call needs of its login: whether its web tools are on now, and its key. */
export type WebLogin = {
	readonly provider: OllamaCloudProviderId;
	readonly on: () => boolean;
	readonly key: () => Promise<string>;
};

/** Every login's web tools on this server. */
export class WebTools {
	/** The one used longest ago first. */
	readonly #webs = new Map<OllamaCloudProviderId, OllamaWeb>();

	search(
		login: WebLogin,
		args: { query: string; maxResults?: number },
		ctx: Ctx<PiRoamPrincipal>,
	): Promise<WebResult[]> {
		return this.#run(login, (web, key) => web.search(key, args, ctx.abortSignal));
	}

	read(login: WebLogin, args: { url: string; from?: number }, ctx: Ctx<PiRoamPrincipal>): Promise<WebPage> {
		return this.#run(login, (web, key) => web.read(key, args, ctx.abortSignal));
	}

	async #run<T>({ provider, on, key }: WebLogin, run: (web: OllamaWeb, key: string) => Promise<T>): Promise<T> {
		const off = () => refused("web-off", "Web search is switched off for this Ollama Cloud login");
		if (!on()) throw off();
		const secret = await key();
		// Switched off while the key was read.
		if (!on()) throw off();
		try {
			return await run(this.#of(provider), secret);
		} catch (error) {
			if (error instanceof PluginError || (error instanceof Error && error.name === "AbortError")) throw error;
			// The shared code's own words: never Ollama's text, nor the key.
			throw refused("web-failed", error instanceof Error ? error.message : "Ollama's web tools failed");
		}
	}

	#of(provider: OllamaCloudProviderId): OllamaWeb {
		const web =
			this.#webs.get(provider) ?? new OllamaWeb(`A person can sign in again in ${OLLAMA_CLOUD_NAME}'s Settings.`);
		this.#webs.delete(provider);
		this.#webs.set(provider, web);
		for (const oldest of this.#webs.keys()) {
			if (this.#webs.size <= LOGINS) break;
			this.#webs.delete(oldest);
		}
		return web;
	}
}

function refused(name: string, words: string): PluginError {
	return new PluginError(ollamaCloudPlugin.id(name), words);
}
