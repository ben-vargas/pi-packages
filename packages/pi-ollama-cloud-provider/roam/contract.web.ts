// The Ollama Cloud pane beside a session's chat: other plugins open it with `useSessionSide().open(OllamaCloudPane)`.

import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The pane's two sides. */
export type PaneSide = "usage" | "models";

/**
 * What is left of an Ollama Cloud login's plan and what was used, or its models, in the session's area. Its name is from
 * when it had usage alone: panes people have open are kept by it.
 */
export const OllamaCloudPane = plugin("benvargas.ollama-cloud").sidePart<PaneSide>("usage");
