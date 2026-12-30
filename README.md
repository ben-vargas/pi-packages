# pi-packages

These are packages for [Pi](https://github.com/earendil-works/pi) and plugins for [Pi Roam](https://pi.dev/roam), built for my personal use and shared with the community in case it helps others.

Pi packages can include extensions, skills, prompt templates, and themes. See the [Pi packages docs](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/packages.md) for details. One package can also hold a Pi Roam plugin: see [Pi Roam](#pi-roam) for the ones that do and how to install them.

## Packages

| Package | Type | Description |
|---------|------|-------------|
| [@benvargas/pi-synthetic-provider](./packages/pi-synthetic-provider/) | Extension, Pi Roam plugin | [Synthetic](https://synthetic.new) model provider with live discovery and a persistent catalog |
| [@benvargas/pi-ollama-cloud-provider](./packages/pi-ollama-cloud-provider/) | Extension, Pi Roam plugin | [Ollama Cloud](https://ollama.com/cloud) model provider with a live model list, exact reasoning levels, prices, plan usage and optional web search |
| [@benvargas/pi-antigravity-image-gen](./packages/pi-antigravity-image-gen/) | Extension | Antigravity image generation (Gemini 3 Pro, inline rendering) |
| [@benvargas/pi-exa-mcp](./packages/pi-exa-mcp/) | Extension | **Deprecated**, use Pi's built-in MCP support. Exa MCP tools — web search + code context |
| [@benvargas/pi-firecrawl](./packages/pi-firecrawl/) | Extension | **Deprecated**, use Pi's built-in MCP support. Firecrawl tools — scrape, map, search |
| [@benvargas/pi-themes](./packages/pi-themes/) | Themes | Theme collection with GitHub, Orng, and monochrome light/dark palettes |
| [@benvargas/pi-ancestor-discovery](./packages/pi-ancestor-discovery/) | Extension | Ancestor discovery for skills, prompts, themes |
| [@benvargas/pi-cut-stack](./packages/pi-cut-stack/) | Extension | Cut-stack editor shortcuts |
| [@benvargas/pi-openai-fast](./packages/pi-openai-fast/) | Extension | `/fast` toggle for OpenAI priority service tier on supported GPT-5.4 models |
| [@benvargas/pi-openai-verbosity](./packages/pi-openai-verbosity/) | Extension | Config-backed OpenAI Codex text verbosity rewrites |
| [@benvargas/pi-claude-code-use](./packages/pi-claude-code-use/) | Extension | **Unmaintained**, no longer tested. Anthropic/Claude OAuth compatibility patching |
| [@benvargas/pi-model-sort](./packages/pi-model-sort/) | Extension | Last-usage sorting for the `/model` picker and scoped cycling; fresh starts on the most recently used model |

Each package has its own README with setup instructions, usage, and configuration details.

`pi-exa-mcp` and `pi-firecrawl` are deprecated: Pi 0.99.0 added built-in MCP support, which connects to Exa's and Firecrawl's MCP servers directly. Installing this repository from git (`pi install git:github.com/ben-vargas/pi-packages`) no longer loads them, so after `pi update --extensions` their tools are gone from existing git installs. Each package's README explains how to move to Pi's MCP support. Both remain installable from npm.

`pi-claude-code-use` is unmaintained: I can no longer test it, because I'm unwilling to use my account in third-party harnesses, especially against the terms of Anthropic's Cyber Verification Program (CVP). Installing this repository from git no longer loads it, so after `pi update --extensions` it is gone from existing git installs. It remains installable from npm at 3.0.1, with no assurance that it still works.

Security notes and dependency audit status are tracked in `SECURITY.md`.

## Pi Roam

These packages also work in Pi Roam, where they install as plugins:

| Package | In Pi Roam |
|---------|------------|
| [@benvargas/pi-synthetic-provider](./packages/pi-synthetic-provider/roam/) | [Synthetic](https://synthetic.new) as a model provider, with a live, refreshable model list and your quota beside the chat |
| [@benvargas/pi-ollama-cloud-provider](./packages/pi-ollama-cloud-provider/roam/) | [Ollama Cloud](https://ollama.com/cloud) as a model provider, with a live, refreshable model list, your plan's usage and the models' details beside the chat, and optional web search for agents |

**They all start switched off.** After installing, switch on the ones you want on the Plugins page.

**Are Synthetic's models gone after an update?** Synthetic used to start switched on. Version 1.6.0 turned it off for everyone who had left it at its default. Switch it on again on the Plugins page: your login is kept.

### Install all of them

In the Pi Roam Mac app, choose **Add plugin** on the Plugins page and enter:

```text
git:github.com/ben-vargas/pi-packages@main
```

This needs Git and npm on your Mac. It installs every plugin in the table, and an update can add new ones, also switched off. Pi Roam doesn't load a plugin that is off, and what you switch on or off yourself stays that way through updates.

### Install just one

Pi Roam can't install part of a Git repository, and its desktop apps can't install `npm:` sources yet ([earendil-works/pi#13504](https://github.com/earendil-works/pi/issues/13504)). Until they can, install the package with your own npm:

```bash
npm install --prefix ~/pi-plugins --omit=peer @benvargas/<package-name>
```

Then choose **Add plugin**, enter its folder, `~/pi-plugins/node_modules/@benvargas/<package-name>`, and switch it on. Each package's Pi Roam README covers updating it and other ways to install.

## Pi CLI: Install All

Install every package in this repo with a single command:

```bash
pi install git:github.com/ben-vargas/pi-packages
```

Or try without installing:

```bash
pi -e git:github.com/ben-vargas/pi-packages
```

## Pi CLI: Install One Package

Install a single package via npm:

```bash
pi install npm:@benvargas/<package-name>
```

The commands for each package:

<details>
<summary>Install commands by package</summary>

```bash
pi install npm:@benvargas/pi-synthetic-provider
pi install npm:@benvargas/pi-ollama-cloud-provider
pi install npm:@benvargas/pi-antigravity-image-gen
pi install npm:@benvargas/pi-themes
pi install npm:@benvargas/pi-ancestor-discovery
pi install npm:@benvargas/pi-cut-stack
pi install npm:@benvargas/pi-openai-fast
pi install npm:@benvargas/pi-openai-verbosity
pi install npm:@benvargas/pi-model-sort
```

</details>

## Pi CLI: Uninstall

If installed via git:

```bash
pi remove git:github.com/ben-vargas/pi-packages
```

If installed individually via npm:

```bash
pi remove npm:@benvargas/<package-name>
```

<details>
<summary>Uninstall commands by package</summary>

```bash
pi remove npm:@benvargas/pi-synthetic-provider
pi remove npm:@benvargas/pi-ollama-cloud-provider
pi remove npm:@benvargas/pi-antigravity-image-gen
pi remove npm:@benvargas/pi-exa-mcp
pi remove npm:@benvargas/pi-firecrawl
pi remove npm:@benvargas/pi-themes
pi remove npm:@benvargas/pi-ancestor-discovery
pi remove npm:@benvargas/pi-cut-stack
pi remove npm:@benvargas/pi-openai-fast
pi remove npm:@benvargas/pi-openai-verbosity
pi remove npm:@benvargas/pi-claude-code-use
pi remove npm:@benvargas/pi-model-sort
```

</details>

## Contributing

Each package under `packages/` is independent with its own `package.json`. A package's Pi Roam plugin is in its `roam/` folder; see [AGENTS.md](./AGENTS.md#pi-roam-plugins). There is no shared build system — each package is self-contained.

### Testing locally

```bash
cd packages/<package-name>
pi -e .
```

## License

MIT
