/**
 * Writes `extensions/shared/facts.generated.ts`: what Ollama Cloud's API doesn't say of its models. Run it before a
 * release, from the package's folder, with Node 24 or newer:
 *
 *   OLLAMA_API_KEY=… node scripts/ollama-cloud-facts.ts
 *
 * - Prices come from the table on https://ollama.com/pricing: the regular ones, not the off-peak ones.
 * - Output limits come from Ollama refusing a request that asks for far too much: the refusal names the limit. Nothing is
 *   written then. Were such a request ever taken, it is ended at once and the script stops.
 *
 * It stops without writing where anything is missing or looks wrong. The key goes to Ollama only, and into no file.
 */

import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
	fetchLiveModels,
	OLLAMA_CLOUD_BASE_URL,
	type OllamaCloudFacts,
	type OllamaCloudPrice,
	priceOf,
} from "../extensions/shared/catalog.ts";

const FILE = fileURLToPath(new URL("../extensions/shared/facts.generated.ts", import.meta.url));

const key = process.env.OLLAMA_API_KEY;
if (!key) throw new Error("Set OLLAMA_API_KEY: output limits are only told to an account");

const models = await fetchLiveModels(AbortSignal.timeout(60_000));
const prices = await readPrices(new Set(models.flatMap(({ id }) => [id, id.replace(/:.*/, "")])));
const maxTokens: Record<string, number> = {};
for (const { id, contextWindow } of models) {
	const limit = await outputLimit(id, key);
	if (limit < 1024 || limit > contextWindow) throw new Error(`${id}: an output limit of ${limit} can't be right`);
	maxTokens[id] = limit;
}
const facts: OllamaCloudFacts = { generatedAt: new Date().toISOString(), maxTokens, prices, models };
const priceless = models.filter(({ id }) => priceOf(id, facts) === undefined).map(({ id }) => id);
if (priceless.length > 0) throw new Error(`No price on the pricing page for ${priceless.join(", ")}`);

const before = await readFile(FILE, "utf8").catch(() => "");
await writeFile(
	FILE,
	`// Written by scripts/ollama-cloud-facts.ts. Don't edit it: run the script.

import type { OllamaCloudFacts } from "./catalog.ts";

export const FACTS: OllamaCloudFacts = ${JSON.stringify(facts, null, "\t")};
`,
);
console.log(`${models.length} models, ${Object.keys(prices).length} prices. ${before === "" ? "New file" : "Updated"}: ${FILE}`);
console.log("Now run: npx biome check --write packages/pi-ollama-cloud-provider");

/** The regular prices of the pricing page's rows named in `names`. */
async function readPrices(names: ReadonlySet<string>): Promise<Record<string, OllamaCloudPrice>> {
	const response = await fetch("https://ollama.com/pricing", { signal: AbortSignal.timeout(30_000) });
	if (!response.ok) throw new Error(`The pricing page answered with HTTP status ${response.status}`);
	const cells = (row: string) =>
		[...row.matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/gs)].map(([, cell = ""]) =>
			cell
				.replace(/<[^>]*>/g, " ")
				.replace(/\s+/g, " ")
				.trim(),
		);
	const rows = [...(await response.text()).matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)].map(([, row = ""]) => cells(row));
	const head = rows.find((row) => row[0] === "Model");
	if (head?.join("|") !== "Model|Input|Cached input|Output") {
		throw new Error(`The pricing page's table has other columns: ${head?.join(", ") ?? "no table"}`);
	}
	const found: Record<string, OllamaCloudPrice> = {};
	for (const [name = "", ...amounts] of rows) {
		// "deepseek-v4.1-flash (Off-Peak)" is no name of ours, and so is left out.
		if (!names.has(name)) continue;
		if (Object.hasOwn(found, name)) throw new Error(`The pricing page has ${name} twice`);
		if (amounts.length !== 3 || !amounts.every((amount) => /^(\$\d+(\.\d+)?|[–-])$/.test(amount))) {
			throw new Error(`The price of ${name} can't be read: ${amounts.join(", ")}`);
		}
		// A dash: no such price.
		const [input, cached, output] = amounts.map((amount) => (amount.startsWith("$") ? Number(amount.slice(1)) : undefined));
		if (input === undefined || output === undefined) throw new Error(`The pricing page has no price for ${name}`);
		found[name] = { input, output, cacheRead: cached ?? input };
	}
	return Object.fromEntries(Object.entries(found).sort(([a], [b]) => a.localeCompare(b)));
}

/** The most tokens model `id` can write, from Ollama's refusal of more. */
async function outputLimit(id: string, apiKey: string): Promise<number> {
	for (let tries = 1; ; tries++) {
		const request = new AbortController();
		const response = await fetch(`${OLLAMA_CLOUD_BASE_URL}/chat/completions`, {
			method: "POST",
			headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
			body: JSON.stringify({
				model: id,
				messages: [{ role: "user", content: "Reply with only: ok" }],
				max_tokens: 100_000_000,
				stream: true,
			}),
			redirect: "error",
			signal: AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]),
		});
		if (response.ok) {
			request.abort();
			throw new Error(`${id} took a request for 100,000,000 tokens: Ollama no longer refuses, find another way`);
		}
		const said = await response.text();
		const limit = /maximum output tokens \((\d+)\)/.exec(said)?.[1];
		if (response.status === 400 && limit !== undefined) return Number(limit);
		if (tries === 3 || (response.status !== 429 && response.status < 500)) {
			throw new Error(`${id} answered HTTP status ${response.status} without its limit`);
		}
		await sleep(tries * 5_000);
	}
}
