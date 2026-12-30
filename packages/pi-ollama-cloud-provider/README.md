# @benvargas/pi-ollama-cloud-provider

Use [Ollama Cloud](https://ollama.com/cloud) models in [Pi](https://github.com/earendil-works/pi). You need an Ollama account and an API key, but no local Ollama.

## Features

- **Live model list:** every Ollama Cloud chat model that can use tools, kept up to date
- **The right details for each model:** context size, image input, output limit, price, and only the reasoning levels it really has
- **Plan usage:** what's left of your plan and when it resets, with your requests by model
- **Retirement notices** on models Ollama is about to remove
- **Clear errors** for a wrong key, a used-up plan, or a model your plan doesn't include

It needs Pi 1.12 or later.

## Install

```bash
pi install npm:@benvargas/pi-ollama-cloud-provider
```

Or try it without installing:

```bash
pi -e npm:@benvargas/pi-ollama-cloud-provider
```

**If you already have an `ollama-cloud` provider in `~/.pi/agent/models.json`,** remove it. Its models, limits and address would replace the ones from this extension. See [Moving from models.json](#moving-from-modelsjson).

## Add your API key

1. Create a key at [ollama.com/settings/keys](https://ollama.com/settings/keys).
2. In Pi, run `/login ollama-cloud` and enter it.

Pi asks Ollama once whether the key is right, then saves it in `~/.pi/agent/auth.json`. You can also set `OLLAMA_API_KEY` in your environment. A saved key is used before that one.

## Use

Run `/model` and pick an Ollama Cloud model, or choose one as you start:

```bash
pi --model ollama-cloud/glm-5.4
```

| Command | What it does |
|---|---|
| `/ollama-cloud-models` | Shows every model with its details. Press Enter to switch to one. |
| `/ollama-cloud-models refresh` | Reads the list from Ollama again first. |
| `/ollama-cloud-usage` | Shows what's left of your plan and what you used in the last 7 days. |

### Usage

What you see depends on your plan: session and weekly limits for older plans, monthly credits for newer ones, and any credits you bought. For older plans Ollama only reports requests by model, not tokens or cost.

If you're on a team, the balance is the whole team's and the usage is only yours.

Reading your usage doesn't use any of your plan. Ollama allows it 10 times a minute, for all your apps together, so Pi asks at most once a minute.

### Reasoning

Pi offers only the levels a model has. Some can't turn reasoning off, so they have no "off". Models that can only turn it on or off have "off" and "medium". Mistral Large 4 always reasons as it decides, so it has a single level.

### Long answers

Pi lets each model write as much as Ollama allows, which is about a million tokens for some. A model stuck in a loop could use a lot of your plan in one answer. To lower the limit for a model, add this to `~/.pi/agent/models.json`:

```json
{
  "providers": {
    "ollama-cloud": {
      "modelOverrides": {
        "kimi-k3.1-pro": { "maxTokens": 131072 }
      }
    }
  }
}
```

### Costs

Pi shows what your use would cost at the regular prices on [ollama.com/pricing](https://ollama.com/pricing). With a plan, that isn't what you pay. Off-peak prices aren't counted.

## How models are kept up to date

- Pi reads the list from Ollama in the background, at most every four hours, once a key is set. Starting Pi never waits for it.
- The list is public, so your key isn't sent for it.
- If reading it fails, Pi keeps the last list. The first time, it uses the list that comes with this package.
- Ollama's API doesn't give output limits or prices, so those come with each version of this package. A model that is newer than your version works right away, with an output limit of 65,536 tokens and no price.

This extension sends your key only to `https://ollama.com`, and refuses to send chat requests anywhere else if your `models.json` gives this provider another address. An `ollama-cloud` entry in `models.json` that also names another `api` is Pi's to handle, and Pi sends your key where that entry says.

## Moving from models.json

1. Make a copy of `~/.pi/agent/models.json`, then remove its `ollama-cloud` provider. If its key was `$OLLAMA_API_KEY`, that variable keeps working.
2. In `~/.pi/agent/settings.json`, remove `:cloud` from Ollama Cloud model names, such as `ollama-cloud/glm-5.3-flash:cloud`.
3. Restart Pi. An older session that used a removed name can continue with a different model, so check the model with `/model` when you open one.

## Update or remove

```bash
pi update npm:@benvargas/pi-ollama-cloud-provider
pi remove npm:@benvargas/pi-ollama-cloud-provider
```

## License

MIT
