// The Ollama Cloud kind's Make step and Settings in a page of a real browser on a real Pi: a key typed, the login made and
// refreshed, what a failed refresh says, and what a reader gets. Needs Chrome or Chromium (`CHROMIUM_BIN` names one it
// doesn't find by itself).
//
// Outside `roam/`, since the runner takes a plugin's folder for all of it and this one shares the extension's code; so the
// server is told of the plugin here, and the page is given its facet below.
// roam-test: plugins packages/pi-ollama-cloud-provider

import assert from "node:assert/strict";
import { it } from "node:test";
import type { InputOf } from "@earendil-works/pi-roam/v1";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import type { MakeProps } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { OllamaCloudProvider } from "../roam/contract.ts";
import { ollamaCloudPlugin } from "../roam/plugin.ts";
import { OllamaCloudMake } from "../roam/settings.tsx";
import ollamaCloudWeb from "../roam/web.tsx";
import { fails, lists, refuses, signsInElsewhere } from "./settings.node.ts";

type Props = MakeProps<InputOf<typeof OllamaCloudProvider>>;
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
		facets: [{ name: ollamaCloudPlugin.name, facet: ollamaCloudWeb }],
	});
	await lists(["one", "two"]);
	await refuses("ollama_wrong_key");
	let state: State | undefined;
	const onState = (next: State) => {
		state = next;
	};
	const kind = () => state?.kind;
	page.render(<OllamaCloudMake {...({ onState, blocked: false } as unknown as Props)} />);
	await waitFor(() => assert.ok(kind() === "missing"));
	await page.loaded();
	// A wrong key is refused as it is entered: the list alone would never show it.
	await typeKey(page, "[data-ollama-cloud-make]", "ollama_wrong_key");
	await page.screen.findByText(/Ollama Cloud didn't accept this API key/);
	assert.ok(kind() === "missing");
	await page.user.click(await page.screen.findByText(/Try again|Start again|Retry/));
	await typeKey(page, "[data-ollama-cloud-make]", " ollama_page_1 ");
	await waitFor(() => assert.ok(kind() === "ready"));
	assert.ok(state?.kind === "ready");
	const provider = await page.things.make({
		kind: OllamaCloudProvider.name,
		name: "Ollama Cloud",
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
	await lists(["one", "two", "three"]);
	await page.user.click(await page.screen.findByText("Refresh models"));
	await page.screen.findByText("3");
	await fails();
	await page.loaded();
	await page.user.click(await page.screen.findByText("Refresh models"));
	await page.screen.findByText("Couldn't refresh the models. Try again later.");
	const web = () => document.querySelector("[data-ollama-cloud-web-tools]");
	const isOn = () =>
		(web()?.closest("[role=switch]") ?? web()?.querySelector("[role=switch]"))?.getAttribute("aria-checked");
	assert.equal(isOn(), "false");
	await page.user.click(await page.screen.findByText("Ollama Cloud web search"));
	await waitFor(() => assert.equal(isOn(), "true"));
	// A sign-in finished elsewhere is not this login's; one started here is.
	await signsInElsewhere(page.person, "ollama_other_1");
	await page.loaded();
	assert.ok(page.screen.queryByText("3") !== null, "still its own list");
	await page.user.click(await page.screen.findByText("Sign in again"));
	await typeKey(page, "[data-ollama-cloud-sign-in-again]", "ollama_wrong_key");
	await page.screen.findByText(/Ollama Cloud didn't accept this API key/);
	await page.screen.findByText("Signed in · API key");
	assert.ok(!/ollama_(page|other|wrong)_/.test(document.body.textContent ?? ""), "a key is shown nowhere");
	// A reader sees the login, and nothing to change it with (its maker is its Admin until told otherwise).
	const party = { kind: "person", person: page.person } as const;
	const by = { kind: "manual" } as const;
	await page.setRole("viewer");
	await page.things.setRole({ workspace: page.team, thing: provider, party, role: "viewer", source: by, by });
	await waitFor(() => assert.ok(page.screen.queryByText("Refresh models") === null));
	assert.ok(page.screen.queryByText("Sign in again") === null);
	assert.equal(isOn(), "true", "a reader sees the switch, and can't turn it");
	await page.user.click(await page.screen.findByText("Ollama Cloud web search"));
	await page.loaded();
	assert.equal(isOn(), "true");
	await page.screen.findByText("Signed in · API key");
});
