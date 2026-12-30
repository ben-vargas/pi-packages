// Open Ollama Cloud usage and Open Ollama Cloud models in the command menu: each opens the pane at its side. The pane's
// entry in the session's "+" menu opens it where it was.

import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { CloudIcon, type Command, command, useCommand } from "@earendil-works/pi-roam/v1/web";
import type { SideCommandsProps } from "@earendil-works/pi-roam/v1/web/transcript";
import type { PaneSide } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { ollamaCloudPlugin } from "./plugin.ts";

const OpenUsage: Command = {
	id: ollamaCloudPlugin.id("open-usage"),
	title: messages.message("openUsage"),
	icon: CloudIcon,
};
const OpenModels: Command = {
	id: ollamaCloudPlugin.id("open-models"),
	title: messages.message("openModels"),
	icon: CloudIcon,
};

/** Declares the commands. */
export function paneCommands(self: FacetSelf): void {
	command(self, OpenUsage);
	command(self, OpenModels);
}

/** Their handlers, where a session's area is to open the pane in. */
export function PaneCommands({ open }: SideCommandsProps<PaneSide>) {
	useCommand(OpenUsage, () => open("usage"));
	useCommand(OpenModels, () => open("models"));
	return null;
}
