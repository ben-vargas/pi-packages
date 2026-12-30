# @benvargas/pi-ollama-cloud-provider

Use [Ollama Cloud](https://ollama.com/cloud) models in [Pi](https://github.com/earendil-works/pi) and [Pi Roam](https://pi.dev/roam). One package works in both: as an extension in the Pi CLI, and as a plugin in Pi Roam.

- [Pi CLI](#pi-cli): install, add your key, use
- [Pi Roam](#pi-roam): install, add your key, use

You install it separately in each app, and they share no settings or keys. Both need an Ollama account and an API key from [ollama.com/settings/keys](https://ollama.com/settings/keys), but no local Ollama.

## Features

- **Live model list:** every Ollama Cloud chat model that can use tools, kept up to date
- **The right details for each model:** context size, image input, output limit, price, and only the reasoning levels it really has
- **Plan usage:** what's left of your plan and when it resets, with your requests by model
- **Web search and page reading** for any model, not only Ollama's. Off until you turn it on
- **Retirement notices** on models Ollama is about to remove
- **Clear errors** for a wrong key, a used-up plan, or a model your plan doesn't include

| | Pi CLI | Pi Roam |
|---|---|---|
| Needs | Pi 1.12 or later | Pi Roam 1.12 or a later 1.x version |
| Refreshes models | In the background, at most every four hours, or with `/ollama-cloud-models refresh` | Every four hours while in use, or when you choose **Refresh models** |
| Usage | `/ollama-cloud-usage` | Beside the chat, from ⌘K or the **+** menu |
| Model details | `/ollama-cloud-models` | The same view, under **Models** |
| Web search | `/ollama-cloud-web-search on` | A switch in the provider's Settings |

## Pi CLI

### Install

```bash
pi install npm:@benvargas/pi-ollama-cloud-provider
```

Or try it without installing:

```bash
pi -e npm:@benvargas/pi-ollama-cloud-provider
```

**If you already have an `ollama-cloud` provider in `~/.pi/agent/models.json`,** remove it. Its models, limits and address would replace the ones from this extension. See [Moving from models.json](#moving-from-modelsjson).

### Add your API key

In Pi, run `/login ollama-cloud` and enter your key. Pi asks Ollama once whether it's right, then saves it in `~/.pi/agent/auth.json`.

You can also set `OLLAMA_API_KEY` in your environment. A saved key is used before that one.

### Use

Run `/model` and pick an Ollama Cloud model, or choose one as you start:

```bash
pi --model ollama-cloud/glm-5.4
```

| Command | What it does |
|---|---|
| `/ollama-cloud-models` | Shows every model with its details. Press Enter to switch to one. |
| `/ollama-cloud-models refresh` | Reads the list from Ollama again first. |
| `/ollama-cloud-usage` | Shows what's left of your plan and what you used in the last 7 days. |
| `/ollama-cloud-web-search on` | Lets every model search the web and read pages. Pi remembers this until you use `off`. |

### Update or remove

```bash
pi update npm:@benvargas/pi-ollama-cloud-provider
pi remove npm:@benvargas/pi-ollama-cloud-provider
```

## Pi Roam

### Install

Ollama Cloud starts switched off in Pi Roam, however you install it.

**In the Mac app**, open the Plugins page, choose **Add plugin** and enter:

```text
git:github.com/ben-vargas/pi-packages@main
```

This needs Git and npm on your Mac. It installs every Pi Roam plugin in this repository. Then switch on **Ollama Cloud**.

**To install only this plugin**, use your own npm:

```bash
npm install --prefix ~/pi-plugins --omit=peer @benvargas/pi-ollama-cloud-provider
```

Then choose **Add plugin**, enter `~/pi-plugins/node_modules/@benvargas/pi-ollama-cloud-provider`, and switch it on.

**If you run Pi Roam on your own Node, with npm**, it can install the package itself. The desktop apps [can't do this yet](https://github.com/earendil-works/pi/issues/13504).

```bash
pi-roam plugin install npm:@benvargas/pi-ollama-cloud-provider
pi-roam plugin on benvargas.ollama-cloud
```

### Add your API key

1. Open Settings for the place whose sessions should use Ollama Cloud. **Global** covers every session.
2. Choose **New here**, then **Model provider**, then **Ollama Cloud**.
3. Enter your API key and choose **Continue**, then **Make**. Pi asks Ollama once whether the key is right.

### Use

Pick an Ollama Cloud model in any session's model picker. To refresh the list or change the key, open the provider in Settings.

The **Ollama Cloud** view beside the chat has two sides:

- **Usage:** what's left of your plan and what you used. It uses the key you already saved, and updates by itself while it's open. Only people who can manage the Ollama Cloud provider see it.
- **Models:** every model with its price. Click one for its context size, output limit, reasoning levels and off-peak price. You can search, or show only models that read images.

Open it in either of these ways:

- Press ⌘K (Ctrl+K on Windows and Linux) and choose **Open Ollama Cloud usage** or **Open Ollama Cloud models**.
- Choose **+** (Add a view) next to the Chat tab, then **Ollama Cloud**.

To let agents search the web, open the Settings of the place where you added the provider, such as **Global**, choose **Ollama Cloud** there, and switch on **Ollama Cloud web search**. The Plugins page doesn't have this switch: it belongs to your provider, not to the plugin. See [Web search](#web-search).

Your key is encrypted in Pi's vault. It isn't shown to people or agents, and it's deleted with the provider.

### Update or remove

Pi Roam shows updates on the Plugins page. If you installed it into a folder with your own npm, run the same command with `@latest` after the package's name instead, then choose **Apply** on the Plugins page.

To remove it, delete the Ollama Cloud provider in Settings, then open **Ollama Cloud** on the Plugins page and remove its source. If you installed the whole repository, that removes its other plugins too, so switch off **Ollama Cloud** instead.

More detail is in the [plugin's own README](https://github.com/ben-vargas/pi-packages/tree/main/packages/pi-ollama-cloud-provider/roam#readme).

## Good to know

### Usage

What you see depends on your plan: session and weekly limits for older plans, monthly credits for newer ones, and any credits you bought. For older plans Ollama only reports requests by model, not tokens or cost.

If you're on a team, the balance is the whole team's and the usage is only yours.

Reading your usage doesn't use any of your plan. Ollama allows it 10 times a minute, for all your apps together, so Pi asks at most once a minute.

### Web search

Ollama's API can also search the web and read web pages, PDFs included. This package can give both to the model you're using, whether it's Ollama's or not.

- **It's off until you turn it on.** While it's off, models don't know about it and it costs nothing.
- **It uses your Ollama plan,** but only a little for each search or page.
- **What the model searches for goes to Ollama,** as do the addresses of the pages it reads. The model decides what to search for by itself, whichever provider it's from. Ollama reads the pages from its own servers, so it can't reach pages on your network or behind a login.
- **Web pages can try to trick a model** into doing something you didn't ask for. The model is told to treat them as information only, but that isn't a guarantee, so take care where it can also run commands.
- **Long results are shortened.** A search gives the start of each result, and long pages come in parts, so they don't fill up the conversation.

**In the Pi CLI,** `/ollama-cloud-web-search on` or `off` gives the model the tools `ollama_web_search` and `ollama_web_read`, or takes them away. Your choice is saved in `~/.pi/agent/extensions/pi-ollama-cloud-provider.json`. You can also create or edit that file yourself:

```json
{
  "webSearch": true
}
```

Pi reads it when it starts, or when you run `/reload`, so sessions already open elsewhere keep what they had. Without the file, web search is off.

**In Pi Roam,** the switch applies wherever the provider does. Only people who can manage the provider can change it. The file above has no effect there.

### Reasoning

Pi offers only the levels a model has. Some can't turn reasoning off, so they have no "off". Models that can only turn it on or off have "off" and "medium". Mistral Large 4 always reasons as it decides, so it has a single level.

### Long answers

Pi lets each model write as much as Ollama allows, which is about a million tokens for some. A model stuck in a loop could use a lot of your plan in one answer. In the Pi CLI, you can lower the limit for a model. Add this to `~/.pi/agent/models.json`:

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

Pi Roam has no such setting, so stop an answer that goes on for too long.

### Costs

Pi shows what your use would cost at the prices on [ollama.com/pricing](https://ollama.com/pricing). With a plan, that isn't what you pay.

DeepSeek models cost half as much outside 12:00–18:00 UTC on weekdays, and all weekend. Pi counts each answer at the price that applies when it starts. `/ollama-cloud-models` in the Pi CLI and **Models** in Pi Roam show both prices. Pi's own model lists show the regular one.

### How models are kept up to date

- Pi reads the list from Ollama in the background, at most every four hours, once a key is set. Nothing waits for it.
- The list is public, so your key isn't sent for it.
- If reading it fails, Pi keeps the last list. The first time, it uses the list that comes with this package.
- Ollama's API doesn't give prices or output limits, so those come with each version of this package. A model that is newer than your version works right away. Pi looks up its price on Ollama's pricing page, and limits its answers to 65,536 tokens until you update this package. If the page can't be read, the model has no price for now.

## Pi CLI details

### Where your key goes

This extension sends your key only to `https://ollama.com`, and refuses to send chat requests anywhere else if your `models.json` gives this provider another address. An `ollama-cloud` entry in `models.json` that also names another `api` is Pi's to handle, and Pi sends your key where that entry says.

### Moving from models.json

1. Make a copy of `~/.pi/agent/models.json`, then remove its `ollama-cloud` provider. If its key was `$OLLAMA_API_KEY`, that variable keeps working.
2. In `~/.pi/agent/settings.json`, remove `:cloud` from Ollama Cloud model names, such as `ollama-cloud/glm-5.3-flash:cloud`.
3. Restart Pi. An older session that used a removed name can continue with a different model, so check the model with `/model` when you open one.

## License

MIT
