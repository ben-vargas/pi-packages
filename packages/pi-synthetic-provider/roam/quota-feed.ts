// A login's quota on the server: read from Synthetic with the login's own key while someone looks at it, once a minute
// and at a person's Refresh, one read at a time for everyone looking (`QuotaFeed`), and shown to the people who manage
// the login (`SyntheticQuota`). Nothing of it is stored, and asking costs no quota.
//
// A read belongs to the key it started with: after a sign-in again its answer is dropped, so one account's usage never
// shows as another's. Only numbers and times leave this file (`quotaLimits`): an answer or an error may quote the key.

import {
	type Admission,
	type AdmitSelf,
	allow,
	type Ctx,
	constant,
	deny,
	epochNow,
	type FacetHost,
	method,
	NO_TIME,
	obj,
	type PiRoamPrincipal,
	type Watchable,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, givesTo } from "@earendil-works/pi-roam/v1/server";
import { CheckSchedule } from "@earendil-works/pi-roam/v1/server/providers";
import { fetchJsonWithTimeout } from "../extensions/shared/catalog.ts";
import { SYNTHETIC_QUOTAS_ENDPOINT } from "../extensions/shared/quota.ts";
import { SyntheticAccount } from "./account.ts";
import { SyntheticProvider, SyntheticProviderId } from "./contract.ts";
import { messages } from "./messages.ts";
import { syntheticPlugin } from "./plugin.ts";
import { QuotaNow, SyntheticQuota } from "./quota.ts";
import { quotaLimits } from "./quota-limits.ts";

/** How often the quota is read while someone looks at it. */
const REFRESH_MS = 60_000;

/** How long Synthetic has to answer. */
const FETCH_MS = 10_000;

const NOT_READ: QuotaNow = { limits: [], at: NO_TIME, problem: "none" };

/** One login's quota, shared by everyone looking at it. Server code of this plugin only: it checks no caller. */
const QuotaFeed = syntheticPlugin.local("quota-feed", {
	version: 1,
	params: { provider: SyntheticProviderId },
	members: { now: QuotaNow, refresh: method(obj({})) },
});

/** Serves `SyntheticQuota` on `host`. */
export function serveSyntheticQuota(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(QuotaFeed, ({ provider }, self) => {
		const account = self.get(SyntheticAccount, { provider });
		const now = self.writable<QuotaNow>(NOT_READ);
		const schedule = new CheckSchedule();
		const life = Promise.withResolvers<Ctx<PiRoamPrincipal>>();
		let reading: { readonly key: string; readonly done: Promise<void>; readonly stop: AbortController } | undefined;
		const read = async (key: string, stop: AbortSignal, ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
			const answer = await readQuota(account, stop, ctx);
			// Another key's by now, or the feed's end: the read for that key says how it is.
			if (account.keyToken.value !== key || ctx.abortSignal?.aborted === true) return;
			now.set(
				answer.kind === "read"
					? { limits: answer.limits, at: epochNow(), problem: "none" }
					: { ...now.value, problem: answer.problem },
			);
			schedule.dueIn(REFRESH_MS);
		};
		/** Reads it now, or joins the read under way with the login's key. */
		const refresh = async (): Promise<void> => {
			const ctx = await life.promise;
			const key = account.keyToken.value;
			if (reading?.key !== key) {
				const stop = new AbortController();
				const done = read(key, stop.signal, ctx).finally(() => {
					if (reading?.done === done) reading = undefined;
				});
				reading = { key, done, stop };
			}
			await reading.done;
		};
		self.on(account.keyToken, async () => {
			// The new key's read waits for no old one.
			if (reading !== undefined && reading.key !== account.keyToken.value) reading.stop.abort();
			now.set(NOT_READ);
			schedule.dueIn(0);
		});
		self.onLive((ctx) => {
			life.resolve(ctx);
			schedule.dueIn(0);
			return schedule.run(refresh, ctx);
		});
		return {
			now: self.derive([now], ([value]) => value),
			refresh: async () => {
				await refresh();
				return null;
			},
		};
	});
	host.serve(
		SyntheticQuota,
		({ provider }, _principal, _admitted, self) => {
			const feed = self.get(QuotaFeed, { provider });
			return { now: feed.now, refresh: (_args, ctx) => feed.refresh({}, ctx) };
		},
		{ admit: admitManager },
	);
}

type Answer =
	| { readonly kind: "read"; readonly limits: QuotaNow["limits"] }
	| { readonly kind: "failed"; readonly problem: Exclude<QuotaNow["problem"], "none"> };

/** What a login's account gives a read. */
type Account = {
	readonly status: Watchable<"signedIn" | "signInAgain">;
	authorize(
		args: object,
		ctx: Ctx<PiRoamPrincipal>,
	): Promise<{ readonly auth: { readonly apiKey?: string | undefined } }>;
};

/** One read of the quota with `account`'s key, until `stop` or `ctx` ends it; it never throws. */
async function readQuota(account: Account, stop: AbortSignal, ctx: Ctx<PiRoamPrincipal>): Promise<Answer> {
	let status: number | undefined;
	try {
		const { auth } = await account.authorize({}, ctx);
		const answer = await fetchJsonWithTimeout<unknown>(
			SYNTHETIC_QUOTAS_ENDPOINT,
			{
				headers: { Authorization: `Bearer ${auth.apiKey ?? ""}`, Accept: "application/json" },
				signal: ctx.abortSignal === undefined ? stop : AbortSignal.any([stop, ctx.abortSignal]),
			},
			{
				timeoutMs: FETCH_MS,
				label: "Synthetic quota",
				formatHttpError: (answered) => {
					status = answered;
					return "refused";
				},
			},
		);
		const limits = quotaLimits(answer);
		return limits === undefined ? { kind: "failed", problem: "unreachable" } : { kind: "read", limits };
	} catch {
		if (account.status.value === "signInAgain") return { kind: "failed", problem: "signIn" };
		return { kind: "failed", problem: status === 401 || status === 403 ? "refused" : "unreachable" };
	}
}

/** One value each, so an unchanged admission re-admits nobody. */
const ADMITTED: Admission<Record<string, never>> = allow({});
const MANAGERS_ONLY: Admission<never> = deny(
	"synthetic: a login's quota is for people who manage it",
	messages.message("quotaManagersOnly"),
);

/** `SyntheticQuota`'s admission: a person with Manage on the login where they look at it, live. */
function admitManager(
	{ workspace, provider }: { readonly workspace: WorkspaceId; readonly provider: SyntheticProviderId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	const caller = callerOfPrincipal(principal);
	if (caller.kind !== "person") return constant(MANAGERS_ONLY);
	return self.derive([givesTo(self, workspace, caller)], ([answers]) => {
		// `provider` is the caller's text: an inherited property of the answers is no answer.
		const answer = Object.hasOwn(answers, provider) ? answers[provider] : undefined;
		return answer?.kind === SyntheticProvider.name && answer.ticks.includes("manage") ? ADMITTED : MANAGERS_ONLY;
	});
}
