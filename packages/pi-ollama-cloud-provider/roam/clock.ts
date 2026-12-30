// The time as the pane's parts follow it, to half a minute: when a limit resets, whether off-peak prices apply.

import { useSyncExternalStore } from "react";

const TICK_MS = 30_000;

/** The same value between two ticks, as a store's snapshot has to be. */
const read = () => Math.floor(Date.now() / TICK_MS) * TICK_MS;

const subscribe = (listener: () => void) => {
	const timer = setInterval(listener, TICK_MS);
	return () => clearInterval(timer);
};

/** The time now, in epoch milliseconds. */
export function useClock(): number {
	return useSyncExternalStore(subscribe, read);
}
