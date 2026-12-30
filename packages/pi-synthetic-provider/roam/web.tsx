// The Synthetic kind on the page: its title and icon, its Make step, status line and Settings, and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { NeurologyIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { SyntheticProvider } from "./contract.ts";
import { messages } from "./messages.ts";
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
	self.contribute(Translations, messages.translations);
});
