// Who may see something of a login beside its kind's own members (`OllamaCloudUsage`, `OllamaCloudModels`): a person whom
// the login gives a tick where they look at it, live.

import {
	type Admission,
	type AdmitSelf,
	allow,
	constant,
	type PiRoamPrincipal,
	type Watchable,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, givesTo } from "@earendil-works/pi-roam/v1/server";
import { OllamaCloudProvider, type OllamaCloudProviderId } from "./contract.ts";

type Address = { readonly workspace: WorkspaceId; readonly provider: OllamaCloudProviderId };

/** One value, so an unchanged admission re-admits nobody. */
const ADMITTED: Admission<Record<string, never>> = allow({});

/** Admits people with `tick` on the login; the others get `denied`. */
export function admitWith(tick: "read" | "manage", denied: Admission<never>) {
	return (
		{ workspace, provider }: Address,
		principal: PiRoamPrincipal,
		self: AdmitSelf,
	): Watchable<Admission<Record<string, never>>> => {
		const caller = callerOfPrincipal(principal);
		if (caller.kind !== "person") return constant(denied);
		return self.derive([givesTo(self, workspace, caller)], ([answers]) => {
			// `provider` is the caller's text: an inherited property of the answers is no answer.
			const answer = Object.hasOwn(answers, provider) ? answers[provider] : undefined;
			return answer?.kind === OllamaCloudProvider.name && answer.ticks.includes(tick) ? ADMITTED : denied;
		});
	};
}
