// Open Ollama Cloud usage in the command menu: the way to the usage pane beside its entry in the session's "+" menu.

import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { CloudIcon, type Command, command, useCommand } from "@earendil-works/pi-roam/v1/web";
import type { SideCommandsProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";
import { ollamaCloudPlugin } from "./plugin.ts";

const OpenUsage: Command = {
	id: ollamaCloudPlugin.id("open-usage"),
	title: messages.message("openUsage"),
	icon: CloudIcon,
};

/** Declares the command. */
export function usageCommands(self: FacetSelf): void {
	command(self, OpenUsage);
}

/** Its handler, where a session's area is to open the pane in. */
export function UsagePaneCommands({ open }: SideCommandsProps<undefined>) {
	useCommand(OpenUsage, () => open());
	return null;
}
