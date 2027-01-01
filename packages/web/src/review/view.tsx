import { type ReactNode, useEffect, useRef } from "react";

import { ConsoleButton } from "../controls/button.js";
import { Page, PageHeader } from "../controls/page-header.js";
import { Panel, PanelTitle } from "../controls/panel.js";
import { counted, savingText } from "../draft/words.js";
import { workspace } from "../saved/workspace.js";

import { ReviewBody } from "./body.js";
import { type ChangedRow, changedRows } from "./changed-tasks.js";
import { fromTitle, useFlightFocus } from "./flight/use-focus.js";
import { useNames } from "./names.js";
import { followHeads, look, opening, reviewDraft, showReview } from "./opened/follow.js";
import { type ReviewState, reviewState } from "./opened/store.js";

/** Open the review as the screen does, and have the server look at it again when the heads move or its time is over. */
function useReview() {
  const state = reviewState.useSnapshot();
  const { draftId, liveId } = workspace.useSnapshot().value?.heads ?? {};
  const isShown = useRef(false);
  useEffect(() => {
    void (isShown.current ? followHeads() : showReview());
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

/**
 * The draft's review, `#draft`: what publishing the draft would change of what is live. Without changes it says there is
 * nothing to publish.
 */
export function DraftReview() {
  const state = useReview();
  const title = useRef<HTMLHeadingElement>(null);
  useFlightFocus("title", title);
  const changes = state.step === "open" ? state.examined?.view.changes : undefined;
  const names = useNames(changes);
  const rows = changes ? changedRows(changes, names) : [];
  return (
    <Page label="Draft review">
      <PageHeader title="Draft review" titleRef={title} sub={reviewSub(state, rows)} />
      {state.step === "open" ? <ReviewBody open={state} rows={rows} names={names} /> : <NotOpen state={state} />}
    </Page>
  );
}

/** The line under the title: how many tasks change and which. */
function reviewSub({ step }: ReviewState, rows: readonly ChangedRow[]) {
  if (step === "nothing") {
    return "No changed tasks. Published is what runs.";
  }
  const names = rows.map(({ name }) => name).join(", ");
  return rows.length > 0 && `On top of Published · ${counted(rows.length, "changed task")}: ${names}`;
}

/** What the screen says while no review is open: what it waits for, or why there is none. */
function NotOpen({ state }: { readonly state: Exclude<ReviewState, { step: "open" }> }) {
  const isUnknown = opening.useSnapshot() === "unknown";
  switch (state.step) {
    case "nothing":
      return nothingToPublish;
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
  <ConsoleButton small onClick={fromTitle(reviewDraft)}>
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

const nothingToPublish = (
  <Panel>
    <PanelTitle>Nothing to publish</PanelTitle>
    <span>Edit a task’s code and its changes are listed here until you publish them.</span>
  </Panel>
);
