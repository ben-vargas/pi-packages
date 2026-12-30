/** The panel both commands show their answer in. */

import { DynamicBorder, type ExtensionCommandContext, type Theme } from "@earendil-works/pi-coding-agent";
import { Box, type Component, Container, Spacer, Text, type TUI } from "@earendil-works/pi-tui";

export interface Panel {
	readonly title: string;
	readonly subtitle: string;
	readonly hint: string;
	/** What stands between the title and the hint. */
	readonly body: readonly Component[];
	readonly onInput: (data: string) => void;
}

/** Shows the panel `make` builds until it calls `done`. */
export function showPanel(
	ctx: ExtensionCommandContext,
	maxWidth: number,
	make: (tui: TUI, theme: Theme, done: () => void) => Panel,
): Promise<void> {
	let columns = maxWidth;
	return ctx.ui.custom<void>(
		(tui, theme, _keybindings, done) => {
			columns = tui.terminal.columns;
			const { title, subtitle, hint, body, onInput } = make(tui, theme, () => done(undefined));
			const line = (color: "accent" | "muted") => new DynamicBorder((text: string) => theme.fg(color, text));
			const container = new Container();
			container.addChild(line("accent"));
			container.addChild(new Text(theme.fg("accent", theme.bold(title)), 1, 0));
			container.addChild(new Text(theme.fg("muted", subtitle), 1, 0));
			container.addChild(line("muted"));
			for (const part of body) container.addChild(part);
			container.addChild(new Spacer(1));
			container.addChild(new Text(theme.fg("dim", hint), 1, 0));
			container.addChild(line("accent"));
			const panel = new Box(0, 0, (text: string) => theme.bg("customMessageBg", text));
			panel.addChild(container);
			return {
				render: (width) => panel.render(width),
				invalidate: () => panel.invalidate(),
				handleInput: (data) => {
					onInput(data);
					tui.requestRender();
				},
			};
		},
		{
			overlay: true,
			overlayOptions: () => ({
				width: Math.min(maxWidth, Math.max(40, columns - 2)),
				maxHeight: "92%",
				anchor: "center",
				margin: 1,
			}),
		},
	);
}
