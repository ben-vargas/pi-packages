/**
 * Reads a login's balance and usage no more often than Ollama allows: 10 times a minute each, for all of a person's keys
 * and apps together. Everyone who asks meanwhile gets the last answer, also after closing and opening a view again.
 */

import { OllamaCloudHttpError } from "./http.ts";
import { fetchBalance, fetchUsage, type OllamaCloudBalance, type OllamaCloudUsage } from "./usage.ts";

/** How long an answer is used, and how soon a failed read is tried again. */
const WAIT_MS = 60_000;

/** The last good answer (`at`: when it came, epoch milliseconds), and why the newest read failed, if it did. */
export interface Reading<T> {
	readonly value: T | undefined;
	readonly at: number | undefined;
	readonly problem: unknown;
	/** When Ollama may be asked again. */
	readonly nextAt: number;
}

/** Where a read gets the key from; `undefined`: whoever asked is gone, and nothing is read. */
export type KeySource = () => string | undefined | Promise<string | undefined>;

/** One answer of Ollama's. */
class Reader<T> {
	readonly #read: (key: string) => Promise<T>;
	readonly #waitMs: number;
	#last: Reading<T> = { value: undefined, at: undefined, problem: undefined, nextAt: 0 };
	#reading: Promise<Reading<T>> | undefined;

	constructor(read: (key: string) => Promise<T>, waitMs: number) {
		this.#read = read;
		this.#waitMs = waitMs;
	}

	/**
	 * The answer now: read again once its wait is over, else the last one. Never throws. A read is everyone's who asks
	 * meanwhile, so none of them can end it: it ends by itself in time.
	 */
	get(key: KeySource): Promise<Reading<T>> {
		if (this.#reading !== undefined) return this.#reading;
		if (Date.now() < this.#last.nextAt) return Promise.resolve(this.#last);
		this.#reading = this.#next(key).finally(() => {
			this.#reading = undefined;
		});
		return this.#reading;
	}

	async #next(key: KeySource): Promise<Reading<T>> {
		try {
			const found = await key();
			// Ollama wasn't asked, so nothing has to wait.
			if (found === undefined) return this.#last;
			const value = await this.#read(found);
			const at = Date.now();
			this.#last = { value, at, problem: undefined, nextAt: at + this.#waitMs };
		} catch (problem) {
			const asked = problem instanceof OllamaCloudHttpError ? (problem.retryAfter ?? 0) * 1000 : 0;
			this.#last = { ...this.#last, problem, nextAt: Date.now() + Math.max(WAIT_MS, asked) };
		}
		return this.#last;
	}
}

/**
 * What one account has left and used. The key is asked for at each read and never kept. A login with another key needs a
 * reader of its own: accounts never mix.
 */
export class UsageReader {
	readonly #balance = new Reader<OllamaCloudBalance>((key) => fetchBalance(key), WAIT_MS);
	readonly #usage: Reader<OllamaCloudUsage>;

	/** `usageWaitMs`: how long usage by model is used, which Ollama brings up to date more slowly than the balance. */
	constructor(usageWaitMs = WAIT_MS) {
		this.#usage = new Reader((key) => fetchUsage(key), usageWaitMs);
	}

	balance(key: KeySource): Promise<Reading<OllamaCloudBalance>> {
		return this.#balance.get(key);
	}

	usage(key: KeySource): Promise<Reading<OllamaCloudUsage>> {
		return this.#usage.get(key);
	}
}
