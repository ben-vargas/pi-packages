// The pane in the whole app, its usage and its models: opened from the "+" menu and the command menu beside a session's chat, on a desktop and
// on a phone, for each kind of plan. A full page, since both menus are the app's. Runs with `PI_ROAM_BROWSER_TESTS=1`;
// `PI_ROAM_SHOTS=<folder>` with it saves screenshots.

import assert from "node:assert/strict";
import { cp, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, before, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BROWSER_SKIP, type Browser, DESKTOP, openPage, owner, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { balance, details, FakeOllama, made, PACKAGE, type Person, piOn, used } from "./support.ts";

const FIELD = "[contenteditable=true], textarea";
const PANE = "[data-ollama-cloud-pane]";
const ITEM = "[data-coding-add-item='benvargas.ollama-cloud.usage']";
const shows = (selector: string) => `document.querySelector("${selector}")?.checkVisibility() === true`;

let folder: string;
let plugin: string;
let ollama: FakeOllama;
before(async () => {
	// As installed, without this repository's node_modules: the Pi under test lies in there. Switched on, as a person
	// would after installing it.
	folder = await realpath(await mkdtemp(join(tmpdir(), "ollama-cloud-page-")));
	plugin = join(folder, "package");
	const left = new Set(["node_modules", "roam-tests", "__tests__"]);
	await cp(PACKAGE, plugin, { recursive: true, filter: (from) => !left.has(basename(from)) });
	ollama = new FakeOllama();
});
after(async () => {
	ollama?.close();
	await rm(folder, { recursive: true, force: true });
});

/** A new page with a login of each of `keys`, and `fresh`: a new session of its own, its composer ready. */
async function app(keys: string[], viewport: typeof DESKTOP, colorScheme: "dark" | "light" = "dark") {
	const page = await openPage({ plugins: [plugin], as: owner, viewport, colorScheme }, context);
	const { browser } = page;
	const pi = await piOn(page.server);
	for (const key of keys) await made(pi, page.as as Person, key);
	const things = await page.server.host.get(Things, {}, context);
	const fresh = async () => {
		const by = { kind: "person", person: page.as.person } as const;
		const { workspace } = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: pi.pi, name: "Talk", input: {}, by },
			context,
		);
		await page.open(`/w/${pi.pi}/${workspace}?app=pi.coding.app`);
		await browser.wait(shows(FIELD));
		await browser.settled(FIELD);
		assert.equal(await browser.evaluate(shows(PANE)), false, "closed at first");
	};
	return { page, browser, fresh };
}

async function press(browser: Browser, key: string, code: string, vk: number, modifiers = 0) {
	for (const type of ["rawKeyDown", "keyUp"]) {
		await browser.call("Input.dispatchKeyEvent", { type, key, code, modifiers, windowsVirtualKeyCode: vk });
	}
}
async function shot(browser: Browser, name: string) {
	if (process.env.PI_ROAM_SHOTS) await browser.screenshot(`${SHOTS}/${name}.png`);
}
/** Opens the pane from the "+" menu, and says what it shows once `words` are there. */
async function opened(browser: Browser, words: string): Promise<string> {
	await browser.click("button[aria-label='Add a view']");
	await browser.settled(ITEM);
	await browser.click(ITEM);
	return said(browser, words);
}
async function said(browser: Browser, words: string): Promise<string> {
	await browser.wait(`document.querySelector("${PANE}")?.innerText.includes(${JSON.stringify(words)}) === true`);
	return browser.text(PANE);
}

it("shows an older plan's limits and requests by model, from both menus on a desktop", {
	skip: BROWSER_SKIP,
}, async () => {
	const key = "ollama_page_old.secret";
	ollama.balance(key, () => balance());
	ollama.usage(key, () => used(["deepseek-v4.1-flash:1017", 1205], ["glm-5.4", 3]));
	const { page, browser, fresh } = await app([key], DESKTOP);
	try {
		await fresh();
		const text = await opened(browser, "Total");
		for (const words of ["99.95% left", "Resets in 3h 6m", "40% left", "Resets in 4d 19h", "1,205", "1,208"]) {
			assert.ok(text.includes(words), `"${words}" in ${text}`);
		}
		for (const words of ["Tokens", "Cost", "Purchased", key])
			assert.ok(!text.includes(words), `no "${words}" in ${text}`);
		await shot(browser, "ollama-usage-desktop");
		await fresh();
		await command(browser, "Open Ollama Cloud usage");
		await said(browser, "Total");
		assert.equal(ollama.asked("/api/balance", key), 1, "opened twice, read once");
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(context);
	}
});

