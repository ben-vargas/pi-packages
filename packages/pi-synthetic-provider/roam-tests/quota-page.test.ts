// The quota pane in the whole app: opened from the "+" menu and the command menu beside a session's chat, on a
// desktop and on a phone. A full page, since both menus are the app's. Runs with
// `PI_ROAM_BROWSER_TESTS=1`; `PI_ROAM_SHOTS=<folder>` with it saves screenshots.

import assert from "node:assert/strict";
import { cp, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, before, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BROWSER_SKIP, type Browser, DESKTOP, openPage, owner, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { FakeSynthetic, made, PACKAGE, type Person, piOn, quotaAnswer, row } from "./support.ts";

const KEY = "syn_page_quota";
const FIELD = "[contenteditable=true], textarea";
const PANE = "[data-synthetic-quota]";
const shows = (selector: string) => `document.querySelector("${selector}")?.checkVisibility() === true`;

let folder: string;
let plugin: string;
let synthetic: FakeSynthetic;
before(async () => {
	// As installed, without this repository's node_modules: the Pi under test lies in there.
	folder = await realpath(await mkdtemp(join(tmpdir(), "synthetic-page-")));
	plugin = join(folder, "package");
	const left = new Set(["node_modules", "roam-tests", "__tests__"]);
	await cp(PACKAGE, plugin, { recursive: true, filter: (from) => !left.has(basename(from)) });
	synthetic = new FakeSynthetic();
	synthetic.answer(KEY, () => [row("hf:a/one")]);
	synthetic.quota(KEY, () => quotaAnswer());
});
after(async () => {
	synthetic?.close();
	await rm(folder, { recursive: true, force: true });
});

/** A new page with a Synthetic login, and `fresh`: a new session of its own, its composer ready. */
async function app(viewport: typeof DESKTOP) {
	const page = await openPage({ plugins: [plugin], as: owner, viewport, colorScheme: "dark" }, context);
	const { browser } = page;
	const pi = await piOn(page.server);
	await made(pi, page.as as Person, KEY);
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

const type = (browser: Browser, text: string) => browser.call("Input.insertText", { text });
async function press(browser: Browser, key: string, code: string, vk: number, modifiers = 0) {
	for (const type of ["rawKeyDown", "keyUp"]) {
		await browser.call("Input.dispatchKeyEvent", { type, key, code, modifiers, windowsVirtualKeyCode: vk });
	}
}
async function shot(browser: Browser, name: string) {
	if (process.env.PI_ROAM_SHOTS) await browser.screenshot(`${SHOTS}/${name}.png`);
}
/** The pane shows the quota read with the login's key. */
async function opened(browser: Browser) {
	await browser.wait(shows(`${PANE} [data-synthetic-quota-limit=weekly]`));
	const said = await browser.text(PANE);
	for (const words of ["Weekly credits", "98.14% left", "2% comes back in 3h 6m", "235 of 250 left"]) {
		assert.ok(said.includes(words), `"${words}" in ${said}`);
	}
	assert.ok(!said.includes(KEY));
}
it("opens from the + menu and the command menu on a desktop", { skip: BROWSER_SKIP }, async () => {
	const { page, browser, fresh } = await app(DESKTOP);
	try {
		await fresh();
		await browser.click("button[aria-label='Add a view']");
		const item =
			"[...document.querySelectorAll('[role=menuitem]')].find((one) => one.textContent.trim() === 'Synthetic quota')";
		await browser.wait(`${item} !== undefined`);
		await browser.evaluate(`${item}.click()`);
		await opened(browser);
		await shot(browser, "quota-desktop");
		await fresh();
		await browser.click(FIELD);
		await press(browser, "k", "KeyK", 75, process.platform === "darwin" ? 4 : 2);
		await browser.wait("document.activeElement?.matches('input') === true");
		await type(browser, "open synthetic quota");
		await browser.wait(
			"document.querySelector('[role=option]')?.textContent.includes('Open Synthetic quota') === true",
		);
		await shot(browser, "quota-command-menu");
		await press(browser, "Enter", "Enter", 13);
		await opened(browser);
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(context);
	}
});

it("leads from a refused key to where the login is signed in to again", { skip: BROWSER_SKIP }, async () => {
	const { page, browser, fresh } = await app(DESKTOP);
	try {
		synthetic.quota(KEY, () => 401);
		await fresh();
		await browser.click("button[aria-label='Add a view']");
		const item = "[data-coding-add-item='benvargas.synthetic.quota']";
		await browser.settled(item);
		await browser.click(item);
		// The login lives above the session, whose own Settings of it are read-only.
		await browser.wait(shows(`${PANE} a[href*='/settings']`));
		await shot(browser, "quota-refused");
		await browser.click(`${PANE} a[href*='/settings']`);
		await browser.wait(shows("[data-synthetic-sign-in-again]"));
		assert.deepEqual(browser.errors, []);
	} finally {
		synthetic.quota(KEY, () => quotaAnswer());
		await page.close(context);
	}
});

it("opens from the + sheet on a phone", { skip: BROWSER_SKIP }, async () => {
	const { page, browser, fresh } = await app(PHONE);
	try {
		await fresh();
		await browser.click("button[aria-label='Add a view']");
		const item = "[data-coding-add-item='benvargas.synthetic.quota']";
		await browser.settled(item);
		await browser.click(item);
		await opened(browser);
		await shot(browser, "quota-phone");
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(context);
	}
});
