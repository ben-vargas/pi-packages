# Ollama Cloud

[Ollama Cloud](https://ollama.com/cloud) as a model provider in Pi Roam: sign in with an API key and use its models in any session, from a live list. You don't need Ollama on your own computer.

This is the Pi Roam half of [`@benvargas/pi-ollama-cloud-provider`](https://github.com/ben-vargas/pi-packages/tree/main/packages/pi-ollama-cloud-provider). The same package is also an extension for the Pi CLI. Each is installed in its own app, and they share no settings or keys.

## Install

It needs Pi Roam 1.12 or a later 1.x version. The way to install it depends on how you run Pi Roam: the desktop apps can't install `npm:` sources yet ([earendil-works/pi#13504](https://github.com/earendil-works/pi/issues/13504)).

**It starts switched off.** After installing it any of these ways, switch on **Ollama Cloud** on the Plugins page.

### Mac app

On the Plugins page, choose **Add plugin** and enter:

```text
git:github.com/ben-vargas/pi-packages@main
```

Your Mac needs Git and npm installed. This installs every Pi Roam plugin in the repository. Switch on the ones you want.

### Any app, from npm

Install the package with your own npm, then add its folder:

```sh
npm install --prefix ~/pi-plugins --omit=peer @benvargas/pi-ollama-cloud-provider
```

On the Plugins page, choose **Add plugin** and enter `~/pi-plugins/node_modules/@benvargas/pi-ollama-cloud-provider`. `--omit=peer` keeps npm from downloading a second copy of Pi Roam.

To update, run the same command with `@latest` after the package's name, then choose **Apply** on the Plugins page.

### Pi Roam on your own Node

If you run Pi Roam with a Node that includes npm, it installs the package itself. The second command switches it on:

```sh
pi-roam plugin install npm:@benvargas/pi-ollama-cloud-provider
pi-roam plugin on benvargas.ollama-cloud
```

## Use

1. Create an API key at [ollama.com/settings/keys](https://ollama.com/settings/keys).
2. In Pi Roam, open the Settings of the place whose sessions should use Ollama Cloud. Global covers every session.
3. Choose **New here**, then **Model provider**, then **Ollama Cloud**.
4. Enter your API key, choose **Continue**, then **Make**.
5. Choose an Ollama Cloud model in any session's model picker there.

Pi asks Ollama once whether the key is right, as you enter it. If Ollama can't answer at that moment, Pi keeps the key, and your first message or **Usage** in the Ollama Cloud view shows whether it works.

If you added Ollama Cloud as a compatible endpoint before, make this provider first, switch your sessions to it, then delete the endpoint.

## The Ollama Cloud view

It opens beside a session's chat, and has two sides, **Usage** and **Models**. Open it in either of these ways:

- Press ⌘K (Ctrl+K on Windows and Linux) and choose **Open Ollama Cloud usage** or **Open Ollama Cloud models**.
- Choose **+** (Add a view) next to the Chat tab, then **Ollama Cloud**.

### Usage

It shows what your plan has: session and weekly limits for older plans, monthly credits for newer ones, and credits you bought. Below that is what you used in the last 7 days, by model. For older plans Ollama only reports requests, not tokens or cost.

- **It updates by itself while it's open:** what's left every minute, and usage by model every five. Ollama allows only 10 reads a minute for all your apps together, so there is no Refresh button.
- **On a team,** the balance is the whole team's and the usage is only yours.
- **Only people who can manage the login** (its Admin) can see it. Reading it doesn't use any of your plan.

### Models

Every model has a row with its price now. Click it for its context size, output limit, image input, reasoning levels, and regular and off-peak price. You can search, or show only models that read images. Everyone who can see the provider can see its models.

## Web search

Agents can search the web and read web pages, PDFs included, through Ollama. This works with any model, not only Ollama's.

**It's off until you turn it on:**

1. Open the Settings of the place where you added the provider, such as Global.
2. Choose **Ollama Cloud** there. This is your provider, not the plugin's entry on the Plugins page.
3. Switch on **Ollama Cloud web search**.

Only people who can manage the provider can change it. It applies to every session the provider applies to.

- Each search or page uses a little of the account's plan.
- What agents search for, and the addresses of the pages they read, go to Ollama. It reads the pages from its own servers, so it can't reach pages on your network or behind a login.
- Web pages can try to trick an agent into doing something you didn't ask for. Agents are told to treat them as information only, but that isn't a guarantee.
- A search gives the start of each result, and long pages come in parts, so they don't fill up a conversation.
- If several logins with web search on apply to a session, its agents use the nearest one.

## The model list

- The list is Ollama's own: every Ollama Cloud chat model that can use tools, with its context size, image input and exact reasoning levels.
- Pi reads it when you sign in, then every four hours while a page or session is using the provider, and when you choose **Refresh models** in the provider's Settings.
- A failed refresh keeps the last good list and is tried again after 15 minutes.
- A model Ollama is about to remove says so in its name, such as "glm-5.2 (retires Jan 7)".
- Prices and output limits aren't in Ollama's API, so they come with each version of the plugin. A model newer than your version works right away. Pi looks up its price on Ollama's pricing page, and limits its answers to 65,536 tokens until you update the plugin.

## Good to know

- **Long answers:** each model may write as much as Ollama allows, which is about a million tokens for some. A model stuck in a loop could use a lot of your plan in one answer, so stop it if you see one.
- **Costs** are what your use would come to at the prices on [ollama.com/pricing](https://ollama.com/pricing), off-peak ones included. Pi's own model lists show the regular price; **Models** shows both. With a plan, that isn't what you pay.
- **Your key** is encrypted in Pi's vault and deleted with the provider. The server hands it to a session's worker for each request. It goes only to `https://ollama.com`, and is never shown to people or in what agents read.

## Develop

See [AGENTS.md](https://github.com/ben-vargas/pi-packages/blob/main/AGENTS.md#pi-roam-plugins) in the repository. To try a change in your own Pi, add the `packages/pi-ollama-cloud-provider` folder of your clone as a plugin source, then choose **Apply** after each edit.

## License

MIT
