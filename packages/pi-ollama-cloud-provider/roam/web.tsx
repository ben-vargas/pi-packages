// The Ollama Cloud kind on the page: its title and icon, its Make step, status line and Settings; the pane beside a
// session's chat with its commands; and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CloudIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { OllamaCloudProvider } from "./contract.ts";
import { OllamaCloudPane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { OllamaCloudPaneView, paneRoute } from "./pane.tsx";
import { PaneCommands, paneCommands } from "./pane-commands.tsx";
import { OllamaCloudMake, OllamaCloudSettings, OllamaCloudStatus, SETTINGS_READ, STATUS_READ } from "./settings.tsx";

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
			token: OllamaCloudPane,
			title: messages.message("title"),
			icon: CloudIcon,
			component: OllamaCloudPaneView,
			route: paneRoute,
			commands: PaneCommands,
		}),
	]);
	paneCommands(self);
	self.contribute(Translations, messages.translations);
});
