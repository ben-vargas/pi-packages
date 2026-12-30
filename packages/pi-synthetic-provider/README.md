# @benvargas/pi-synthetic-provider

Use [Synthetic](https://synthetic.new) models in [Pi](https://github.com/earendil-works/pi) and [Pi Roam](https://pi.dev/roam). One package works in both: as an extension in the Pi CLI, and as a plugin in Pi Roam.

- [Pi CLI](#pi-cli): install, add your key, use
- [Pi Roam](#pi-roam): install, add your key, use

You install it separately in each app, and they share no settings or keys. Both need an API key from [synthetic.new](https://synthetic.new).

## Features

- **Live model list** with prices, token limits and reasoning levels
- **Tool calling**, and **image input** for models that support it
- **Reasoning levels** for models that support them
- **Works through outages**: keeps the last good model list when Synthetic's can't be fetched

| | Pi CLI | Pi Roam |
|---|---|---|
| Needs | Pi 0.84.0 or later | Pi Roam 1.12 or a later 1.x version |
| Refreshes models | At session start | Every four hours while in use, or when you choose **Refresh models** |
| Quota | `/synthetic-quota` | Beside the chat, from ⌘K or the **+** menu |

## Pi CLI

### Install

```bash
pi install npm:@benvargas/pi-synthetic-provider
```

Or try it without installing:

```bash
pi -e npm:@benvargas/pi-synthetic-provider
```

### Add your API key

In Pi, run `/login synthetic` and enter your key. Pi saves it in `~/.pi/agent/auth.json`.

You can also set an environment variable:

```bash
export SYNTHETIC_API_KEY="syn_your_key_here"
```

Or pass `--api-key` for a single run. If you use more than one, `--api-key` comes first, then the saved key, then the environment variable.

### Use

In Pi, run `/model` and pick a Synthetic model. Or choose one as you start:

```bash
pi --model synthetic/hf:moonshotai/Kimi-K3.1-Pro
```

The extension adds two commands:

- `/synthetic-models` shows every available model with its price and capabilities. Press Enter to switch to one.
- `/synthetic-quota` shows what's left of your weekly credits and hourly searches, and when more comes back. Accounts on older plans see their own limits.

### Update or remove

```bash
pi update npm:@benvargas/pi-synthetic-provider
pi remove npm:@benvargas/pi-synthetic-provider
```

See [Pi CLI details](#pi-cli-details) for how models are found when Synthetic can't be reached, and how reasoning levels work.

## Pi Roam

### Install

Since 1.6.0, Synthetic starts switched off in Pi Roam, however you install it.

**In the Mac app**, open the Plugins page, choose **Add plugin** and enter:

```text
git:github.com/ben-vargas/pi-packages@main
```

This needs Git and npm on your Mac. It installs every Pi Roam plugin in this repository. Then switch on **Synthetic**.

**To install only this plugin**, use your own npm:

```bash
npm install --prefix ~/pi-plugins --omit=peer @benvargas/pi-synthetic-provider
```

Then choose **Add plugin**, enter `~/pi-plugins/node_modules/@benvargas/pi-synthetic-provider`, and switch it on.

**If you run Pi Roam on your own Node, with npm**, it can install the package itself. The desktop apps [can't do this yet](https://github.com/earendil-works/pi/issues/13504).

```bash
pi-roam plugin install npm:@benvargas/pi-synthetic-provider
pi-roam plugin on benvargas.synthetic
```

**Are Synthetic's models gone after an update?** Version 1.6.0 turned the plugin off for everyone who had left it at its default. Switch it on again on the Plugins page: your login is kept.

### Add your API key

1. Open Settings for the place whose sessions should use Synthetic. **Global** covers every session.
2. Choose **New here**, then **Model provider**, then **Synthetic**.
3. Enter your API key and choose **Continue**, then **Make**.

Synthetic doesn't check the key when it lists models. If the first message fails, open the provider's Settings and choose **Sign in again**.

### Use

Pick a Synthetic model in any session's model picker. To see the models, refresh the list or change the key, open the provider in Settings.

To see what's left of your weekly credits and hourly searches, open **Synthetic quota** beside the chat in either of these ways:

- Press ⌘K (Ctrl+K on Windows and Linux) and choose **Open Synthetic quota**.
- Choose **+** (Add a view) next to the Chat tab, then **Synthetic quota**.

It uses the key you already saved, and updates every minute while it's open. Checking doesn't count against your limits. Only people who can manage the Synthetic provider see its quota.

Your key is encrypted in Pi's vault. It isn't shown to people or agents, and it's deleted with the provider.

### Update or remove

Pi Roam shows updates on the Plugins page. If you installed it into a folder with your own npm, run the same command with `@latest` after the package's name instead, then choose **Apply** on the Plugins page.

To remove it, delete the Synthetic provider in Settings, then open **Synthetic** on the Plugins page and remove its source. If you installed the whole repository, that removes its other plugins too, so switch off **Synthetic** instead.

More detail is in the [plugin's own README](https://github.com/ben-vargas/pi-packages/tree/main/packages/pi-synthetic-provider/roam#readme).

## Pi CLI details

### How models are found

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

## License

MIT
