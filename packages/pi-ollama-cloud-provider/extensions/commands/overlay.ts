/** The panel both commands show their answer in. */

import { DynamicBorder, type ExtensionCommandContext, type Theme } from "@earendil-works/pi-coding-agent";
import { Box, type Component, Container, matchesKey, Text, type TUI, wrapTextWithAnsi } from "@earendil-works/pi-tui";

export interface Panel {
	readonly title: string;
	readonly subtitle: string;
	readonly hint: () => string;
	/** What stands between the title and the hint. */
	readonly body: readonly Component[];
	readonly onInput: (data: string) => void;
}

/** The rows a panel takes beside its body: its borders, title, subtitle and hint, and the room around it. */
export const PANEL_ROWS = 10;

/** Text, a long line wrapped, as many rows as `rows` allows; the arrow and page keys move it. */
export class ScrollLines implements Component {
	readonly #lines: readonly string[];
	readonly #rows: () => number;
	/** The lines as wrapped for the width drawn last. */
	#wrapped: readonly string[] = [];
	#top = 0;

	constructor(lines: readonly string[], rows: () => number) {
		this.#lines = lines;
		this.#rows = rows;
	}

	scrolls(): boolean {
		return this.#wrapped.length > this.#shown();
	}

	render(width: number): string[] {
		this.#wrapped = this.#lines.flatMap((line) =>
			line === "" ? [""] : wrapTextWithAnsi(line, Math.max(1, width - 2)),
		);
		this.#move(0);
		return this.#wrapped.slice(this.#top, this.#top + this.#shown()).map((line) => ` ${line}`);
	}

	invalidate(): void {}

	handleInput(data: string): void {
		if (matchesKey(data, "up")) this.#move(-1);
		else if (matchesKey(data, "down")) this.#move(1);
		else if (matchesKey(data, "pageUp")) this.#move(-this.#shown());
		else if (matchesKey(data, "pageDown")) this.#move(this.#shown());
	}

	#shown(): number {
		return Math.max(3, this.#rows());
	}

	#move(by: number): void {
		this.#top = Math.max(0, Math.min(this.#top + by, this.#wrapped.length - this.#shown()));
	}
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
			container.addChild(line("muted"));
			container.addChild({ render: () => [theme.fg("dim", ` ${hint()}`)], invalidate: () => {} });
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
