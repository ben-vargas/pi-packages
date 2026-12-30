// The usage pane beside a session's chat: other plugins open it with `useSessionSide().open(UsagePane)`.

import { plugin } from "@earendil-works/pi-roam/v1/web";

/** What is left of an Ollama Cloud login's plan, and what was used, in the session's area. */
export const UsagePane = plugin("benvargas.ollama-cloud").sidePart<undefined>("usage");
