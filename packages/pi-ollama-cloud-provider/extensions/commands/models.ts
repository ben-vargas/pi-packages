/** `/ollama-cloud-models`: every model with its details; Enter switches to one. `refresh` reads the list again first. */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type SelectItem, SelectList, Spacer, Text } from "@earendil-works/pi-tui";
import { type OllamaCloudProvider, PROVIDER } from "../provider.ts";
import { type LiveModel, modelOf, priceOf, reasoningOf, retirementNotice } from "../shared/catalog.ts";
import { PANEL_ROWS, showPanel } from "./overlay.ts";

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
			const force = args.trim() === "refresh";
			if (force) ctx.ui.notify("Reading Ollama Cloud's models…", "info");
			const { errors } = await ctx.modelRegistry.refresh({ providers: [PROVIDER], force });
			const error = errors.get(PROVIDER);
			if (error !== undefined) ctx.ui.notify(`${error.message}. This is the last list Pi has.`, "warning");
			const rows = [...provider.live()].sort(
				(a, b) => Number(a.retiresOn !== undefined) - Number(b.retiresOn !== undefined) || a.id.localeCompare(b.id),
			);
			const byId = new Map(rows.map((row) => [row.id, row]));
			const width = Math.max(...rows.map(({ id }) => id.length));
			const items: SelectItem[] = rows.map((row) => ({
				value: row.id,
				label: row.id.padEnd(width),
				description: summaryOf(row),
			}));

			await showPanel(ctx, 120, (tui, theme, done) => {
				const list = new SelectList(items, Math.max(5, Math.min(items.length, tui.terminal.rows - PANEL_ROWS - 8)), {
					selectedPrefix: (text) => theme.fg("accent", text),
					selectedText: (text) => theme.fg("accent", text),
					description: (text) => theme.fg("muted", text),
					scrollInfo: (text) => theme.fg("dim", text),
					noMatch: (text) => theme.fg("warning", text),
				});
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
				list.onSelectionChange = ({ value }) => show(value);
				list.onCancel = done;
				let switching = false;
				list.onSelect = ({ value }) => {
					if (switching) return;
					switching = true;
					void switchTo(value)
						.then((switched) => {
							if (switched) done();
						})
						.finally(() => {
							switching = false;
						});
				};
				return {
					title: "Ollama Cloud models",
					subtitle: `${rows.length} models · prices are US dollars per million tokens`,
					hint: () => "↑↓ choose · Enter switches to the model · Esc closes",
					body: [list, new Spacer(1), details],
					onInput: (data) => list.handleInput(data),
				};
			});

			/** Switches to model `id`; whether it did. */
			async function switchTo(id: string): Promise<boolean> {
				try {
					const model = ctx.modelRegistry.find(PROVIDER, id);
					if (model !== undefined && (await pi.setModel(model))) {
						ctx.ui.notify(`Switched to ${PROVIDER}/${id}`, "info");
						return true;
					}
					ctx.ui.notify(`No API key for Ollama Cloud. Run /login ${PROVIDER}`, "error");
				} catch (error) {
					ctx.ui.notify(`Couldn't switch: ${error instanceof Error ? error.message : String(error)}`, "error");
				}
				return false;
			}
		},
	});
}

/** A model's row in the list. */
function summaryOf(live: LiveModel): string {
	return [
		`${tokens(live.contextWindow)} context`,
		live.images ? "images" : undefined,
		reasoningOf(live).map === undefined ? undefined : "reasoning",
		retirementNotice(live.retiresOn),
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
	const price = priceOf(live.id);
	const { sent } = reasoningOf(live);
	const levels = Object.entries(thinkingLevelMap ?? {}).flatMap(([level, value]) => (value === null ? [] : [level]));
	const notice = retirementNotice(live.retiresOn);
	return [
		["Model", `${PROVIDER}/${live.id}`],
		["Context", `${contextWindow.toLocaleString("en-US")} tokens`],
		["Answer", `up to ${maxTokens.toLocaleString("en-US")} tokens`],
		["Reads", live.images ? "text and images" : "text"],
		["Reasoning", levels.length === 0 ? "no" : sent ? levels.join(", ") : "always, as the model decides"],
		[
			"Price",
			price === undefined ? "not known yet" : `$${price.input} in · $${price.cacheRead} cached · $${price.output} out`,
		],
		...(notice === undefined
			? []
			: [["Notice", `Ollama ${notice.replace("retires", "retires it on")}`] as [string, string]]),
	];
}

/** `1048576` as "1M", `262144` as "262K". */
export function tokens(count: number): string {
	if (count >= 1_000_000) return `${Number((count / 1_000_000).toFixed(1))}M`;
	return count >= 1000 ? `${Math.floor(count / 1000)}K` : String(count);
}
