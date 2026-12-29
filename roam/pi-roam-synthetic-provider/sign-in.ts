// Signing in to Synthetic: the flow (one method, a typed API key, held by Auth until a make or a sign-in again adopts
// it), and the stored key read back for one request.

import {
	type Context,
	type Ctx,
	invalid,
	type PersonId,
	type PiRoamPrincipal,
	type Reference,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import { type CredentialFlow, saveSignInCredential } from "@earendil-works/pi-roam/v1/server/auth";
import { type Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { SyntheticProvider, type SyntheticProviderId } from "./contract.ts";
import { messages } from "./messages.ts";

/** The kind's flow, named as the kind. */
export const FLOW = flowOf(SyntheticProvider);

/** Synthetic's sign-in flow: the key the person types, without the spaces a paste brings. */
export function syntheticFlow(): CredentialFlow {
	return {
		flow: FLOW,
		methods: [{ method: "api_key", label: messages.message("apiKey") }],
		// Its failures are this plugin's own words: nothing of Synthetic's to keep out.
		failures: "own",
		run: async (interaction) => {
			const key = (await interaction.prompt({ type: "secret", message: "Synthetic API key" })).trim();
			if (!isKey(key)) throw new Error("Enter your Synthetic API key.");
			return { type: "api_key", key };
		},
	};
}

/**
 * Whether `key` can be one: a bearer token's characters (RFC 6750), so quotes pasted with it are refused, and long enough
 * to be told from ordinary words where an error quotes it (`requests.ts`).
 */
function isKey(key: unknown): key is string {
	return typeof key === "string" && /^[\w.~+/=-]{8,}$/.test(key);
}

/** The person making or signing in (`by`): a credential is a person's decision, never an agent's or a plugin's. */
export function personOf(by: { readonly kind: string; readonly person?: PersonId }): PersonId {
	if (by.kind !== "person" || by.person === undefined) {
		throw invalid("args", "synthetic: a person signs in", { message: messages.message("peopleOnly") });
	}
	return by.person;
}

/** Takes `person`'s finished sign-in `attempt` and keeps its key in Secrets under `provider`; the key's token. */
export async function saveKey(
	{ person, attempt, provider }: { person: PersonId; attempt: AttemptId; provider: SyntheticProviderId },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<string> {
	const { token } = await saveSignInCredential(
		{ person, attempt, flow: FLOW, thing: provider, binding: "unbound" },
		(credential) => {
			// The flow made it; an attempt held by other server code is checked all the same.
			const key = (credential as { readonly key?: unknown } | null)?.key;
			if (!isKey(key)) {
				throw invalid("args", "synthetic: the sign-in holds no API key", {
					message: messages.message("keyNeeded"),
				});
			}
			return { value: { type: "api_key", key }, metadata: null };
		},
		ctx,
	);
	return token;
}

/** `provider`'s key at `token`, for one request; it is never kept. */
export function readKey(
	secrets: Reference<typeof Secrets>,
	provider: SyntheticProviderId,
	token: string,
	context: Context,
): Promise<string> {
	return withSecret(
		secrets,
		{ thing: provider, token },
		(bytes) => {
			try {
				// Authenticated bytes only `saveKey` wrote.
				return (JSON.parse(new TextDecoder().decode(bytes)) as { readonly key: string }).key;
			} catch {
				// JSON's own error quotes what it read.
				throw new Error("synthetic: the stored key can't be read");
			}
		},
		context,
	);
}
