// A login's usage on the server: read from Ollama with the login's own key while someone looks at it, once for everyone
// looking (`UsageFeed`), and shown to the people who manage the login (`OllamaCloudUsage`). Nothing of it is stored.
//
// Ollama allows few reads a minute, for all of a person's keys and apps together. What is left is read once a minute and
// what was used every five, and as slowly as Ollama asks (`UsageReader`). The readers outlive the feed, so closing and
// opening the pane asks for nothing sooner. A reader belongs to the key it was made for: after a sign-in again another
// takes its place, so one account's usage never shows as another's.

import {
	type Admission,
	type AdmitSelf,
	allow,
	type Ctx,
	constant,
	deny,
	type EpochMs,
	epochOf,
	type FacetHost,
	NO_TIME,
	type PiRoamPrincipal,
	untilAborted,
	type Watchable,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, givesTo } from "@earendil-works/pi-roam/v1/server";
import { CheckSchedule } from "@earendil-works/pi-roam/v1/server/providers";
import { OllamaCloudHttpError } from "../extensions/shared/http.ts";
import type { OllamaCloudBalance } from "../extensions/shared/usage.ts";
import { type Reading, UsageReader } from "../extensions/shared/usage-reader.ts";
import { OllamaCloudAccount } from "./account.ts";
import { OllamaCloudProvider, OllamaCloudProviderId } from "./contract.ts";
import { messages } from "./messages.ts";
import { ollamaCloudPlugin } from "./plugin.ts";
import { type Left, OllamaCloudUsage, type Trouble, UsageNow } from "./usage.ts";

/** How long usage by model is used, which Ollama brings up to date slowly. */
const USED_MS = 5 * 60_000;

/** How many logins' readers are kept: far more than anyone looks at within a minute. */
const READERS = 100;

const NOT_READ: UsageNow = {
	left: [],
	leftAt: NO_TIME,
	leftTrouble: "none",
	used: null,
	usedAt: NO_TIME,
	usedTrouble: "none",
};

/** One login's usage, shared by everyone looking at it. Server code of this plugin only: it checks no caller. */
const UsageFeed = ollamaCloudPlugin.local("usage-feed", {
	version: 1,
	params: { provider: OllamaCloudProviderId },
	members: { now: UsageNow },
});

/** Serves `OllamaCloudUsage` on `host`. */
export function serveOllamaCloudUsage(host: FacetHost<PiRoamPrincipal>): void {
	/** Each login's reader, with the token of the key it reads with; the one used longest ago first. */
	const readers = new Map<OllamaCloudProviderId, { readonly token: string; readonly reader: UsageReader }>();
	const readerOf = (provider: OllamaCloudProviderId, token: string): UsageReader => {
		const kept = readers.get(provider);
		const reader = kept?.token === token ? kept.reader : new UsageReader(USED_MS);
		readers.delete(provider);
		readers.set(provider, { token, reader });
		for (const oldest of readers.keys()) {
			if (readers.size <= READERS) break;
			readers.delete(oldest);
		}
		return reader;
	};
	host.serve(UsageFeed, ({ provider }, self) => {
		const account = self.get(OllamaCloudAccount, { provider });
		const now = self.writable<UsageNow>(NOT_READ);
		const schedule = new CheckSchedule();
		const read = async (ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
			const token = account.keyToken.value;
			const reader = readerOf(provider, token);
			// Read from the vault once for both: this login's key at `token` and no other, which the next read asks with.
			// Closing the pane meanwhile is no failure to remember.
			let found: Promise<string | undefined> | undefined;
			const key = () => {
				found ??= account.keyAt({ token }, ctx).then(
					(value) => value ?? undefined,
					(error: unknown) => {
						if (ctx.abortSignal?.aborted) return undefined;
						throw error;
					},
				);
				return found;
			};
			const [left, used] = await Promise.all([reader.balance(key), reader.usage(key)]);
			// Another key's by now, or the feed's end: the read for that key says how it is.
			if (account.keyToken.value !== token || ctx.abortSignal?.aborted === true) return;
			const signIn = account.status.value === "signInAgain";
			now.set({
				left: left.value === undefined ? [] : leftOf(left.value),
				leftAt: timeOf(left.at),
				leftTrouble: troubleOf(left, signIn),
				used: used.value === undefined ? null : { ...used.value, models: [...used.value.models] },
				usedAt: timeOf(used.at),
				usedTrouble: troubleOf(used, signIn),
			});
			schedule.dueAt(Math.min(left.nextAt, used.nextAt));
		};
		let changed = Promise.withResolvers<void>();
		self.on(account.keyToken, async () => {
			now.set(NOT_READ);
			schedule.dueIn(0);
			// The new key's read waits for no old one, which ends by itself.
			changed.resolve();
			changed = Promise.withResolvers();
		});
		self.onLive((ctx) => {
			schedule.dueIn(0);
			// Nor does the feed's end: Ollama's answer is kept for whoever looks next.
			const ended = untilAborted(ctx).catch(() => undefined);
			return schedule.run(() => Promise.race([read(ctx), changed.promise, ended]), ctx);
		});
		return { now: self.derive([now], ([value]) => value) };
	});
	host.serve(
		OllamaCloudUsage,
		({ provider }, _principal, _admitted, self) => ({ now: self.get(UsageFeed, { provider }).now }),
		{ admit: admitManager },
	);
}