it("shows monthly and bought credits with cost and tokens, on a phone", { skip: BROWSER_SKIP }, async () => {
	const key = "ollama_page_new.secret";
	const until = new Date(Date.now() + 90.5 * 60_000).toISOString();
	ollama.balance(key, () => ({
		included: { balance_usd: 7.5, allowance_usd: 60, period: { from: until, until } },
		purchased: { balance_usd: 25 },
	}));
	const amounts = { usage_usd: 1.234, input_tokens: 2_400_000, cached_input_tokens: 9, output_tokens: 100_000 };
	ollama.usage(key, () => ({
		totals: {
			request_count: 12,
			...amounts,
			groups: [{ model: "kimi-k3.1-pro", request_count: 10, ...amounts }],
			remainder: { request_count: 2 },
		},
	}));
	const { page, browser, fresh } = await app([key], PHONE, "light");
	try {
		await fresh();
		const text = await opened(browser, "Total");
		for (const words of ["$7.50 of $60.00 left", "Renews in 1h 30m", "$25.00 left", "2.5M", "$1.23", "Other models"]) {
			assert.ok(text.includes(words), `"${words}" in ${text}`);
		}
		await shot(browser, "ollama-usage-phone");
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(context);
	}
});

/** Opens the command menu and picks the command named `title`. */
async function command(browser: Browser, title: string) {
	await browser.click(FIELD);
	await press(browser, "k", "KeyK", 75, process.platform === "darwin" ? 4 : 2);
	await browser.wait("document.activeElement?.matches('input') === true");
	await browser.call("Input.insertText", { text: title });
	await browser.wait(
		`document.querySelector('[role=option]')?.textContent.includes(${JSON.stringify(title)}) === true`,
	);
	await press(browser, "Enter", "Enter", 13);
}

/** Ollama's list and pricing page for the models' cases. */
function manyModels() {
	const vision = ["completion", "tools", "thinking", "vision"];
	ollama.models = {
		"deepseek-v4.1-flash:1214": details({ capabilities: vision }),
		"glm-5.2": details({ retirement_on: "2099-01-07T00:00:00-08:00" }),
		"mistral-large-4": details({ thinking: undefined, capabilities: vision }),
		"unpriced-model": details({ capabilities: ["completion", "tools"], thinking: undefined }),
	};
}

for (const [name, viewport, scheme] of [
	["desktop", DESKTOP, "dark"],
	["narrow", { ...DESKTOP, width: 820 }, "light"],
	["phone", PHONE, "light"],
] as const) {
	it(`shows every model with its details, on a ${name} page`, { skip: BROWSER_SKIP }, async () => {
		manyModels();
		const key = `ollama_page_models_${name}.secret`;
		const { page, browser, fresh } = await app([key], viewport, scheme);
		try {
			await fresh();
			await opened(browser, "Weekly");
			await browser.click("[data-ollama-cloud-side=models]");
			const list = await said(browser, "unpriced-model");
			for (const words of ["262K context", "Retiring", "Retires Jan 7, 2099", "not known yet", "$1.40 / $4.40"]) {
				assert.ok(list.includes(words), `"${words}" in ${list}`);
			}
			assert.ok(list.indexOf("unpriced-model") < list.indexOf("glm-5.2"), "the retiring ones last");
			await browser.click("[data-ollama-cloud-model='deepseek-v4.1-flash:1214'] button");
			const open = await said(browser, "up to");
			for (const words of [
				"262,144 tokens",
				"text and images",
				"low",
				"$0.30\u00a0in",
				"$0.15\u00a0in · $0.003\u00a0cached",
			]) {
				assert.ok(open.includes(words), `"${words}" in ${open}`);
			}
			const wide = await browser.evaluate<number>(
				`document.querySelector("[data-ollama-cloud-model] button span").getBoundingClientRect().width`,
			);
			assert.ok(wide >= 100, `a model's name has ${wide} px`);
			await browser.wait(
				`getComputedStyle(document.querySelector("[data-ollama-cloud-model] button[aria-expanded=true] svg")).transform === "matrix(0, 1, -1, 0, 0, 0)"`,
			);
			await shot(browser, `ollama-models-${name}`);
			assert.equal(
				await browser.evaluate(
					`document.querySelector("${PANE}").scrollWidth <= document.querySelector("${PANE}").clientWidth`,
				),
				true,
				"nothing to scroll sideways",
			);
			await browser.click("[data-ollama-cloud-images]");
			await browser.wait(`!document.querySelector("${PANE}").innerText.includes("glm-5.2")`);
			await browser.click(`${PANE} input[type=search]`);
			await browser.call("Input.insertText", { text: "MISTRAL" });
			await browser.wait(`document.querySelectorAll("[data-ollama-cloud-model]").length === 1`);
			await browser.call("Input.insertText", { text: "x" });
			await said(browser, "No model matches.");
			await browser.click("[data-ollama-cloud-side=usage]");
			await said(browser, "Weekly");
			assert.deepEqual(browser.errors, []);
		} finally {
			await page.close(context);
		}
	});
}

