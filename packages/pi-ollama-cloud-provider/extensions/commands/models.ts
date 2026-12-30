/** `/ollama-cloud-models`: every model with its details; Enter switches to one. `refresh` reads the list again first. */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type SelectItem, SelectList, Spacer, Text } from "@earendil-works/pi-tui";
import { type OllamaCloudProvider, PROVIDER } from "../provider.ts";
import { type LiveModel, modelOf, priceOf, reasoningOf, retirementNotice } from "../shared/catalog.ts";
import { isOffPeak, type OllamaCloudRates } from "../shared/prices.ts";
import { bodyRows, showPanel } from "./overlay.ts";

const NO_KEY = `Add an API key with /login ${PROVIDER}`;

export function registerModelsCommand(pi: ExtensionAPI, provider: OllamaCloudProvider): void {
	pi.registerCommand("ollama-cloud-models", {
		description: "Show Ollama Cloud's models and switch to one (refresh: read the list again)",
		getArgumentCompletions: (prefix) =>
			"refresh".startsWith(prefix)
				? [{ value: "refresh", label: "refresh", description: "Read the list again" }]
				: null,
		handler: async (args, ctx) => {
			if (!ctx.hasUI) return;
			if (!ctx.isIdle()) {
				ctx.ui.notify("Wait for the current answer to finish before you switch models", "warning");
				return;
			}
			// Pi reads a provider's list only once it has a key.
			const hasKey = Boolean(await ctx.modelRegistry.getApiKeyForProvider(PROVIDER));
			const force = args.trim() === "refresh";
			if (force) {
				ctx.ui.notify(
					hasKey ? "Reading Ollama Cloud's models…" : `${NO_KEY} to read the list again. This is the last one Pi has.`,
					hasKey ? "info" : "warning",
				);
			}
			const { errors } = await ctx.modelRegistry.refresh({ providers: [PROVIDER], force });
			const error = errors.get(PROVIDER);
			if (error !== undefined) ctx.ui.notify(`${error.message}. This is the last list Pi has.`, "warning");
			const rows = [...provider.live()].sort(
				(a, b) => Number(a.retiresOn !== undefined) - Number(b.retiresOn !== undefined) || a.id.localeCompare(b.id),
			);
			const byId = new Map(rows.map((row) => [row.id, row]));
			const width = Math.max(...rows.map(({ id }) => id.length)) + 2;
			const items: SelectItem[] = rows.map((row) => ({
				value: row.id,
				label: row.id,
				description: summaryOf(row),
			}));

			await showPanel(ctx, 120, (tui, theme, done) => {
				const list = new SelectList(
					items,
					// What the details (8), a blank row, one of scrolling and one of trouble leave.
					Math.max(1, Math.min(items.length, bodyRows(tui.terminal.rows) - 11)),
					{
						selectedPrefix: (text) => theme.fg("accent", text),
						selectedText: (text) => theme.fg("accent", text),
						description: (text) => theme.fg("muted", text),
						scrollInfo: (text) => theme.fg("dim", text),
						noMatch: (text) => theme.fg("warning", text),
					},
					{ minPrimaryColumnWidth: 12, maxPrimaryColumnWidth: Math.min(width, Math.floor(tui.terminal.columns / 2)) },
				);
				/** Why a switch didn't work: said in the panel, which covers Pi's own messages. */
				const trouble = new Text("", 1, 0);
				const details = new Text("", 1, 0);
				const show = (id: string | undefined) => {
					const row = id === undefined ? undefined : byId.get(id);
					details.setText(
						row === undefined
							? ""
							: detailsOf(row, ctx.modelRegistry.find(PROVIDER, row.id))
									.map(([name, value]) => `${theme.fg("muted", `${name}:`.padEnd(11))} ${value}`)
									.join("\n"),
					);
				};
				const current = ctx.model?.provider === PROVIDER ? items.findIndex(({ value }) => value === ctx.model?.id) : -1;
				if (current > 0) list.setSelectedIndex(current);
				show(items[Math.max(0, current)]?.value);
				list.onSelectionChange = ({ value }) => {
					show(value);
					trouble.setText("");
				};
				list.onCancel = done;
				let switching = false;
				list.onSelect = ({ value }) => {
					if (switching) return;
					switching = true;
					void switchTo(value)
						.then((why) => {
							if (why === undefined) done();
							else trouble.setText(theme.fg("error", why));
							tui.requestRender();
						})
						.finally(() => {
							switching = false;
						});
				};
				return {
					title: "Ollama Cloud models",
					subtitle: `${rows.length} models · prices are US dollars per million tokens`,
					hint: () => "↑↓ choose · Enter switches to the model · Esc closes",
					body: [list, new Spacer(1), details, trouble],
					onInput: (data) => list.handleInput(data),
				};
			});

			/** Switches to model `id`; why not, where it can't. */
			async function switchTo(id: string): Promise<string | undefined> {
				try {
					const model = ctx.modelRegistry.find(PROVIDER, id);
					if (model === undefined) return `Pi doesn't have ${id} any more. Run /ollama-cloud-models refresh`;
					if (!(await pi.setModel(model))) return `${NO_KEY} to use it`;
					ctx.ui.notify(`Switched to ${PROVIDER}/${id}`, "info");
					return undefined;
				} catch (error) {
					return `Couldn't switch: ${error instanceof Error ? error.message : String(error)}`;
				}
			}
		},
	});
}

