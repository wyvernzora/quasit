import { ConsoleButton } from "../../controls/button.js";
import { Panel, PanelTitle } from "../../controls/panel.js";

import type { Heads, PublishReceipt } from "./wire.js";

interface Props {
  readonly receipt: PublishReceipt;
  readonly heads: Heads;
  /** Asks for the receipt of the same request again. It never sends the publication again. */
  readonly onAskReceipt: (requestId: string) => void;
}

/** What became of a publication: the revision and the activation it names, apart from what is Draft or Live now. */
export function ReceiptPanel({ receipt, heads, onAskReceipt }: Props) {
  return (
    <Panel role="region" aria-label="Publication">
      <PanelTitle>Publication</PanelTitle>
      {receipt.state === "pending" ? (
        <>
          <span role="status">Request {receipt.requestId} is not settled. It may have been published or not.</span>
          <ConsoleButton
            className="self-start"
            onClick={() => {
              onAskReceipt(receipt.requestId);
            }}
          >
            Ask for its receipt
          </ConsoleButton>
        </>
      ) : (
        completedLines(receipt, heads)
      )}
    </Panel>
  );
}

function completedLines(receipt: Extract<PublishReceipt, { state: "completed" }>, heads: Heads) {
  const { reviewId, snapshotId, liveId } = receipt.result;
  return (
    <>
      <span role="status">{`Review ${reviewId} published ${snapshotId} as Live ${liveId}.`}</span>
      <span className="text-ink-2">{`Request ${receipt.requestId}, by ${receipt.actor}.`}</span>
      {heads.liveId !== liveId && <span>{`Live is now ${heads.liveId}.`}</span>}
      {heads.draftId !== snapshotId && (
        <span>{`The Draft is ${heads.draftId}. It is kept, and this receipt does not cover it.`}</span>
      )}
    </>
  );
}
