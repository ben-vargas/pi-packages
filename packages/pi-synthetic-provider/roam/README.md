# Synthetic

[Synthetic](https://synthetic.new) as a model provider in Pi Roam: sign in with an API key and use its models in any session, from a live list you can refresh.

This is the Pi Roam half of [`@benvargas/pi-synthetic-provider`](https://github.com/ben-vargas/pi-packages/tree/main/packages/pi-synthetic-provider). The same package is also an extension for the Pi CLI. Each is installed in its own app, and they share no settings or keys.

## Install

It needs Pi Roam 1.12 or a later 1.x version. The way to install it depends on how you run Pi Roam: the desktop apps can't install `npm:` sources yet ([earendil-works/pi#13504](https://github.com/earendil-works/pi/issues/13504)).

**It starts switched off.** After installing it any of these ways, switch on **Synthetic** on the Plugins page.

If its models are gone after updating to 1.6.0, switch it on there too: that version turned it off for everyone who had left it at its default. Your login is kept.

### Mac app

On the Plugins page, choose **Add plugin** and enter:

```text
git:github.com/ben-vargas/pi-packages@main
```

Your Mac needs Git and npm installed. This installs every Pi Roam plugin in the repository, including ones added by later updates, and Pi Roam may offer an update when something other than this plugin changed. Each starts switched off. To get only this plugin, install it from npm as below.

### Any app, from npm

Install the package with your own npm, then add its folder:

```sh
npm install --prefix ~/pi-plugins --omit=peer @benvargas/pi-synthetic-provider
```

On the Plugins page, choose **Add plugin** and enter `~/pi-plugins/node_modules/@benvargas/pi-synthetic-provider`. `--omit=peer` keeps npm from downloading a second copy of Pi Roam.

To update, run the same command with `@latest` after the package's name, then choose **Apply** on the Plugins page.

### Pi Roam on your own Node

If you run Pi Roam with a Node that includes npm, it installs the package itself. The second command switches it on:

```sh
pi-roam plugin install npm:@benvargas/pi-synthetic-provider
pi-roam plugin on benvargas.synthetic
```

## Use

1. Open the Settings of the place whose sessions should use Synthetic. Global covers every session.
2. Choose **New here**, then **Model provider**, then **Synthetic**.
3. Enter your Synthetic API key, choose **Continue**, then **Make**.
4. Choose a Synthetic model in any session's model picker there.

The provider's Settings show its models and when they were last refreshed. Its Admin (you, if you made it) can also refresh them, sign in again with another key, and change the prompt cache settings where a model has them.

If you added Synthetic as a compatible endpoint before, make this provider first, switch your sessions to it, then delete the endpoint.

## Models

- The list is Synthetic's own: always-on chat models that take tools, with their prices, limits and reasoning levels.
- Pi fetches it when you sign in, then every four hours while a page or session is using the provider, and when you choose **Refresh models**.
- A failed refresh keeps the last good list and is tried again after 15 minutes.
- Until the first list arrives, the `syn:` and `infinite:` aliases are offered with estimated prices and limits.

## Quota

**Synthetic quota** opens beside a session's chat and shows what's left of your weekly credits and hourly searches, and when more comes back. Accounts on older plans see their own limits. Open it in either of these ways:

- Press ⌘K (Ctrl+K on Windows and Linux) and choose **Open Synthetic quota**.
- Choose **+** (Add a view) next to the Chat tab, then **Synthetic quota**.

Pi's server reads it with the key you already saved, when you open the view, every minute while it shows, and when you choose Refresh. Checking doesn't count against your limits. Only people who can manage the login (its Admin) see its quota. Synthetic doesn't report usage resets or cost per model there, so those stay on its website.

## Good to know

- **Synthetic doesn't check a key when it lists models.** A mistyped key signs in and lists models, then fails on the first message. Use **Sign in again** to correct it.
- **Your key** is encrypted in Pi's vault and deleted with the provider. The server hands it to a session's worker for each request. It's never shown to people or in what agents read.
- **Signing in again** drops the old key and its model list, then fetches the new key's.

## Develop

See [AGENTS.md](https://github.com/ben-vargas/pi-packages/blob/main/AGENTS.md#pi-roam-plugins) in the repository. To try a change in your own Pi, add the `packages/pi-synthetic-provider` folder of your clone as a plugin source, then choose **Apply** after each edit.

## License

MIT