it("opens at its models from the command menu, and stays there through a reload", { skip: BROWSER_SKIP }, async () => {
	manyModels();
	const { page, browser, fresh } = await app(["ollama_page_command.secret"], DESKTOP);
	try {
		await fresh();
		await command(browser, "Open Ollama Cloud models");
		await said(browser, "unpriced-model");
		await browser.call("Page.reload", {});
		await browser.wait(`document.readyState === "complete"`);
		await said(browser, "unpriced-model");
		await command(browser, "Open Ollama Cloud usage");
		await said(browser, "Weekly");
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(context);
	}
});

it("names each of several logins over its usage, and shows one list of models", { skip: BROWSER_SKIP }, async () => {
	manyModels();
	const { page, browser, fresh } = await app(["ollama_page_a.secret", "ollama_page_b.secret"], DESKTOP);
	try {
		await fresh();
		await opened(browser, "Weekly");
		await browser.wait(`document.querySelectorAll("[data-ollama-cloud-usage-from]").length === 2`);
		await shot(browser, "ollama-usage-two-logins");
		await browser.click("[data-ollama-cloud-side=models]");
		await said(browser, "unpriced-model");
		assert.equal(await browser.evaluate(`document.querySelectorAll("[data-ollama-cloud-models]").length`), 1);
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(context);
	}
});

it("keeps names and numbers readable in the narrowest pane", { skip: BROWSER_SKIP }, async () => {
	const key = "ollama_page_narrow.secret";
	const at = new Date(Date.now() + 90.5 * 60_000).toISOString();
	ollama.balance(key, () => ({ included: { balance_usd: 7.5, allowance_usd: 60, period: { from: at, until: at } } }));
	const amounts = { usage_usd: 1234.5, input_tokens: 2_400_000, output_tokens: 100_000 };
	const groups = [{ model: "deepseek-v4.1-flash:1017", request_count: 1205, ...amounts }];
	ollama.usage(key, () => ({ totals: { request_count: 1205, ...amounts, groups } }));
	const { page, browser, fresh } = await app([key], { ...DESKTOP, width: 820 });
	try {
		await fresh();
		await opened(browser, "Total");
		await shot(browser, "ollama-usage-narrow");
		const wide = await browser.evaluate<number>(
			`document.querySelector("${PANE} tbody th").getBoundingClientRect().width`,
		);
		assert.ok(wide >= 100, `a model's name has ${wide} px`);
		// Nothing has to be scrolled sideways, the table included.
		assert.equal(
			await browser.evaluate(
				`[document.querySelector("${PANE}"), document.querySelector("${PANE} table").parentElement].every((one) => one.scrollWidth <= one.clientWidth)`,
			),
			true,
		);
	} finally {
		await page.close(context);
	}
});

it("says under its own heading that usage by model can't be read", { skip: BROWSER_SKIP }, async () => {
	const key = "ollama_page_half.secret";
	ollama.balance(key, () => balance());
	ollama.usage(key, () => 503);
	const { page, browser, fresh } = await app([key], DESKTOP);
	try {
		await fresh();
		const text = await opened(browser, "Couldn't read this");
		assert.ok(text.indexOf("Your usage, last 7 days") < text.indexOf("Couldn't read this"), text);
		assert.ok(text.includes("99.95% left"));
	} finally {
		await page.close(context);
	}
});

it("leads from a refused key to where the login is signed in to again", { skip: BROWSER_SKIP }, async () => {
	const key = "ollama_page_refused.secret";
	ollama.balance(key, () => 401);
	ollama.usage(key, () => 401);
	const { page, browser, fresh } = await app([key], DESKTOP);
	try {
		await fresh();
		const text = await opened(browser, "didn't accept this login's API key");
		assert.equal(text.split("didn't accept").length, 2, "said once");
		await shot(browser, "ollama-usage-refused");
		// The login lives above the session, whose own Settings of it are read-only.
		await browser.click(`${PANE} a[href*='/settings']`);
		await browser.wait(shows("[data-ollama-cloud-sign-in-again]"));
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(context);
	}
});
