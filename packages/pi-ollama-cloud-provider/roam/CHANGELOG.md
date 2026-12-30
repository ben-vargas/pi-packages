# Changelog

The Pi Roam plugin's changes. It shares its version with the package, whose Pi CLI extension has a [changelog of its own](https://github.com/ben-vargas/pi-packages/blob/main/packages/pi-ollama-cloud-provider/CHANGELOG.md).

## [1.2.0]

### Added

- **Ollama Cloud web search:** agents using any model can search the web and read pages through Ollama. It's off until you switch it on in the provider's own Settings (not on this page), and it uses a little of your plan.

## [1.1.0]

### Added

- **Models**, beside a session's chat: every Ollama Cloud model with its price, context size, output limit, reasoning levels and retirement date. Open it from the command menu (⌘K), or with the switch at the top of the view.
- A model that is newer than your version of the plugin gets its price from [Ollama's pricing page](https://ollama.com/pricing). Before, it had none until the next release.

### Changed

- The **Ollama Cloud usage** view is now called **Ollama Cloud**, since it shows both. It still opens on your usage.

### Fixed

- DeepSeek models are counted at Ollama's off-peak price while that applies: outside 12:00–18:00 UTC on weekdays, and all weekend. Pi showed twice the cost then.

## [1.0.0]

### Added

- Ollama Cloud as a model provider in Pi Roam: sign in with an API key, its live model list with **Refresh models**, and sign in again.
- **Ollama Cloud usage**, a view beside a session's chat: what's left of your plan, when it resets, and what you used by model.