/** A model's row in the list. */
function summaryOf(live: LiveModel): string {
	return [
		// First: it matters most, and a narrow terminal cuts the end.
		retirementNotice(live.retiresOn),
		`${tokens(live.contextWindow)} context`,
		live.images ? "images" : undefined,
		reasoningOf(live).map === undefined ? undefined : "reasoning",
	]
		.filter((part) => part !== undefined)
		.join(" · ");
}

/** What the panel says of the chosen model, its limits as `used` by Pi: `models.json` can change them. */
function detailsOf(
	live: LiveModel,
	used: { readonly contextWindow: number; readonly maxTokens: number } | undefined,
): [string, string][] {
	const own = modelOf(live);
	const { thinkingLevelMap } = own;
	const { contextWindow, maxTokens } = used ?? own;
	const price = priceOf(live);
	const { sent } = reasoningOf(live);
	const levels = Object.entries(thinkingLevelMap ?? {}).flatMap(([level, value]) => (value === null ? [] : [level]));
	const notice = retirementNotice(live.retiresOn);
	return [
		["Model", `${PROVIDER}/${live.id}`],
		["Context", `${contextWindow.toLocaleString("en-US")} tokens`],
		["Answer", `up to ${maxTokens.toLocaleString("en-US")} tokens`],
		["Reads", live.images ? "text and images" : "text"],
		["Reasoning", levels.length === 0 ? "no" : sent ? levels.join(", ") : "always, as the model decides"],
		["Price", price === undefined ? "not known yet" : ratesOf(price)],
		...(price?.offPeak === undefined
			? []
			: [["Off-peak", `${ratesOf(price.offPeak)}${isOffPeak(Date.now()) ? " (now)" : ""}`] as [string, string]]),
		...(notice === undefined ? [] : [["Notice", noticeOf(notice)] as [string, string]]),
	];
}

function ratesOf({ input, output, cacheRead }: OllamaCloudRates): string {
	return `${dollars(input)} in · ${dollars(cacheRead)} cached · ${dollars(output)} out`;
}

/** "retires Jan 7" as a sentence about the model. */
function noticeOf(notice: string): string {
	return notice === "retired" ? "Ollama has retired it" : `Ollama ${notice.replace("retires", "retires it on")}`;
}

/** `1048576` as "1M", `262144` as "262K". */
export function tokens(count: number): string {
	if (count >= 1_000_000) return `${Number((count / 1_000_000).toFixed(1))}M`;
	return count >= 1000 ? `${Math.floor(count / 1000)}K` : String(count);
}

/** A price with cents, and any smaller part it has: `$0.50`, `$0.125`. */
function dollars(price: number): string {
	const decimals = String(price).split(".")[1]?.length ?? 0;
	return `$${price.toFixed(Math.max(2, decimals))}`;
}
