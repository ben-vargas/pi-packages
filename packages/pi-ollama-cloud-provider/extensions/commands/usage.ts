/** `/ollama-cloud-usage`: what is left of the plan, and what was used in the last seven days. */

import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";
import { API_KEY_VARIABLE, PROVIDER } from "../provider.ts";
import { OllamaCloudHttpError } from "../shared/http.ts";
import type { OllamaCloudBalance, OllamaCloudUsage, UsedAmount } from "../shared/usage.ts";
import { type Reading, UsageReader } from "../shared/usage-reader.ts";
import { tokens } from "./models.ts";
import { bodyRows, ScrollLines, showPanel } from "./overlay.ts";

const BAR = 30;

/** The widest a model's name gets, so its amounts still fit beside it. */
const NAME_WIDTH = 32;

export function registerUsageCommand(pi: ExtensionAPI): void {
	// Kept between two uses of the command, so opening it again soon asks Ollama nothing.
	let reader: { readonly key: string; readonly usage: UsageReader } | undefined;
	pi.registerCommand("ollama-cloud-usage", {
		description: "Show what is left of your Ollama Cloud plan, and what you used",
		handler: async (_args, ctx) => {
			if (!ctx.hasUI) return;
			const key = await ctx.modelRegistry.getApiKeyForProvider(PROVIDER);
			if (!key) {
				ctx.ui.notify(`No API key for Ollama Cloud. Run /login ${PROVIDER}, or set ${API_KEY_VARIABLE}`, "error");
				return;
			}
			if (reader?.key !== key) reader = { key, usage: new UsageReader() };
			const { usage: read } = reader;
			const [balance, usage] = await Promise.all([read.balance(() => key), read.usage(() => key)]);
			if (balance.value === undefined) {
				ctx.ui.notify(problemOf(balance), "error");
				return;
			}
			const left = balance.value;
			await showPanel(ctx, 90, (tui, theme, done) => {
				const warn = (text: string) => theme.fg("warning", text);
				const lines = [
					...balanceLines(left, theme),
					...(balance.problem === undefined
						? []
						: ["", warn(`This is from ${timeOf(balance.at)}. ${problemOf(balance)}`)]),
					"",
					...(usage.value === undefined ? [] : usageLines(usage.value, theme)),
					...(usage.problem === undefined
						? []
						: [
								warn(
									`Usage by model: ${usage.at === undefined ? "" : `this is from ${timeOf(usage.at)}. `}${problemOf(usage)}`,
								),
							]),
				];
				const text = new ScrollLines(lines, () => bodyRows(tui.terminal.rows));
				return {
					title: "Ollama Cloud usage",
					subtitle: `As of ${timeOf(balance.at)} · reading this doesn't use any of your plan`,
					hint: () => (text.scrolls() ? "↑↓ scroll · Esc / Enter to close" : "Esc / Enter to close"),
					body: [text],
					onInput: (data) => {
						if (matchesKey(data, "escape") || matchesKey(data, "enter") || matchesKey(data, "ctrl+c")) done();
						else text.handleInput(data);
					},
				};
			});
		},
	});
}

function timeOf(at: number | undefined): string {
	return new Date(at ?? Date.now()).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/** Why a read failed, and what to do. */
export function problemOf({ problem: error, nextAt }: Pick<Reading<unknown>, "problem" | "nextAt">): string {
	if (!(error instanceof OllamaCloudHttpError)) {
		return error instanceof Error && error.name !== "TimeoutError"
			? error.message
			: "Ollama Cloud didn't answer in time";
	}
	switch (error.status) {
		case 401:
			return `Ollama Cloud didn't accept your API key. Run /login ${PROVIDER}, or correct ${API_KEY_VARIABLE}`;
		case 403:
			return "Ollama Cloud refused your account. See https://ollama.com/settings";
		case 429:
			return `Ollama allows this 10 times a minute, for all your apps together. Try again in ${Math.max(1, Math.ceil((nextAt - Date.now()) / 1000))} seconds`;
		default:
			return "Ollama Cloud can't say right now. Try again later";
	}
}

/** The plan's limits, credits or both, a bar for each that has a whole. */
export function balanceLines({ session, weekly, monthly, purchased }: OllamaCloudBalance, theme: Theme): string[] {
	const parts: string[][] = [];
	const limit = (name: string, percentLeft: number, left: string, next: string | undefined) => {
		const filled = Math.round((percentLeft / 100) * BAR);
		const color = percentLeft <= 15 ? "error" : percentLeft <= 40 ? "warning" : "success";
		parts.push([
			theme.fg("accent", theme.bold(name)),
			`${theme.fg(color, "█".repeat(filled) + "░".repeat(BAR - filled))}  ${theme.bold(left)}`,
			...(next === undefined ? [] : [theme.fg("muted", next)]),
		]);
	};
	const percent = (value: number) => `${Number(value.toFixed(2))}% left`;
	if (session) limit("Session", session.percentLeft, percent(session.percentLeft), whenOf("Resets", session.resetsAt));
	if (weekly) limit("Weekly", weekly.percentLeft, percent(weekly.percentLeft), whenOf("Resets", weekly.resetsAt));
	if (monthly) {
		const { left, allowance, renewsAt } = monthly;
		limit(
			"Monthly credits",
			(left / allowance) * 100,
			`${usd(left)} of ${usd(allowance)} left`,
			whenOf("Renews", renewsAt),
		);
	}
	if (purchased !== undefined) {
		parts.push([theme.fg("accent", theme.bold("Purchased credits")), `${theme.bold(usd(purchased))} left`]);
	}
	return parts.flatMap((part, at) => (at === 0 ? part : ["", ...part]));
}

/** What was used, by model. */
export function usageLines({ total, models, other }: OllamaCloudUsage, theme: Theme): string[] {
	const title = theme.fg("accent", theme.bold("Your usage (last 7 days)"));
	if (total.requests === 0) return [title, theme.fg("muted", "Nothing yet")];
	const rows = [...models, ...(other === undefined ? [] : [{ model: "Other models", ...other }])];
	const width = Math.min(NAME_WIDTH, Math.max(...rows.map(({ model }) => model.length), 5));
	const line = (name: string, used: UsedAmount) =>
		`${(name.length > width ? `${name.slice(0, width - 1)}…` : name).padEnd(width)}  ${amountOf(used)}`;
	return [title, ...rows.map((row) => line(row.model, row)), theme.fg("muted", line("Total", total))];
}

function amountOf({ requests, cost, tokens: used }: UsedAmount): string {
	return [
		`${requests.toLocaleString("en-US")} ${requests === 1 ? "request" : "requests"}`,
		used === undefined ? undefined : `${tokens(used)} tokens`,
		cost === undefined ? undefined : usd(cost),
	]
		.filter((part) => part !== undefined)
		.join(" · ");
}

function usd(amount: number): string {
	return amount > 0 && amount < 0.01 ? "under $0.01" : `$${amount.toFixed(2)}`;
}

/** "Resets in 3h 6m"; nothing where the time isn't known or has passed. */
export function whenOf(what: string, at: number | undefined, now = Date.now()): string | undefined {
	if (at === undefined || at <= now) return undefined;
	const minutes = Math.floor((at - now) / 60_000);
	if (minutes < 1) return `${what} in less than a minute`;
	const days = Math.floor(minutes / 1440);
	const hours = Math.floor((minutes % 1440) / 60);
	if (days > 0) return `${what} in ${days}d ${hours}h`;
	return `${what} in ${hours > 0 ? `${hours}h ` : ""}${minutes % 60}m`;
}
