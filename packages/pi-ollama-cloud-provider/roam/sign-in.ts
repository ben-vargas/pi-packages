// Signing in to Ollama Cloud: the flow (one method, a typed API key, held by Auth until a make or a sign-in again adopts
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
import { OllamaCloudHttpError } from "../extensions/shared/http.ts";
import { fetchBalance } from "../extensions/shared/usage.ts";
import { OllamaCloudProvider, type OllamaCloudProviderId } from "./contract.ts";
import { messages } from "./messages.ts";

/** The kind's flow, named as the kind. */
export const FLOW = flowOf(OllamaCloudProvider);

/**
 * Ollama Cloud's sign-in flow: the key the person types, without the spaces a paste brings. It is tried once: the model
 * list is public, so a wrong key would sign in, list every model and fail at the first message. Where Ollama can't say
 * now, the key is taken: the usage pane and the first message tell.
 */
export function ollamaCloudFlow(): CredentialFlow {
	return {
		flow: FLOW,
		methods: [{ method: "api_key", label: messages.message("apiKey") }],
		// Its failures are this plugin's own words: nothing of Ollama's to keep out.
		failures: "own",
		run: async (interaction) => {
			const key = (await interaction.prompt({ type: "secret", message: "Ollama Cloud API key" })).trim();
			if (!isKey(key)) throw new Error("Enter your Ollama Cloud API key.");
			try {
				await fetchBalance(key, interaction.signal);
			} catch (error) {
				interaction.signal?.throwIfAborted();
				const status = error instanceof OllamaCloudHttpError ? error.status : undefined;
				if (status === 401) throw new Error("Ollama Cloud didn't accept this API key. Check it and try again.");
				if (status === 403) throw new Error("Ollama Cloud refused this account. See https://ollama.com/settings");
			}
			return { type: "api_key", key };
		},
	};
}

/** Whether `key` can be one: visible characters, and long enough to be told from ordinary words where an error quotes it. */
function isKey(key: unknown): key is string {
	return typeof key === "string" && /^[\x21-\x7e]{8,}$/.test(key);
}

/** The person making or signing in (`by`): a credential is a person's decision, never an agent's or a plugin's. */
export function personOf(by: { readonly kind: string; readonly person?: PersonId }): PersonId {
	if (by.kind !== "person" || by.person === undefined) {
		throw invalid("args", "ollama-cloud: a person signs in", { message: messages.message("peopleOnly") });
	}
	return by.person;
}

/** Takes `person`'s finished sign-in `attempt` and keeps its key in Secrets under `provider`; the key's token. */
export async function saveKey(
	{ person, attempt, provider }: { person: PersonId; attempt: AttemptId; provider: OllamaCloudProviderId },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<string> {
	const { token } = await saveSignInCredential(
		{ person, attempt, flow: FLOW, thing: provider, binding: "unbound" },
		(credential) => {
			// The flow made it; an attempt held by other server code is checked all the same.
			const key = (credential as { readonly key?: unknown } | null)?.key;
			if (!isKey(key)) {
				throw invalid("args", "ollama-cloud: the sign-in holds no API key", {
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
	provider: OllamaCloudProviderId,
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
				throw new Error("ollama-cloud: the stored key can't be read");
			}
		},
		context,
	);
}
