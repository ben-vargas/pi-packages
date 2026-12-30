// The quota pane beside a session's chat: other plugins open it with `useSessionSide().open(QuotaPane)`.

import { plugin } from "@earendil-works/pi-roam/v1/web";

/** What is left of a Synthetic login's quota, in the session's area. */
export const QuotaPane = plugin("benvargas.synthetic").sidePart<undefined>("quota");
