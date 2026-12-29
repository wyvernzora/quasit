import type { DraftRead } from "../../draft/server.js";
import { draftState } from "../../draft/store.js";
import { route } from "../../routes/hashes.js";
import { publishedState } from "../../version/published.js";

import type { RefusalWords } from "./refusals.js";
import { enter, type FlightState } from "./store.js";

/**
 * Close the dialog and show what the flight came to, at the review's address, which the browser's Back may have left
 * meanwhile. A server that keeps no draft any more has no review to show it on.
 */
export function settle(outcome: Omit<FlightState, "dialog">) {
  if (draftState().status === "off") {
    enter({});
    return;
  }
  if (route(location.hash).view !== "draft") {
    location.replace("#draft");
  }
  enter(outcome);
}

/** A request on the draft that was refused: the draft's version and the commit it was about, and what is said. */
export interface Refused {
  /** The draft as read since. */
  readonly draft: DraftRead | "off";
  readonly version: number;
  readonly commit: string | undefined;
  /** The heading of what is said. */
  readonly title: string;
  readonly words: RefusalWords;
  /** What is said instead of `words` when the page shows another version or commit by then, which they are not about. */
  readonly moved: RefusalWords;
}

/** Show why it was refused, over the version and the commit the page shows now. */
export function settleRefused({ draft, version, commit, title, words, moved }: Refused) {
  const now = draft === "off" ? undefined : draft.version;
  const shown = publishedState().answer?.commit;
  const said = now === version && shown === commit ? words : moved;
  settle({ ...(now !== undefined && { refusal: { ...said, title, version: now, commit: shown } }), focus: "refusal" });
}
