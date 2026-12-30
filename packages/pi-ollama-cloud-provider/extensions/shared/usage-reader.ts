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

/** One answer of Ollama's, read with one key. */
class Reader<T> {
	readonly #read: (signal: AbortSignal | undefined) => Promise<T>;
	readonly #waitMs: number;
	#last: Reading<T> = { value: undefined, at: undefined, problem: undefined, nextAt: 0 };
	#reading: Promise<Reading<T>> | undefined;

	constructor(read: (signal: AbortSignal | undefined) => Promise<T>, waitMs: number) {
		this.#read = read;
		this.#waitMs = waitMs;
	}

	/** The answer now: read again once its wait is over, else the last one. Never throws. */
	get(signal?: AbortSignal): Promise<Reading<T>> {
		if (this.#reading !== undefined) return this.#reading;
		if (Date.now() < this.#last.nextAt) return Promise.resolve(this.#last);
		this.#reading = this.#next(signal).finally(() => {
			this.#reading = undefined;
		});
		return this.#reading;
	}

	async #next(signal: AbortSignal | undefined): Promise<Reading<T>> {
		try {
			const value = await this.#read(signal);
			const at = Date.now();
			this.#last = { value, at, problem: undefined, nextAt: at + this.#waitMs };
		} catch (problem) {
			// Nobody was refused: whoever asks next may ask at once.
			if (signal?.aborted) return this.#last;
			const asked = problem instanceof OllamaCloudHttpError ? (problem.retryAfter ?? 0) * 1000 : 0;
			this.#last = { ...this.#last, problem, nextAt: Date.now() + Math.max(WAIT_MS, asked) };
		}
		return this.#last;
	}
}

/** What one key's account has left and used. Another key gets a reader of its own: accounts never mix. */
export class UsageReader {
	readonly #balance: Reader<OllamaCloudBalance>;
	readonly #usage: Reader<OllamaCloudUsage>;

	/** `usageWaitMs`: how long usage by model is used, which Ollama brings up to date more slowly than the balance. */
	constructor(key: string, usageWaitMs = WAIT_MS) {
		this.#balance = new Reader((signal) => fetchBalance(key, signal), WAIT_MS);
		this.#usage = new Reader((signal) => fetchUsage(key, signal), usageWaitMs);
	}

	balance(signal?: AbortSignal): Promise<Reading<OllamaCloudBalance>> {
		return this.#balance.get(signal);
	}

	usage(signal?: AbortSignal): Promise<Reading<OllamaCloudUsage>> {
		return this.#usage.get(signal);
	}
}
