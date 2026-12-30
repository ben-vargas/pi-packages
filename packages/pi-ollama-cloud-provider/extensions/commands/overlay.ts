/** The panel both commands show their answer in. */

import { DynamicBorder, type ExtensionCommandContext, type Theme } from "@earendil-works/pi-coding-agent";
import {
	Box,
	type Component,
	Container,
	matchesKey,
	Text,
	type TUI,
	truncateToWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";

export interface Panel {
	readonly title: string;
	readonly subtitle: string;
	readonly hint: () => string;
	/** What stands between the title and the hint. */
	readonly body: readonly Component[];
	readonly onInput: (data: string) => void;
}

/** The rows a panel takes beside its body: its four lines, title, subtitle and hint. */
const FRAME_ROWS = 7;

/** How much of the terminal's height a panel gets. */
const HEIGHT_PERCENT = 92;

/** The rows a panel's body can have in a terminal of `rows`. */
export function bodyRows(rows: number): number {
	return Math.min(Math.floor((rows * HEIGHT_PERCENT) / 100), rows - 2) - FRAME_ROWS;
}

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
	return ctx.ui.custom<void>(
		(tui, theme, _keybindings, done) => {
			const { title, subtitle, hint, body, onInput } = make(tui, theme, () => done(undefined));
			const line = (color: "accent" | "muted") => new DynamicBorder((text: string) => theme.fg(color, text));
			const container = new Container();
			container.addChild(line("accent"));
			container.addChild(new Text(theme.fg("accent", theme.bold(title)), 1, 0));
			container.addChild(new Text(theme.fg("muted", subtitle), 1, 0));
			container.addChild(line("muted"));
			for (const part of body) container.addChild(part);
			container.addChild(line("muted"));
			container.addChild({
				render: (width) => [theme.fg("dim", truncateToWidth(` ${hint()}`, width, "…"))],
				invalidate: () => {},
			});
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
			// No wider than the terminal: Pi sees to it, also as the terminal changes.
			overlayOptions: { width: maxWidth, maxHeight: `${HEIGHT_PERCENT}%`, anchor: "center", margin: 1 },
		},
	);
}
