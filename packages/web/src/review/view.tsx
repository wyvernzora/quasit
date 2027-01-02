import { Panel, PanelTitle } from "../controls/panel.js";
import { counted } from "../draft/words.js";

import type { ChangedRow } from "./changed-tasks.js";
import type { ReviewState } from "./opened/store.js";
import { ReviewScreen } from "./screen.js";

/**
 * The draft's review, `#draft`: what publishing the draft would change of what is live. Without changes it says there is
 * nothing to publish.
 */
export const DraftReview = () => (
  <ReviewScreen targetId={null} title="Draft review" sub={reviewSub} nothing={nothingToPublish} />
);

/** The line under the title: how many tasks change and which. */
function reviewSub({ step }: ReviewState, rows: readonly ChangedRow[]) {
  if (step === "nothing") {
    return "No changed tasks. Published is what runs.";
  }
  const names = rows.map(({ name }) => name).join(", ");
  return rows.length > 0 && `On top of Published · ${counted(rows.length, "changed task")}: ${names}`;
}

const nothingToPublish = (
  <Panel>
    <PanelTitle>Nothing to publish</PanelTitle>
    <span>Edit a task’s code and its changes are listed here until you publish them.</span>
  </Panel>
);
