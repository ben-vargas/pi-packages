# Repository Guidelines

## Project Structure & Module Organization
- This repo is an npm workspace with independent packages in `packages/*`.
- Each package follows a consistent layout:
  - `extensions/index.ts` for the pi extension entry point.
  - `__tests__/` for Vitest tests (e.g., `index.test.ts`, `helpers.test.ts`).
  - `README.md`, `package.json`, and `LICENSE` per package.
- Root-level configs live in `biome.json`, `tsconfig.json`, and `vitest.config.ts`.
- A package can also hold a Pi Roam plugin, in `roam/`. See "Pi Roam Plugins" below.

## Build, Test, and Development Commands
Run these from the repo root unless noted:
- `npm run lint` — Biome lint/format checks.
- `npm run lint:fix` — auto-fixable Biome issues.
- `npm run typecheck` — TypeScript type checking only.
- `npm run test` — Vitest test suite.
- `npm run check` — lint + typecheck.
- `npm run check:ci` — CI-friendly Biome + typecheck.

Local package testing:
- `cd packages/<package-name>`
- `pi -e .` — run the package in pi without installing.

## Pi Roam Plugins
One package can serve both the Pi CLI and Pi Roam. In its `package.json`, `pi` lists what the CLI loads and `chord.plugins` lists the plugin's folder, `roam`. Each host ignores the other's list. `packages/pi-synthetic-provider` is the example:
- `extensions/`: the Pi extension. `extensions/shared/` is the code both hosts use. It imports nothing, so it runs in either.
- `roam/`: the Pi Roam plugin, with its own `README.md` and `CHANGELOG.md`, which Pi Roam shows. The root `chord.plugins` lists it for git installs.
- `roam-tests/`: the plugin's tests, outside `roam/` because Pi Roam's page test runner takes a plugin's folder for all of it.

`npm run typecheck` and `npm run lint` cover both. Pi Roam itself needs Node 26.15.1 or newer, so with that Node also run:
- `npm run check:roam`: Pi Roam's own check of the plugin. Its warnings about `exports` and `tsconfig.json` come from sharing the package and are expected.
- `npm run test:roam`: server tests (`node:test`), in a whole Pi with a fake network.
- `npm run test:roam:page`: page tests, in Chrome or Chromium.

Rules:
- Add a plugin's `roam` folder to the root `chord.plugins` only when it is ready for people. Everyone who installed the Git source gets each listed plugin from `main` with their next update, whether or not it is on npm. Also add it to the table in `README.md`.
- Every plugin has `"default": "off"` in `roam/plugin.json`: one Git source installs them all, so people switch on what they want. Pi Roam reads the default again with each update, so changing it also changes it for everyone who left the plugin at its default.
- Keep every `@earendil-works/*` entry in `devDependencies` at the same exact version, and update them together: Pi's in the root, `@earendil-works/pi-roam` in the package with the plugin. In the root it would be downloaded by Pi 0.84's git installs. Mixed versions install several copies of Pi's schema package, and Pi Roam's tests then fail with `expected a schema`.
- `roam/plugin.json` and `package.json` carry the same version. A release adds an entry to both changelogs.
- When a change to `extensions/shared/` gives models other values or fields, raise `LIST_FORMAT` in `roam/models.ts`, so saved lists are fetched again. An optional field that older lists can do without doesn't need it.

## Coding Style & Naming Conventions
- Language: TypeScript.
- Formatting: Biome with **tabs** for indentation and `lineWidth` 120.
- File naming: tests live in `__tests__` and use `*.test.ts`.
- Package naming: `packages/pi-<name>` with npm scope `@benvargas/pi-<name>`.

## Testing Guidelines
- Framework: Vitest (see `vitest.config.ts`).
- Tests are per-package under `packages/*/__tests__/`.
- Keep unit tests focused on extension behavior and helpers; prefer fast, isolated tests.

## Commit & Pull Request Guidelines
- Commit messages generally follow Conventional Commits: `feat:`, `fix:`, `docs:`, `chore:`, `refactor:`. Older commits may use `Add …`; new commits should prefer the conventional style.
- PRs should include:
  - A short summary and the affected package(s).
  - Tests run (e.g., `npm run test`, `npm run check`).
  - Linked issues or context for behavior changes.
  - Notes on any new configuration or environment variables.

## Security & Configuration Tips
- Do not commit API keys. Use environment variables or the config file locations documented in each package README (e.g., under `~/.pi/agent/extensions/`).
- If you change defaults or CLI flags, update the package README accordingly.
- Tool schemas: avoid `Type.Unknown()` in tool parameters. It serializes to `{}`, which some inference backends reject as invalid JSON Schema. Prefer `Type.Object({}, { additionalProperties: true })`.
