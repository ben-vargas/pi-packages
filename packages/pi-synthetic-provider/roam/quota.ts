// A Synthetic login's quota as people see it (`SyntheticQuota`): what is left of each limit its account has, live while
// someone looks. Beside the login's kind rather than a member of it: it is asked for only while a quota pane shows it,
// and it is its account's usage, so only people who manage the login see it. Data only: the server and the page
// import it.

import {
	arr,
	bool,
	EpochMs,
	lit,
	method,
	num,
	obj,
	oneOf,
	Server,
	type Static,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { SyntheticProviderId } from "./contract.ts";
import { syntheticPlugin } from "./plugin.ts";

/** One limit: a share of credits, or a count of requests; when more of it comes back (`NO_TIME`: not said). */
export const QuotaLimit = union([
	/** Percent left, and how many percent come back at `at` (0: not said). */
	obj({ kind: lit("share"), of: oneOf("weekly"), left: num(), at: EpochMs, back: num() }),
	/** Requests left of `limit`; `limited`: Synthetic refuses requests now. */
	obj({
		kind: lit("count"),
		of: oneOf("fiveHours", "subscription", "search", "tools"),
		left: num(),
		limit: num(),
		at: EpochMs,
		limited: bool(),
	}),
]);
export type QuotaLimit = Static<typeof QuotaLimit>;

/** The last quota read (`at`, `NO_TIME`: none yet), and why the newest try failed, with the last good one kept. */
export const QuotaNow = obj({
	limits: arr(QuotaLimit),
	at: EpochMs,
	problem: oneOf("none", "signIn", "refused", "unreachable"),
});
export type QuotaNow = Static<typeof QuotaNow>;

/** The quota of login `provider`, for a person with Manage on it at `workspace`; anyone else is denied. */
export const SyntheticQuota = syntheticPlugin.remote("quota", {
	version: 1,
	params: { workspace: WorkspaceId, provider: SyntheticProviderId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { now: QuotaNow },
	methods: {
		/** Reads it now; how that went is in `now`. */
		refresh: method(obj({})),
	},
});
