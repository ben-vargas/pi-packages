// What is left of an Ollama Cloud login's plan and what was used of it, as people see it (`OllamaCloudUsage`), live while
// someone looks. Beside the login's kind rather than a member of it: it is asked for only while a usage pane shows it,
// and it is its account's usage, so only people who manage the login see it. Data only: the server and the page
// import it.

import {
	arr,
	EpochMs,
	lit,
	nul,
	num,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { OllamaCloudProviderId } from "./contract.ts";
import { ollamaCloudPlugin } from "./plugin.ts";

/** One thing left: percent of a limit, dollars of a month's, or dollars bought; when it is full again (`NO_TIME`: not said). */
export const Left = union([
	obj({ kind: lit("percent"), of: oneOf("session", "weekly"), left: num(), at: EpochMs }),
	obj({ kind: lit("money"), of: oneOf("monthly"), left: num(), whole: num(), at: EpochMs }),
	obj({ kind: lit("credits"), of: oneOf("purchased"), left: num() }),
]);
export type Left = Static<typeof Left>;

/** What was used; dollars and tokens only where Ollama says them. */
export const Used = obj({ requests: num(), cost: opt(num()), tokens: opt(num()) });
export type Used = Static<typeof Used>;

/** What was used in the last seven days, by model. */
export const UsedByModel = obj({
	total: Used,
	models: arr(obj({ model: str(), requests: num(), cost: opt(num()), tokens: opt(num()) })),
	other: opt(Used),
});
export type UsedByModel = Static<typeof UsedByModel>;

/** Why the newest read of something failed. */
export const Trouble = oneOf("none", "signIn", "refused", "suspended", "limited", "unreachable");
export type Trouble = Static<typeof Trouble>;

/** The last good answers, each with its time (`NO_TIME`: none yet) and why its newest read failed. */
export const UsageNow = obj({
	left: arr(Left),
	leftAt: EpochMs,
	leftTrouble: Trouble,
	used: union([UsedByModel, nul()]),
	usedAt: EpochMs,
	usedTrouble: Trouble,
});
export type UsageNow = Static<typeof UsageNow>;

/** The usage of login `provider`, for a person with Manage on it at `workspace`; anyone else is denied. */
export const OllamaCloudUsage = ollamaCloudPlugin.remote("usage", {
	version: 1,
	params: { workspace: WorkspaceId, provider: OllamaCloudProviderId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { now: UsageNow },
});
