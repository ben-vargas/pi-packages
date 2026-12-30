// The web tools' lines in a transcript: what is searched for, and which site is read.

import type { CardCall, Label, ToolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";

export const SEARCH_CARD: ToolCard = {
	running: (call) => line(call, "query", "searching"),
	describe: (call) => line(call, "query", "searched"),
};

export const READ_CARD: ToolCard = {
	running: (call) => line(call, "url", "reading"),
	describe: (call) => line(call, "url", "read"),
};

/** The words for `call`'s argument `name`, a model's text: without it where it is none. */
function line(call: CardCall, name: "query" | "url", verb: "searching" | "searched" | "reading" | "read"): Label {
	const kind = name === "query" ? "search" : "read";
	const value = call.args.kind === "object" ? call.args.value[name] : undefined;
	if (typeof value !== "string" || value.trim() === "")
		return { kind, verb: messages.message(`${verb}Nothing` as const) };
	const object = name === "url" ? URL.parse(value)?.host || value : value;
	return { kind, verb: messages.message(verb, object), object };
}