/** `balance` in the order people see it. */
function leftOf({ session, weekly, monthly, purchased }: OllamaCloudBalance): Left[] {
	return [
		...(session
			? [{ kind: "percent", of: "session", left: session.percentLeft, at: timeOf(session.resetsAt) } as const]
			: []),
		...(weekly
			? [{ kind: "percent", of: "weekly", left: weekly.percentLeft, at: timeOf(weekly.resetsAt) } as const]
			: []),
		...(monthly
			? [
					{
						kind: "money",
						of: "monthly",
						left: monthly.left,
						whole: monthly.allowance,
						at: timeOf(monthly.renewsAt),
					} as const,
				]
			: []),
		...(purchased === undefined ? [] : [{ kind: "credits", of: "purchased", left: purchased } as const]),
	];
}

function timeOf(at: number | undefined): EpochMs {
	return at === undefined ? NO_TIME : epochOf(at);
}

/** Why `reading`'s newest read failed; `signIn`: the login has no usable key. */
function troubleOf({ problem }: Reading<unknown>, signIn: boolean): Trouble {
	if (problem === undefined) return "none";
	if (signIn) return "signIn";
	switch (problem instanceof OllamaCloudHttpError ? problem.status : undefined) {
		case 401:
			return "refused";
		case 403:
			return "suspended";
		case 429:
			return "limited";
		default:
			return "unreachable";
	}
}

/** One value each, so an unchanged admission re-admits nobody. */
const ADMITTED: Admission<Record<string, never>> = allow({});
const MANAGERS_ONLY: Admission<never> = deny(
	"ollama-cloud: a login's usage is for people who manage it",
	messages.message("usageManagersOnly"),
);

/** `OllamaCloudUsage`'s admission: a person with Manage on the login where they look at it, live. */
function admitManager(
	{ workspace, provider }: { readonly workspace: WorkspaceId; readonly provider: OllamaCloudProviderId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	const caller = callerOfPrincipal(principal);
	if (caller.kind !== "person") return constant(MANAGERS_ONLY);
	return self.derive([givesTo(self, workspace, caller)], ([answers]) => {
		// `provider` is the caller's text: an inherited property of the answers is no answer.
		const answer = Object.hasOwn(answers, provider) ? answers[provider] : undefined;
		return answer?.kind === OllamaCloudProvider.name && answer.ticks.includes("manage") ? ADMITTED : MANAGERS_ONLY;
	});
}
