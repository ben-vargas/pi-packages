// The Ollama Cloud kind on the page: its title and icon, its Make step, status line and Settings; the usage pane beside a
// session's chat with its command; and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CloudIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { OllamaCloudProvider } from "./contract.ts";
import { UsagePane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { OllamaCloudMake, OllamaCloudSettings, OllamaCloudStatus, SETTINGS_READ, STATUS_READ } from "./settings.tsx";
import { UsagePaneCommands, usageCommands } from "./usage-commands.tsx";
import { UsagePaneView } from "./usage-pane.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, OllamaCloudProvider, {
		title: messages.message("title"),
		icon: CloudIcon,
		views: [],
		configuration: true,
		make: { component: OllamaCloudMake },
		status: { component: OllamaCloudStatus, read: STATUS_READ },
		settings: { component: OllamaCloudSettings, read: SETTINGS_READ },
	});
	self.contribute(SessionParts, [
		sidePart({
			token: UsagePane,
			title: messages.message("usage"),
			icon: CloudIcon,
			component: UsagePaneView,
			commands: UsagePaneCommands,
		}),
	]);
	usageCommands(self);
	self.contribute(Translations, messages.translations);
});
