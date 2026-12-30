// The ways to the quota pane beside its entry in the session's "+" menu: Open Synthetic quota in the command menu, and
// `/synthetic-quota` in the composer, named as the Pi CLI's.
//
// Pi has no command a plugin runs at a send. So the `/` list completes the name, and a part of the composer that draws
// nothing (`QuotaSlash`) watches its text: once that is the command and nothing else, it takes it out and opens the
// pane. It does so without waiting for a space or Enter, or a press on Send would send the command to the agent. Only
// where a session's area is around the composer: elsewhere there is nowhere to open it, and it is not offered.

import { Composer } from "@earendil-works/elanor-react";
import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import { type Command, command, NeurologyIcon, useCommand, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	type SideCommandsProps,
	type TextSourceProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import { QuotaPane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { syntheticPlugin } from "./plugin.ts";

/** The composer's command, without its `/`. */
const NAME = "synthetic-quota";

const OpenQuota: Command = {
	id: syntheticPlugin.id("open-quota"),
	title: messages.message("openQuota"),
	icon: NeurologyIcon,
};

/** Declares the command, the `/` completion and what runs it. */
export function quotaCommands(self: FacetSelf): void {
	command(self, OpenQuota);
	composerPart(self, {
		slot: "suggestions",
		part: syntheticPlugin.id("commands"),
		trigger: { character: "/", position: "start" },
		completes: { kind: "text", title: messages.message("title"), source: QuotaSource },
	});
	// `below`: the one slot where a part that draws nothing takes no room and no button's place on a phone.
	composerPart(self, { slot: "below", part: syntheticPlugin.id("quota-slash"), component: QuotaSlash });
}

/** The pane's command, handled where its session's area is. */
export function QuotaPaneCommands({ open }: SideCommandsProps<undefined>) {
	useCommand(OpenQuota, () => open());
	return null;
}

/** `/synthetic-quota` in the composer's `/` list, where it can open the pane. */
function QuotaSource({ query, report }: TextSourceProps) {
	const { t } = useMessages(messages);
	const opens = useSessionSide() !== undefined;
	const hint = t("quotaHint");
	useEffect(() => {
		const score = opens ? rankLabel(query, NAME) : 0;
		const items = score > 0 ? [{ key: NAME, label: NAME, hint, score, insert: `/${NAME} ` }] : [];
		report({ query, items, done: true });
	}, [query, report, opens, hint]);
	return null;
}

/** Runs the command (see the file's head). */
function QuotaSlash() {
	const side = useSessionSide();
	const { insert } = Composer.useActions();
	// The command's length in the text: 0 while the text is anything else.
	const typed = Composer.useValue((value) => {
		const [text, ...more] = value;
		return more.length === 0 && typeof text === "string" && text.trimEnd() === `/${NAME}` ? text.length : 0;
	});
	useEffect(() => {
		if (typed === 0 || side === undefined) return;
		insert("", { at: { start: 0, end: typed } });
		side.open(QuotaPane);
	}, [typed, side, insert]);
	return null;
}
