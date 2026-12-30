// The Synthetic kind on the page: its title and icon, its Make step, status line and Settings;
// the quota pane beside a session's chat with its commands; and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { NeurologyIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { SyntheticProvider } from "./contract.ts";
import { QuotaPane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { QuotaPaneCommands, quotaCommands } from "./quota-commands.tsx";
import { QuotaPaneView } from "./quota-pane.tsx";
import { SETTINGS_READ, STATUS_READ, SyntheticMake, SyntheticSettings, SyntheticStatus } from "./settings.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, SyntheticProvider, {
		title: messages.message("title"),
		icon: NeurologyIcon,
		views: [],
		configuration: true,
		make: { component: SyntheticMake },
		status: { component: SyntheticStatus, read: STATUS_READ },
		settings: { component: SyntheticSettings, read: SETTINGS_READ },
	});
	self.contribute(SessionParts, [
		sidePart({
			token: QuotaPane,
			title: messages.message("quota"),
			icon: NeurologyIcon,
			component: QuotaPaneView,
			commands: QuotaPaneCommands,
		}),
	]);
	quotaCommands(self);
	self.contribute(Translations, messages.translations);
});
