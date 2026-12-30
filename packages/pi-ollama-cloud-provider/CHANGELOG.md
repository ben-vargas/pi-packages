# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.2.0] - 2026-12-30

### Added
- **Web search and page reading**, for any model, through Ollama's web search API. They are off until you run `/ollama-cloud-web-search on`, and Pi remembers your choice. `/ollama-cloud-web-search off` turns them off again.
- The Pi Roam plugin has them too, with a switch in the provider's Settings. See [its changelog](./roam/CHANGELOG.md).

## [1.1.0] - 2026-12-30

### Added
- A model that is newer than your version of this package gets its price from [Ollama's pricing page](https://ollama.com/pricing). Before, it had none until the next release.
- `/ollama-cloud-models` shows a model's off-peak price, where it has one.
- The Pi Roam plugin shows the models' details beside a chat too. See [its changelog](./roam/CHANGELOG.md).

### Fixed
- DeepSeek models are counted at Ollama's off-peak price while that applies: outside 12:00–18:00 UTC on weekdays, and all weekend. Pi showed twice the cost then.

## [1.0.0] - 2026-12-30

### Added
- Ollama Cloud as a model provider for Pi, with a live model list, each model's own reasoning levels, output limits, prices and retirement dates.
- `/login ollama-cloud`, which checks the key as you enter it.
- `/ollama-cloud-models` and `/ollama-cloud-usage`.
- The package is also a Pi Roam plugin, in `roam/`. See [its changelog](./roam/CHANGELOG.md).
