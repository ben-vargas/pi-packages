// The Synthetic kind's Make step and Settings in a page of a real browser on a real Pi: a key typed, the login made and
// refreshed, what a failed refresh says, and what a reader gets. Needs Chrome or Chromium (`CHROMIUM_BIN` names one it
// doesn't find by itself).
//
// Outside `roam/`, since the runner takes a plugin's folder for all of it and this one shares the extension's code; so the
// server is told of the plugin here, and the page is given its facet below.
// roam-test: plugins packages/pi-synthetic-provider

import assert from "node:assert/strict";
import { it } from "node:test";
import type { InputOf } from "@earendil-works/pi-roam/v1";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import type { MakeProps } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { SyntheticProvider } from "../roam/contract.ts";
import { syntheticPlugin } from "../roam/plugin.ts";
import { SyntheticMake } from "../roam/settings.tsx";
import syntheticWeb from "../roam/web.tsx";
import { answers, fails, signsInElsewhere } from "./settings.node.ts";

type Props = MakeProps<InputOf<typeof SyntheticProvider>>;
type State = Parameters<Props["onState"]>[0];

/** Types `key` into the sign-in form below `form` and sends it. */
async function typeKey(page: ComponentPage, form: string, key: string): Promise<void> {
	const field = await waitFor(() => {
		const found = document.querySelector<HTMLInputElement>(`${form} input`);
		assert.ok(found !== null);
		return found;
	});
	await page.user.type(field, key);
	await page.user.keyboard("{Enter}");
}

it("signs in with a typed key, then shows the login's models, refreshes them and says when it can't", async () => {
	const page = await componentPage({
		as: "admin",
		expectErrors: "a refresh fails on purpose",
		facets: [{ name: syntheticPlugin.name, facet: syntheticWeb }],
	});
	await answers("syn_page_1", ["hf:a/one", "hf:b/two"]);
	let state: State | undefined;
	const onState = (next: State) => {
		state = next;
	};
	page.render(<SyntheticMake {...({ onState, blocked: false } as unknown as Props)} />);
	await waitFor(() => assert.equal(state?.kind, "missing"));
	await page.loaded();
	await typeKey(page, "[data-synthetic-make]", " syn_page_1 ");
	await waitFor(() => assert.equal(state?.kind, "ready"));
	assert.ok(state?.kind === "ready");
	const provider = await page.things.make({
		kind: SyntheticProvider.name,
		name: "Synthetic",
		workspace: page.team,
		input: state.input,
		by: { kind: "person", person: page.person },
	});
	page.show(provider);
	await page.screen.findByText("Signed in · API key");
	await waitFor(() => {
		const row = document.querySelector("[data-providers-models-refreshed]");
		assert.match(row?.getAttribute("data-providers-models-refreshed") ?? "no row", /^\d+$/);
	});
	await page.screen.findByText("2");
	await answers("syn_page_1", ["hf:a/one", "hf:b/two", "hf:c/three"]);
	await page.user.click(await page.screen.findByText("Refresh models"));
	await page.screen.findByText("3");
	await fails("syn_page_1");
	await page.loaded();
	await page.user.click(await page.screen.findByText("Refresh models"));
	await page.screen.findByText("Couldn't refresh the models. Try again later.");
	// A sign-in finished elsewhere is not this login's; one started here is.
	await answers("syn_other_1", ["hf:d/one"]);
	await signsInElsewhere(page.person, "syn_other_1");
	await page.loaded();
	assert.ok(page.screen.queryByText("3") !== null, "still its own list");
	await answers("syn_page_2", ["hf:e/one", "hf:e/two", "hf:e/three", "hf:e/four"]);
	await page.user.click(await page.screen.findByText("Sign in again"));
	await typeKey(page, "[data-synthetic-sign-in-again]", "syn_page_2");
	await page.screen.findByText("4");
	assert.ok(!/syn_(page|other)_/.test(document.body.textContent ?? ""), "a key is shown nowhere");
	// A reader sees the login, and nothing to change it with (its maker is its Admin until told otherwise).
	const party = { kind: "person", person: page.person } as const;
	const by = { kind: "manual" } as const;
	await page.setRole("viewer");
	await page.things.setRole({ workspace: page.team, thing: provider, party, role: "viewer", source: by, by });
	await waitFor(() => assert.ok(page.screen.queryByText("Refresh models") === null));
	assert.ok(page.screen.queryByText("Sign in again") === null);
	await page.screen.findByText("Signed in · API key");
});
