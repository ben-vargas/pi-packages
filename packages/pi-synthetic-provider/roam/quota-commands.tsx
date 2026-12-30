// Open Synthetic quota in the command menu: the way to the quota pane beside its entry in the session's "+" menu.

import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { type Command, command, NeurologyIcon, useCommand } from "@earendil-works/pi-roam/v1/web";
import type { SideCommandsProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";
import { syntheticPlugin } from "./plugin.ts";

const OpenQuota: Command = {
	id: syntheticPlugin.id("open-quota"),
	title: messages.message("openQuota"),
	icon: NeurologyIcon,
};

/** Declares the command. */
export function quotaCommands(self: FacetSelf): void {
	command(self, OpenQuota);
}

/** Its handler, where a session's area is to open the pane in. */
export function QuotaPaneCommands({ open }: SideCommandsProps<undefined>) {
	useCommand(OpenQuota, () => open());
	return null;
}
