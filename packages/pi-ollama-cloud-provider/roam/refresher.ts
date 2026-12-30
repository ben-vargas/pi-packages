// When and how a login's model list is fetched (`Refresher`, one per account): at once without a list, every four hours
// after one, a quarter of an hour after a failure, and at a person's Refresh, which joins a fetch under way. The list is
// public: a fetch never has the key, and is the same for every key, so a sign-in again changes nothing here.
//
// It keeps no state of the login: the account saves what a fetch brought and when a failed one is tried again, so the
// last good list stays and neither letting go of the login nor a restart shortens the wait.

import { type Context, reportError } from "@earendil-works/pi-roam/v1";
import { CheckSchedule } from "@earendil-works/pi-roam/v1/server/providers";
import { fetchLiveModels, type LiveModel } from "../extensions/shared/catalog.ts";

/** How long a list is used before it is fetched again. */
const REFRESH_MS = 4 * 60 * 60 * 1000;

/** How soon a fetch that failed is tried again. */
const RETRY_MS = 15 * 60 * 1000;

/** How long Ollama has for the whole list. */
const FETCH_MS = 25_000;

/** The login as the refresher follows it; its times are epoch milliseconds, 0 for none. */
export type Followed = {
	/** Whether it has a usable key: without one nothing is fetched. */
	readonly signedIn: boolean;
	readonly models: readonly LiveModel[];
	/** When the list was fetched. */
	readonly checkedAt: number;
	/** When a failed fetch is tried again. */
	readonly retryAt: number;
};

/** What a refresher needs of its account. Its work runs under the account's life, never a caller's. */
export type RefresherSource = {
	save(models: readonly LiveModel[]): Promise<void>;
	/** Saves that a fetch failed and is tried again at `retryAt`. */
	failed(retryAt: number): Promise<void>;
};

/** What a fetch came to: saved, failed (why), or ended with the account or its key. */
export type Outcome =
	| { readonly kind: "saved" }
	| { readonly kind: "failed"; readonly reason: string }
	| { readonly kind: "ended" };

/** Fetches one login's model list: see the file's head. */
export class Refresher {
	readonly #source: RefresherSource;
	readonly #schedule = new CheckSchedule();
	readonly #ended = new AbortController();
	#followed: Followed = { signedIn: false, models: [], checkedAt: 0, retryAt: 0 };
	#fetching: Promise<Outcome> | undefined;

	constructor(source: RefresherSource) {
		this.#source = source;
	}

	/** Follows the login as it is now. */
	follow(now: Followed): void {
		this.#followed = now;
		this.#schedule.dueAt(dueAt(now));
	}

	/** Stops every fetch, now and to come, once `ended` aborts: one left hanging must not hold the account's end. */
	endsWith(ended: AbortSignal): void {
		if (ended.aborted) this.#ended.abort();
		else ended.addEventListener("abort", () => this.#ended.abort(), { once: true });
	}

	/** Fetches whenever a fetch is due, until `ctx` ends; failures are reported under `name`. */
	run(name: string, ctx: Context): Promise<void> {
		return this.#schedule.run(async (context) => {
			const outcome = await this.refresh();
			if (outcome.kind === "failed") {
				reportError(`ollama-cloud: ${name}'s models were not refreshed`, outcome.reason, context);
			}
		}, ctx);
	}

	/** Fetches the list now, or joins the fetch under way; what it came to. It never throws. */
	refresh(): Promise<Outcome> {
		if (this.#fetching !== undefined) return this.#fetching;
		const fetching = this.#fetch().finally(() => {
			if (this.#fetching === fetching) this.#fetching = undefined;
		});
		this.#fetching = fetching;
		return fetching;
	}

	async #fetch(): Promise<Outcome> {
		const ended = this.#ended.signal;
		if (!this.#followed.signedIn || ended.aborted) {
			// Not due again until the login changes.
			this.#schedule.dueAt(Number.POSITIVE_INFINITY);
			return { kind: "ended" };
		}
		const outcome = await this.#attempt(ended);
		if (ended.aborted) return { kind: "ended" };
		// The account follows what was saved a moment later; until then the schedule must not run this again.
		this.#schedule.dueIn(outcome.kind === "saved" ? REFRESH_MS : RETRY_MS);
		// A failed write costs the wait across a restart only.
		if (outcome.kind === "failed") await this.#source.failed(Date.now() + RETRY_MS).catch(() => undefined);
		return outcome;
	}

	async #attempt(ended: AbortSignal): Promise<Outcome> {
		const deadline = AbortSignal.timeout(FETCH_MS);
		let models: LiveModel[];
		try {
			models = await fetchLiveModels(AbortSignal.any([ended, deadline]), this.#followed.models);
		} catch (error) {
			if (deadline.aborted) return { kind: "failed", reason: `no answer within ${FETCH_MS / 1000} s` };
			// The shared code's own words: never Ollama's text.
			return { kind: "failed", reason: error instanceof Error ? error.message : "the list couldn't be read" };
		}
		if (ended.aborted) return { kind: "ended" };
		// It has what Ollama said: whoever asks from here on wants what Ollama says now.
		this.#fetching = undefined;
		try {
			await this.#source.save(models);
			return { kind: "saved" };
		} catch {
			return { kind: "failed", reason: "its list couldn't be saved" };
		}
	}
}

/** When the next fetch of `login` is due. */
function dueAt({ signedIn, checkedAt, retryAt }: Followed): number {
	if (!signedIn) return Number.POSITIVE_INFINITY;
	if (retryAt > 0) return retryAt;
	return checkedAt === 0 ? 0 : checkedAt + REFRESH_MS;
}
