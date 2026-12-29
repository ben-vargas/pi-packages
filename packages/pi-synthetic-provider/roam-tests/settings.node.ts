// The settings test's side in the test's process: Synthetic's fake, and a sign-in of another tab.

import { BACKGROUND_CONTEXT as context, type PersonId } from "@earendil-works/pi-roam/v1";
import { CredentialSignIns } from "@earendil-works/pi-roam/v1/server/auth";
import { caseServer } from "@earendil-works/pi-roam/v1/testing";
import { FLOW } from "../roam/sign-in.ts";
import { FakeSynthetic, row } from "./support.ts";

/** Synthetic for the whole process: a list is fetched in the background, also after its case. */
const synthetic = new FakeSynthetic();

/** Makes Synthetic answer key `key` with models `list`. */
export async function answers(key: string, list: string[]): Promise<void> {
	synthetic.answer(key, () => list.map((id) => row(id)));
}

/** Makes Synthetic refuse key `key`. */
export async function fails(key: string): Promise<void> {
	synthetic.answer(key, () => 503);
}

/** Finishes a sign-in of `person` with `key` elsewhere, as a Make in another tab does. */
export async function signsInElsewhere(person: PersonId, key: string): Promise<void> {
	await caseServer().host.root(async (ctx) => {
		const signIns = await ctx.get(CredentialSignIns, { person });
		await signIns.hold({ flow: FLOW, credential: { type: "api_key", key } }, ctx);
	}, context);
}
