# @benvargas/pi-synthetic-provider

[Synthetic](https://synthetic.new) model provider for [pi](https://github.com/badlogic/pi-mono), the AI coding agent, and for Pi Roam.

This page covers the Pi CLI. For Pi Roam, see [the plugin's README](https://github.com/ben-vargas/pi-packages/tree/main/packages/pi-synthetic-provider/roam#readme).

## Features

- **Dynamic model discovery** -- models fetched live from the Synthetic API at each session start
- **OpenAI Completions API** -- reuses pi's built-in streaming, no custom implementation
- **Tool calling** -- full support via OpenAI-compatible tool use
- **Vision support** -- image input for models that support it (e.g., Kimi K3.1 Pro)
- **Reasoning support** -- extended thinking for reasoning-capable models
- **Cost tracking** -- accurate per-token pricing parsed from the API
- **Graceful degradation** -- Pi restores the last successful catalog when discovery fails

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

Use `/synthetic-models` for the [live catalog](https://dev.synthetic.new/docs/api/models), including prices, token limits and supported reasoning levels. Pi registers always-on chat models that support tools.

Pi tries these sources in order before choosing a saved default, resuming a session or applying CLI model filters.

1. **Live catalog.** The startup request is public and has a three-second deadline. Pi keeps saved pinned IDs missing from the public listing until an authenticated refresh can confirm which models your account can access. The provider refreshes at session start using your API key when available. If the provider hasn’t yet fetched a catalog with your current key, it tries again on Pi’s next network refresh, including after login.
2. **Pi’s saved catalog.** If discovery fails, times out or returns no supported models, Pi can restore the last successful catalog from its native model store (normally `~/.pi/agent/models-store.json`). The provider saves model metadata only. Failed or empty responses never replace the saved catalog.
3. **Built-in aliases.** If neither source is available, Pi can still select `syn:large:text`, `syn:small:text`, `syn:large:vision`, `syn:small:vision` and `infinite:small:vision`. Their built-in prices and token limits are estimates.

After upgrading, start Pi online once per profile to populate its store. With `pi --offline` or `PI_OFFLINE=1`, automatic discovery skips both network requests. A pinned `hf:*` model missing from the store may fail to resolve or cause Pi to select another model. Check the selected model before sending a prompt. Inference still requires connectivity.

Without a Synthetic API key, Pi’s model picker may warn that it could not refresh Synthetic. Public startup discovery and saved models still work. Configure a key to enable authenticated refreshes and inference.

### Reasoning levels

Live `reasoning_parameters.efforts` determine the available thinking levels. When Synthetic omits efforts for a pinned model, the provider can reuse the saved levels for that exact ID. Explicitly disabled reasoning and empty or unrecognized effort lists suppress `reasoning_effort`.

Synthetic can change the target of a `syn:*` or `infinite:*` alias. The provider uses a live alias’s advertised efforts or resolves them through its current target. Without a live target it omits `reasoning_effort`, even if Pi shows generic thinking levels.

## API Key Priority

When multiple sources are configured, pi checks in this order:

1. CLI runtime flag (`--api-key`)
2. Auth storage (`~/.pi/agent/auth.json`)
3. OAuth credentials (if configured)
4. Environment variable (`SYNTHETIC_API_KEY`)

## Requirements

- Pi 0.84.0 or later for native catalog persistence. CI checks the minimum version and the latest stable release.
- A Synthetic API key from [synthetic.new](https://synthetic.new)

## Notes

- On newer Synthetic accounts, `/synthetic-quota` prefers the current rolling five-hour and weekly token limits over the legacy subscription bucket, while still showing search usage when present.

## Uninstall

```bash
pi remove npm:@benvargas/pi-synthetic-provider
```

## License

MIT
