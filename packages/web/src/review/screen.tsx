import { type ReactNode, useEffect, useRef } from "react";

import { ConsoleButton } from "../controls/button.js";
import { Page, PageHeader } from "../controls/page-header.js";
import { savingText } from "../draft/words.js";
import { workspace } from "../saved/workspace.js";

import { ReviewBody } from "./body.js";
import { type ChangedRow, changedRows } from "./changed-tasks.js";
import { fromTitle, useFlightFocus } from "./flight/use-focus.js";
import { useNames } from "./names.js";
import { followHeads, look, opening, reviewAnew, showReview } from "./opened/follow.js";
import { type ReviewState, reviewState, type Target } from "./opened/store.js";

/** Open the review that the screen is of, which another one that is open is not, and have the server look at it again when the heads move or its time is over. */
function useReview(targetId: Target): ReviewState {
  const held = reviewState.useSnapshot();
  const state = held.targetId === targetId ? held : { step: "opening" as const, targetId };
  const { draftId, liveId } = workspace.useSnapshot().value?.heads ?? {};
  const isShown = useRef(false);
  useEffect(() => {
    void (isShown.current ? followHeads() : showReview(targetId));
    isShown.current = true;
  }, [draftId, liveId]);
  const review = state.step === "open" ? (state.examined?.view.review ?? state.review) : undefined;
  useEffect(() => {
    if (!review) {
      return;
    }
    // The server says whether it is over, since the clock of this machine can be wrong.
    const timer = setTimeout(() => void look(), Math.max(0, review.expiresAt - Date.now()) + 1_000);
    return () => {
      clearTimeout(timer);
    };
  }, [review?.reviewId, review?.expiresAt]);
  return state;
}

interface Props {
  readonly targetId: Target;
  readonly title: string;
  /** What the version is called that this goes back to, if it is not the draft. */
  readonly earlier?: string;
  /** The line under the title. */
  readonly sub: (state: ReviewState, rows: readonly ChangedRow[]) => ReactNode;
  /** What stands before the review. */
  readonly intro?: (rows: readonly ChangedRow[]) => ReactNode;
  /** What stands in place of a review in which nothing would change. */
  readonly nothing: ReactNode;
  /** What stands in its place once the page went back. */
  readonly wentBack?: ReactNode;
}

/**
 * Whether what is reviewed would change nothing. An earlier state can have the code that is live as other versions of the
 * tasks. A draft that has is not nothing, since those can be dropped from it.
 */
const hasNothing = (state: ReviewState, rows: readonly ChangedRow[]) =>
  state.step === "nothing" ||
  (state.step === "open" && state.targetId !== null && state.examined !== undefined && rows.length === 0);

/** The screen of a review, of the draft or of an earlier version, and what it says while none is open. */
export function ReviewScreen({ targetId, title, earlier, sub, intro, nothing, wentBack }: Props) {
  const state = useReview(targetId);
  const heading = useRef<HTMLHeadingElement>(null);
  useFlightFocus("title", heading);
  const changes = state.step === "open" ? state.examined?.view.changes : undefined;
  const names = useNames(changes);
  const rows = changes ? changedRows(changes, names) : [];
  return (
    <Page label={title}>
      <PageHeader title={title} titleRef={heading} sub={sub(state, rows)} />
      {rows.length > 0 && intro?.(rows)}
      {hasNothing(state, rows)
        ? nothing
        : state.step === "open" && <ReviewBody open={state} {...{ rows, names, earlier }} />}
      {state.step === "wentBack" && wentBack}
      <NotOpen state={state} />
    </Page>
  );
}

/** What the screen says until a review is open: what it waits for, or why there is none. */
function NotOpen({ state }: { readonly state: ReviewState }) {
  const isUnknown = opening.useSnapshot() === "unknown";
  switch (state.step) {
    case "open":
    case "nothing":
    case "wentBack":
      return null;
    case "unsaved":
      return stuck(
        "Not all that was typed is known to be saved, so it cannot be reviewed yet. See the page where it was typed.",
        tryAgain,
      );
    case "failed":
      return stuck("The review could not be opened: " + state.error, tryAgain);
    default:
      return isUnknown ? stuck("It is not known whether the review was opened.", notConfirmed) : waiting(state.step);
  }
}

const waiting = (step: "saving" | "opening") => (
  <p role="status" className="text-muted-foreground">
    {step === "saving" ? savingText : "Opening the review…"}
  </p>
);

const stuck = (why: string, button: ReactNode) => (
  <p role="alert" className="flex flex-wrap items-center gap-2.5 text-bad">
    {why}
    {button}
  </p>
);

const tryAgain = (
  <ConsoleButton small onClick={fromTitle(reviewAnew)}>
    Try again
  </ConsoleButton>
);

const askAgain = (
  <ConsoleButton small onClick={fromTitle(opening.askAgain)}>
    Ask again
  </ConsoleButton>
);

const openAnother = (
  <ConsoleButton small onClick={fromTitle(opening.giveUp)}>
    Open another
  </ConsoleButton>
);

const notConfirmed = (
  <>
    {askAgain}
    {openAnother}
  </>
);
