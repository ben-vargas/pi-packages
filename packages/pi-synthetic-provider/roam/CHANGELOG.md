# Changelog

The Pi Roam plugin's changes. It shares its version with the package, whose Pi CLI extension has a [changelog of its own](https://github.com/ben-vargas/pi-packages/blob/main/packages/pi-synthetic-provider/CHANGELOG.md).

## [1.6.0]

### Changed

- **Synthetic now starts switched off.** If you left it at its default, this update turns it off and its models are missing. Switch on **Synthetic** on the Plugins page: your login and settings are kept. If you had set the switch yourself, your choice stays.

## [1.5.0]

### Added

- **Synthetic quota**, a view beside a session's chat: what's left of your weekly credits and hourly searches, and when more comes back. Open it from the command menu (⌘K) or the **+** menu. It reads the quota with the login's saved key, only while it's open, and only for people who can manage the login.

## [1.4.0]

### Added

- Synthetic as a model provider in Pi Roam: sign in with an API key, its live model list with **Refresh models**, sign in again, and prompt cache settings. It was briefly published as `@benvargas/pi-roam-synthetic-provider` 0.1.0 and 0.1.1.
