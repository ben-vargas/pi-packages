# @benvargas/pi-synthetic-provider

[Synthetic](https://synthetic.new) model provider for [pi](https://github.com/badlogic/pi-mono), the AI coding agent.

## Features

- **Dynamic model discovery** -- models fetched live from the Synthetic API at each session start
- **OpenAI Completions API** -- reuses pi's built-in streaming, no custom implementation
- **Tool calling** -- full support via OpenAI-compatible tool use
- **Vision support** -- image input for models that support it (e.g., Kimi K3.1 Pro)
- **Reasoning support** -- extended thinking for reasoning-capable models
- **Cost tracking** -- accurate per-token pricing parsed from the API
- **Graceful degradation** -- fallback model list if the API is unreachable

## Installation

```bash
pi install npm:@benvargas/pi-synthetic-provider
```

Or try without installing:

```bash
pi -e npm:@benvargas/pi-synthetic-provider
```

## Setup

### Option 1: Environment Variable

```bash
export SYNTHETIC_API_KEY="syn_your_key_here"
pi
```

### Option 2: Auth Storage (persistent)

Add to `~/.pi/agent/auth.json`:

```json
{
  "synthetic": {
    "type": "api_key",
    "key": "syn_your_key_here"
  }
}
```

### Option 3: Runtime CLI Flag

```bash
pi --model synthetic/hf:moonshotai/Kimi-K3.1-Pro --api-key syn_your_key_here
```

## Usage

```bash
# Interactive model selection
pi /model

# Direct model selection
pi --model synthetic/hf:moonshotai/Kimi-K3.1-Pro

# Or use provider + model flags separately
pi --provider synthetic --model hf:moonshotai/Kimi-K3.1-Pro
```

### Extension Command

- `/synthetic-models` -- display all available models with pricing and capabilities
- `/synthetic-quota` -- display current Synthetic API quota usage, including rolling five-hour, weekly token, and search limits when available

## Available Models

Models are fetched at startup from the [Synthetic models endpoint](https://dev.synthetic.new/docs/api/models). If the startup fetch fails, times out after three seconds, or returns no supported models, the provider falls back to the following hardcoded defaults:

Prices are $ per million tokens, current as of 2026-12-15.

| Model | ID | Reasoning | Vision | Context | Max Output | In / Out / Cache |
|-------|-----|-----------|--------|---------|------------|------------------|
| **Synthetic Large Text** | `syn:large:text` | Yes | Yes | 524K | 65K | 0.60 / 1.20 / 0.03 |
| **Synthetic Small Text** | `syn:small:text` | Yes | No | 196K | 65K | 0.10 / 0.50 / 0.02 |
| **Synthetic Large Vision** | `syn:large:vision` | Yes | Yes | 524K | 65K | 2.00 / 10.00 / 0.20 |
| **Synthetic Small Vision** | `syn:small:vision` | Yes | Yes | 1024K | 65K | 0.08 / 0.40 / 0.02 |
| **Infinite Small Vision** | `infinite:small:vision` | Yes | Yes | 524K | 65K | 0.00 / 0.00 / 0.00 |
| **Amazon Ergo** | `hf:Amazon-FMR/Ergo` | Yes | No | 524K | 65K | 1.00 / 3.00 / 0.03 |
| **GLM 5.3** | `hf:zai-org/GLM-5.3` | Yes | No | 524K | 65K | 1.40 / 4.40 / 0.26 |
| **GLM 5.3 Flash** | `hf:zai-org/GLM-5.3-Flash` | Yes | Yes | 524K | 65K | 0.15 / 0.50 / 0.04 |
| **DeepSeek V4.1 Flash 12/14** | `hf:deepseek-ai/DeepSeek-V4.1-Flash-1214` | Yes | Yes | 524K | 65K | 0.60 / 1.20 / 0.03 |
| **DeepSeek V4.1 Flash 10/17** | `hf:deepseek-ai/DeepSeek-V4.1-Flash-1017` | Yes | Yes | 524K | 65K | 0.60 / 1.20 / 0.03 |
| **GPT OSS 120B** | `hf:openai/gpt-oss-120b` | Yes | No | 131K | 65K | 0.10 / 0.10 / 0.02 |
| **Kimi K3.1 Pro** | `hf:moonshotai/Kimi-K3.1-Pro` | Yes | Yes | 524K | 65K | 2.00 / 10.00 / 0.20 |
| **Qwen 3.8 27B** | `hf:Qwen/Qwen3.8-27B` | Yes | Yes | 262K | 65K | 0.45 / 2.20 / 0.09 |
| **Inkling 2 Mini** | `hf:thinkingmachines/Inkling-2-Mini` | Yes | Yes | 1024K | 65K | 0.08 / 0.40 / 0.02 |
| **GLM 4.7 Flash** | `hf:zai-org/GLM-4.7-Flash` | Yes | No | 196K | 65K | 0.10 / 0.50 / 0.02 |

The `syn:*` ids are permalinks that Synthetic re-points as models rotate, so configs using them survive model retirements — `syn:large:text` moved from GLM 5.2 to GLM 5.3-Flash, then DeepSeek V4.1-Flash, then its 10/17 snapshot, and `syn:small:vision` moved from Qwen 3.6 to Qwen 3.8, then DeepSeek V4.1-Flash 10/17, and now Inkling 2 Mini. `syn:large:vision` moved from Kimi K3 to Kimi K3.1 Pro. `infinite:small:vision` is a zero-priced route that currently serves DeepSeek V4.1-Flash 10/17; its fallback entry, like the `syn:*` entries, emits no `reasoning_effort`. The `hf:*` ids pin a specific model and break when it is retired.

### Thinking levels

During live discovery, the extension derives each model's exact pi thinking levels from the catalog's `reasoning_parameters.efforts`. Unsupported levels are hidden instead of being mapped onto values the route does not advertise. This works for pinned `hf:*` ids and for `syn:*` / `infinite:*` aliases, so an alias automatically follows its current target's effort controls when Synthetic re-points it.

Amazon Ergo supports `low`, `medium`, `high`, `xhigh`, and `max`. The `off` and `minimal` levels are unavailable. To select it directly, run `pi --model synthetic/hf:Amazon-FMR/Ergo`.

Kimi K3.1 Pro, GLM 5.3, and GLM 5.3-Flash advertise `low`, `high`, and `max`. They always reason, so `off` is unavailable; pi sends those values unchanged as top-level `reasoning_effort`. Qwen 3.8-27B and Inkling 2 Mini similarly have no `none` and top out at `xhigh`. Both DeepSeek V4.1-Flash snapshots advertise `none`, `low`, `high`, `xhigh`, and `max`, so only `minimal` and `medium` are hidden. `/synthetic-models` shows the advertised values in the selected model details.

If the catalog request fails, pinned fallback models use hardcoded snapshots of their last advertised effort lists. Offline permalinks deliberately emit no `reasoning_effort`: without a live row there is no trustworthy way to know what an alias currently targets. Pi still displays its generic `off` through `high` levels for those fallback aliases because they declare `reasoning: true`, but the selections have no effect on the request.

An explicit non-reasoning capability list or an empty/unrecognized live effort list fails closed and emits no `reasoning_effort`. A rejected value can fail the entire request, while omission uses the server-side default.

Run `/synthetic-models` inside pi for the live catalog.

## API Key Priority

When multiple sources are configured, pi checks in this order:

1. CLI runtime flag (`--api-key`)
2. Auth storage (`~/.pi/agent/auth.json`)
3. OAuth credentials (if configured)
4. Environment variable (`SYNTHETIC_API_KEY`)

## Requirements

- Pi 0.80.6 or later. This is the first release with the `max` thinking level. Verified with Pi 0.80.6 and 1.10.0. CI checks the minimum version and the latest stable release.
- A Synthetic API key from [synthetic.new](https://synthetic.new)

## Notes

- On newer Synthetic accounts, `/synthetic-quota` prefers the current rolling five-hour and weekly token limits over the legacy subscription bucket, while still showing search usage when present.
- The provider refresh path is compatible with current pi releases that expect dynamic provider updates to go through `pi.registerProvider(...)`.

## Uninstall

```bash
pi remove npm:@benvargas/pi-synthetic-provider
```

## License

MIT
