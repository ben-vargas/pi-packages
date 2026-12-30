/**
 * What Ollama Cloud's models cost, from the table on https://ollama.com/pricing: Ollama's API doesn't say. Read by
 * `scripts/ollama-cloud-facts.ts` for each release, and by both apps for a model newer than that.
 */

import { isRecord, readOllamaPage } from "./http.ts";

/** US dollars per million tokens. */
export interface OllamaCloudRates {
	readonly input: number;
	readonly output: number;
	readonly cacheRead: number;
}

/** A model's regular rates, and those outside busy hours (`isOffPeak`) where it has any. */
export interface OllamaCloudPrice extends OllamaCloudRates {
	readonly offPeak?: OllamaCloudRates | undefined;
}

/** The pricing page is about 65 KB: a far longer one is something else. */
const LONGEST_PAGE = 2_000_000;

/** What the page's numbers are, in its words. */
const UNIT = "Prices are per million tokens.";

/** The hours `isOffPeak` knows, as the pricing page says them: where it says others, its off-peak rates aren't used. */
const OFF_PEAK_HOURS = "Off-peak prices apply outside 12:00–18:00 UTC on weekdays and all day on weekends.";

/** Whether Ollama's off-peak rates apply at `at`. */
export function isOffPeak(at: number): boolean {
	const date = new Date(at);
	const day = date.getUTCDay();
	const hour = date.getUTCHours();
	return day === 0 || day === 6 || hour < 12 || hour >= 18;
}

/** The prices on Ollama's page now, by its names: a model's, or its family's. */
export async function fetchPrices(signal: AbortSignal): Promise<Record<string, OllamaCloudPrice>> {
	return pricesOn(await readOllamaPage("/pricing", signal, LONGEST_PAGE));
}

/**
 * The prices on `page`. Throws where anything of it isn't as this knows it, so that no number is taken for another. Only a
 * row with a dash for input or output, of something that is no chat model, is left out.
 */
export function pricesOn(page: string): Record<string, OllamaCloudPrice> {
	const html = page.replace(/<!--.*?-->/gs, "");
	const words = textOf(html);
	const tables = [...html.matchAll(/<table\b[^>]*>(.*?)<\/table>/gs)]
		.map(([, table = ""]) =>
			[...table.matchAll(/<tr\b[^>]*>(.*?)<\/tr>/gs)].map(([, row = ""]) =>
				[...row.matchAll(/<t[dh]\b[^>]*>(.*?)<\/t[dh]>/gs)].map(([, cell = ""]) => textOf(cell)),
			),
		)
		.filter(([head]) => head?.join("|") === "Model|Input|Cached input|Output");
	const [table] = tables;
	if (table === undefined || tables.length > 1 || !words.includes(UNIT)) throw changed();
	const rates = new Map<string, OllamaCloudRates>();
	const names = new Set<string>();
	for (const [name = "", ...amounts] of table.slice(1)) {
		const [input, cached, output] = amounts.map(amountOf);
		if (amounts.length !== 3 || input === undefined || cached === undefined || output === undefined) throw changed();
		if (names.has(name)) throw changed();
		names.add(name);
		if (input === null || output === null) continue;
		// No price of its own for cached input: it costs what other input does.
		rates.set(name, { input, output, cacheRead: cached ?? input });
	}
	if (rates.size === 0) throw changed();
	const hoursKnown = words.includes(OFF_PEAK_HOURS);
	const prices: [string, OllamaCloudPrice][] = [];
	for (const [name, regular] of rates) {
		// "deepseek-v4.1-flash (Off-Peak)" is no model's name.
		if (/\s/.test(name)) continue;
		const offPeak = hoursKnown ? rates.get(`${name} (Off-Peak)`) : undefined;
		prices.push([name, { ...regular, ...(offPeak === undefined ? {} : { offPeak }) }]);
	}
	return Object.fromEntries(prices);
}

function changed(): Error {
	return new Error("Ollama Cloud's pricing page has changed");
}

/** A price saved as JSON, read back; `undefined` where it isn't one. */
export function savedPrice(value: unknown): OllamaCloudPrice | undefined {
	const regular = savedRates(value);
	if (regular === undefined) return undefined;
	const offPeak = savedRates((value as { offPeak?: unknown }).offPeak);
	return { ...regular, ...(offPeak === undefined ? {} : { offPeak }) };
}

function savedRates(value: unknown): OllamaCloudRates | undefined {
	if (!isRecord(value)) return undefined;
	const { input, output, cacheRead } = value;
	return isRate(input) && isRate(output) && isRate(cacheRead) ? { input, output, cacheRead } : undefined;
}

function isRate(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** "$0.15" as a number, a dash as `null` (no such price); `undefined` for anything else. */
function amountOf(cell: string): number | null | undefined {
	if (/^[–—-]$/.test(cell)) return null;
	return /^\$\d{1,6}(\.\d{1,6})?$/.test(cell) ? Number(cell.slice(1)) : undefined;
}

function textOf(html: string): string {
	return html
		.replace(/<[^>]*>/g, " ")
		.replace(/&ndash;|&#8211;|&#x2013;/gi, "–")
		.replace(/&nbsp;|\s+/g, " ")
		.trim();
}
