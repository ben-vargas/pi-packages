// When and how a login's model list is fetched (`Refresher`, one per account): at once without a list, every four hours
// after one, a quarter of an hour after a failure, and at a person's Refresh. One fetch at a time. A fetch belongs to the
// key it started with: a sign-in again or the account's end aborts it, and what it still brings is never saved.
//
// It keeps no state of the login: the account saves what a fetch brought and when a failed one is tried again, so the
// last good list stays and neither letting go of the login nor a restart shortens the wait.
//
// Why a fetch failed goes to the log and to whoever asked, so it is always this file's own words: an answer (a status
// text, a body that is no JSON) may quote the key.

import { type Context, reportError } from "@earendil-works/pi-roam/v1";
import { CheckSchedule } from "@earendil-works/pi-roam/v1/server/providers";
import {
	fetchSyntheticCatalog,
	type SyntheticModelConfig,
	toSyntheticModelConfigs,
} from "../extensions/shared/catalog.ts";

/** How long a list is used before it is fetched again. */
const REFRESH_MS = 4 * 60 * 60 * 1000;

/** How soon a fetch that failed is tried again. */
const RETRY_MS = 15 * 60 * 1000;

/** How long Synthetic has to answer. */
const FETCH_MS = 30_000;

/** The login as the refresher follows it; its times are epoch milliseconds, 0 for none. */
export type Followed = {
	/** Its key's token (`""`: no usable key). */
	readonly token: string;
	readonly models: readonly SyntheticModelConfig[];
	/** When the list was fetched. */
	readonly checkedAt: number;
	/** When a failed fetch is tried again. */
	readonly retryAt: number;
};

/** What a refresher needs of its account. Its work runs under the account's life, never a caller's. */
export type RefresherSource = {
	/** The key at `token`; `undefined` once the login has another, or can't read this one. */
	key(token: string): Promise<string | undefined>;
	/** Saves `models` while the login still has the key at `token`; whether it did. */
	save(token: string, models: readonly SyntheticModelConfig[]): Promise<boolean>;
	/** Saves that the fetch with the key at `token` failed and is tried again at `retryAt`, while the login has it. */
	failed(token: string, retryAt: number): Promise<void>;
};

/** What a fetch came to: saved, failed (why, in this file's words), or overtaken (another key, no key, the end). */
export type Outcome =
	| { readonly kind: "saved" }
	| { readonly kind: "failed"; readonly reason: string }
	| { readonly kind: "overtaken" };

const SAVED: Outcome = { kind: "saved" };
const OVERTAKEN: Outcome = { kind: "overtaken" };

/** Fetches one login's model list: see the file's head. */
export class Refresher {
	readonly #source: RefresherSource;
	readonly #schedule = new CheckSchedule();
	#followed: Followed = { token: "", models: [], checkedAt: 0, retryAt: 0 };
	// Aborted when the followed key changes or the account ends.
	#runs = new AbortController();
	#ended = false;
	// The fetch under way, or the last one: the next starts after it.
	#line: Promise<unknown> = Promise.resolve();

	constructor(source: RefresherSource) {
		this.#source = source;
	}

	/** Follows the login as it is now. */
	follow(now: Followed): void {
		if (now.token !== this.#followed.token) {
			this.#runs.abort();
			this.#runs = new AbortController();
			if (this.#ended) this.#runs.abort();
		}
		this.#followed = now;
		this.#schedule.dueAt(dueAt(now));
	}

	/** Stops every fetch, now and to come, once `ended` aborts: one left hanging must not hold the account's end. */
	endsWith(ended: AbortSignal): void {
		const end = () => {
			this.#ended = true;
			this.#runs.abort();
		};
		if (ended.aborted) end();
		else ended.addEventListener("abort", end, { once: true });
	}

	/** Fetches whenever a fetch is due, until `ctx` ends; failures are reported under `name`. */
	run(name: string, ctx: Context): Promise<void> {
		return this.#schedule.run(async (context) => {
			const outcome = await this.refresh();
			if (outcome.kind === "failed") {
				reportError(`synthetic: ${name}'s models were not refreshed`, outcome.reason, context);
			}
		}, ctx);
	}

	/** Fetches the list now, after a fetch under way; what it came to. */
	refresh(): Promise<Outcome> {
		const run = this.#line.then(() => this.#fetch());
		this.#line = run;
		return run;
	}

	/** One fetch for the key followed now; it never throws. */
	async #fetch(): Promise<Outcome> {
		const { token, models: previous } = this.#followed;
		const stopped = this.#runs.signal;
		// Nothing to fetch with: not due again until the login changes.
		if (token === "" || stopped.aborted) {
			this.#schedule.dueAt(Number.POSITIVE_INFINITY);
			return OVERTAKEN;
		}
		const outcome = await this.#attempt(token, previous, stopped);
		// Another key, or the end: the schedule is the next `follow`'s.
		if (stopped.aborted) return OVERTAKEN;
		// The account follows what was saved a moment later; until then the schedule must not run this again.
		this.#schedule.dueIn(outcome.kind === "saved" ? REFRESH_MS : RETRY_MS);
		if (outcome.kind === "failed") {
			// A failed write costs the wait across a restart only.
			await this.#source.failed(token, Date.now() + RETRY_MS).catch(() => undefined);
		}
		return outcome;
	}

	/** Fetches the list with the key at `token` and saves it, unless `stopped` ends it first. */
	async #attempt(token: string, previous: Followed["models"], stopped: AbortSignal): Promise<Outcome> {
		let key: string | undefined;
		try {
			key = await this.#source.key(token);
		} catch {
			return failed("its key couldn't be read");
		}
		if (key === undefined) return OVERTAKEN;
		let status: number | undefined;
		let models: SyntheticModelConfig[];
		const started = performance.now();
		try {
			const rows = await fetchSyntheticCatalog(key, {
				timeoutMs: FETCH_MS,
				signal: stopped,
				formatHttpError: (answered) => {
					status = answered;
					return "refused";
				},
			});
			models = toSyntheticModelConfigs(rows, previous);
		} catch {
			if (status !== undefined) return failed(`Synthetic answered with HTTP status ${status}`);
			// A timer may fire a little early.
			if (performance.now() - started >= FETCH_MS - 100) return failed(`no answer within ${FETCH_MS / 1000} s`);
			return failed("Synthetic couldn't be reached, or its answer couldn't be read");
		}
		if (models.length === 0) return failed("Synthetic listed no model Pi can use");
		// A list is kept and shown to people: one that quotes the key is no list.
		if (JSON.stringify(models).includes(key)) return failed("Synthetic listed a model that quotes the key");
		if (stopped.aborted) return OVERTAKEN;
		try {
			return (await this.#source.save(token, models)) ? SAVED : OVERTAKEN;
		} catch {
			return failed("its list couldn't be saved");
		}
	}
}

/** When the next fetch of `login` is due. */
function dueAt({ token, checkedAt, retryAt }: Followed): number {
	if (token === "") return Number.POSITIVE_INFINITY;
	if (retryAt > 0) return retryAt;
	return checkedAt === 0 ? 0 : checkedAt + REFRESH_MS;
}

function failed(reason: string): Outcome {
	return { kind: "failed", reason };
}
