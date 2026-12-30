// The settings test's side in the test's process: Ollama Cloud's fake, and a sign-in of another tab.

import { BACKGROUND_CONTEXT as context, type PersonId } from "@earendil-works/pi-roam/v1";
import { CredentialSignIns } from "@earendil-works/pi-roam/v1/server/auth";
import { caseServer } from "@earendil-works/pi-roam/v1/testing";
import { FLOW } from "../roam/sign-in.ts";
import { details, FakeOllama } from "./support.ts";

/** Ollama Cloud for the whole process: a list is fetched in the background, also after its case. */
const ollama = new FakeOllama();

/** Has Ollama list `models`. */
export async function lists(models: string[]): Promise<void> {
	ollama.list = undefined;
	ollama.models = Object.fromEntries(models.map((id) => [id, details()]));
}

/** Has Ollama refuse the list. */
export async function fails(): Promise<void> {
	ollama.list = () => 503;
}

/** Has Ollama refuse `key`. */
export async function refuses(key: string): Promise<void> {
	ollama.balance(key, () => 401);
}

/** Finishes a sign-in of `person` with `key` elsewhere, as a Make in another tab does. */
export async function signsInElsewhere(person: PersonId, key: string): Promise<void> {
	await caseServer().host.root(async (ctx) => {
		const signIns = await ctx.get(CredentialSignIns, { person });
		await signIns.hold({ flow: FLOW, credential: { type: "api_key", key } }, ctx);
	}, context);
}
