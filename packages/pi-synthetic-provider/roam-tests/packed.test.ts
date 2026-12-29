// The package as npm publishes it: everything the plugin needs is in it, nothing of the repository's is, and a Pi loads
// it from its own folder, with no `node_modules` beside it.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { promisify } from "node:util";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { within } from "@earendil-works/pi-roam/v1/testing";
import { FakeSynthetic, made, PACKAGE, row, startPi } from "./support.ts";

const run = promisify(execFile);

it("the packed plugin loads in a Pi, makes a login and lists its models", async (t) => {
	const folder = await realpath(await mkdtemp(join(tmpdir(), "synthetic-packed-")));
	t.after(() => rm(folder, { recursive: true, force: true }));
	const { stdout } = await run("npm", ["pack", "--json", "--pack-destination", folder], { cwd: PACKAGE });
	const [packed] = JSON.parse(stdout) as [{ filename: string; files: { path: string }[] }];
	const files = packed.files.map(({ path }) => path);
	for (const path of [
		"extensions/index.ts",
		"extensions/shared/catalog.ts",
		"roam/plugin.json",
		"roam/server.ts",
		"roam/worker.ts",
		"roam/web.tsx",
		"LICENSE",
	]) {
		assert.ok(files.includes(path), `${path} is packed`);
	}
	assert.deepEqual(
		files.filter((path) => /(^|\/)(roam-tests|__tests__|node_modules)\/|(tsconfig(\.\w+)?|biome)\.json$/.test(path)),
		[],
	);
	await run("tar", ["-xzf", join(folder, packed.filename), "-C", folder]);
	const synthetic = new FakeSynthetic();
	t.after(() => synthetic.close());
	const pi = await startPi(join(folder, "package"));
	try {
		synthetic.answer("syn_packed", () => [row("hf:a/one")]);
		const mia = await pi.person("Mia");
		await pi.holding(mia, await made(pi, mia, "syn_packed"), async (ref, ctx) => {
			await until(ref.models, ({ rows }) => rows.some(({ model }) => model === "hf:a/one"), within("the list", ctx));
		});
		assert.deepEqual(pi.server.errors, []);
	} finally {
		await pi.server.close(context);
	}
});
