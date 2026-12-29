// Copies the host-neutral Synthetic code from the Pi extension, its one source, into this plugin's `shared/`, byte for
// byte: `node scripts/sync-shared.mjs`. With `--check` it writes nothing and fails when the two folders differ in any
// file. Pi Roam builds a plugin from its own folder and npm publishes only that, so the code can't be imported from there.

import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = fileURLToPath(new URL("../../../packages/pi-synthetic-provider/extensions/shared/", import.meta.url));
const COPY = fileURLToPath(new URL("../shared/", import.meta.url));

/** The files below `folder`, by their path in it; none for a folder that isn't there. */
async function filesOf(folder) {
	const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch((error) => {
		if (error.code === "ENOENT") return [];
		throw error;
	});
	const paths = entries.filter((entry) => !entry.isDirectory()).map((entry) => join(entry.parentPath, entry.name));
	return new Map(await Promise.all(paths.map(async (path) => [path.slice(folder.length), await readFile(path)])));
}

const [source, copy] = await Promise.all([filesOf(SOURCE), filesOf(COPY)]);
if (source.size === 0) throw new Error(`no shared code in ${SOURCE}`);
const changed = [...source].filter(([path, bytes]) => copy.get(path)?.equals(bytes) !== true).map(([path]) => path);
const stale = [...copy.keys()].filter((path) => !source.has(path));

if (process.argv.includes("--check")) {
	for (const path of changed) console.error(`shared/${path}: missing here, or not the Pi extension's`);
	for (const path of stale) console.error(`shared/${path}: not in the Pi extension`);
	if (changed.length + stale.length > 0) {
		console.error("Edit packages/pi-synthetic-provider/extensions/shared/, then run: npm run sync");
		process.exitCode = 1;
	}
} else {
	for (const path of stale) await rm(join(COPY, path));
	for (const path of changed) {
		await mkdir(dirname(join(COPY, path)), { recursive: true });
		await writeFile(join(COPY, path), source.get(path));
	}
	console.log(`shared/: ${changed.length} copied, ${stale.length} removed`);
}
