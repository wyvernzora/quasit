import { useId } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { Help, Panel, PanelTitle } from "../../controls/panel.js";
import { startedText } from "../../runs/words.js";

import { Facts } from "./facts.js";
import { ReceiptPanel } from "./receipt.js";
import { publishBlock, type ReviewStanding } from "./standing.js";
import type { SavedReview } from "./wire.js";

interface Props extends ReviewStanding {
  readonly onPublish: (review: SavedReview) => void;
  /** Starts a review of the Draft as it is now. */
  readonly onReviewDraft: () => void;
  readonly onAskReceipt: (requestId: string) => void;
}

/** One saved review with the revision it is of, apart from the present heads, and the publication of it. */
export function SavedReviewView({ onPublish, onReviewDraft, onAskReceipt, ...standing }: Props) {
  const { review, heads, receipt, now } = standing;
  return (
    <>
      <Panel role="region" aria-label="Selected review">
        <PanelTitle>Review {review.reviewId}</PanelTitle>
        <Facts rows={reviewRows(review, now)} />
        <PublishAction {...{ standing, onPublish, onReviewDraft }} />
      </Panel>
      <Panel role="region" aria-label="Now">
        <PanelTitle>Now</PanelTitle>
        <Facts
          rows={[
            ["Draft", heads.draftId],
            ["Live", heads.liveId],
          ]}
        />
        {heads.draftId !== review.candidate.snapshotId && (
          <Help>{`The Draft is no longer ${review.candidate.snapshotId}. The review does not cover ${heads.draftId}.`}</Help>
        )}
      </Panel>
      {receipt && <ReceiptPanel {...{ receipt, heads, onAskReceipt }} />}
    </>
  );
}

const reviewRows = ({ candidate, reviewer, changedTaskIds, check, expiresAt }: SavedReview, now: number) =>
  [
    ["Revision", candidate.snapshotId],
    ["Compared with Live", candidate.liveId],
    ["Context", candidate.contextId],
    ["Changed tasks", changedTaskIds.join(", ") || "None"],
    ["Reviewer", reviewer],
    ["Check", check.state],
    ["Expires", <time dateTime={new Date(expiresAt).toISOString()}>{startedText(expiresAt, now)}</time>],
  ] as const;

interface ActionProps extends Pick<Props, "onPublish" | "onReviewDraft"> {
  readonly standing: ReviewStanding;
}

/** Publish, off with why where it cannot be, and in that case a new review where one can help. */
function PublishAction({ standing, onPublish, onReviewDraft }: ActionProps) {
  const id = useId();
  const { review, heads } = standing;
  const block = publishBlock(standing);
  return (
    <>
      {block && (
        <span id={id} className="font-medium text-warn">
          {block.reason}
          {block.needsReview && ` Review again before you publish. The Draft ${heads.draftId} keeps its edits.`}
        </span>
      )}
      <div className="flex flex-wrap gap-2">
        <ConsoleButton
          look="publish"
          disabled={block !== undefined}
          aria-describedby={block && id}
          onClick={() => {
            onPublish(review);
          }}
        >
          Publish {review.candidate.snapshotId}
        </ConsoleButton>
        {block?.needsReview && <ConsoleButton onClick={onReviewDraft}>Review Draft {heads.draftId}</ConsoleButton>}
      </div>
    </>
  );
}
