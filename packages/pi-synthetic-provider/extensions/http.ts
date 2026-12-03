/**
 * Shared HTTP helpers with full-operation timeout handling.
 */

export interface FetchJsonWithTimeoutOptions {
	timeoutMs?: number;
	label: string;
	formatHttpError?: (status: number, statusText: string, body: string) => string;
}

/**
 * Fetch JSON from an endpoint with a single deadline covering both the network
 * request and reading/parsing the response body (including error bodies).
 *
 * Uses `Promise.race` with an `AbortController` so timeouts remain deterministic
 * even if a stubbed or stalled fetch/body promise ignores `AbortSignal`, while
 * still honoring any caller-supplied `init.signal`.
 */
export async function fetchJsonWithTimeout<T>(
	url: string,
	init: RequestInit,
	options: FetchJsonWithTimeoutOptions,
): Promise<T> {
	const { timeoutMs, label, formatHttpError } = options;

	const run = async (signal?: AbortSignal): Promise<T> => {
		const response = await fetch(url, signal ? { ...init, signal } : init);

		if (!response.ok) {
			const errorText = typeof response.text === "function" ? await response.text() : "";
			const message = formatHttpError
				? formatHttpError(response.status, response.statusText, errorText)
				: `Failed to fetch ${label}: ${response.status} ${response.statusText}${errorText ? ` - ${errorText}` : ""}`;
			throw new Error(message);
		}

		return (await response.json()) as T;
	};

	if (timeoutMs === undefined) {
		return run();
	}

	const callerSignal = init.signal;
	if (callerSignal?.aborted) {
		const reason = callerSignal.reason ?? new DOMException("The operation was aborted.", "AbortError");
		throw reason instanceof Error ? reason : new Error(String(reason));
	}

	const controller = new AbortController();
	let timeoutId: ReturnType<typeof setTimeout> | undefined;
	let onCallerAbort: (() => void) | undefined;

	const operation = run(controller.signal);
	// Prevent an unhandled rejection if the timeout/caller abort wins and aborting rejects `operation` later.
	operation.catch(() => {});

	const raceAbort = new Promise<never>((_, reject) => {
		timeoutId = setTimeout(() => {
			controller.abort();
			reject(new Error(`Timed out fetching ${label} after ${timeoutMs}ms`));
		}, timeoutMs);

		if (callerSignal) {
			onCallerAbort = () => {
				const reason = callerSignal.reason ?? new DOMException("The operation was aborted.", "AbortError");
				controller.abort(reason);
				reject(reason instanceof Error ? reason : new Error(String(reason)));
			};
			callerSignal.addEventListener("abort", onCallerAbort, { once: true });
		}
	});

	try {
		return await Promise.race([operation, raceAbort]);
	} finally {
		if (timeoutId !== undefined) {
			clearTimeout(timeoutId);
		}
		if (callerSignal && onCallerAbort) {
			callerSignal.removeEventListener("abort", onCallerAbort);
		}
	}
}
