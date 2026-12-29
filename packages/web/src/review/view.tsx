import { useEffect, useMemo, useRef } from "react";

import { get } from "../api/client.js";
import { Page, PageHeader } from "../controls/page-header.js";
import { Panel, PanelTitle } from "../controls/panel.js";
import { ReadFailure, Reading } from "../controls/read-failure.js";
import { loadDraft, useDraftState } from "../draft/store.js";
import { useRead } from "../reads/use-read.js";
import type { SettingsStore } from "../settings/use-document.js";
import type { TasksAnswer } from "../tasks/entries.js";
import { readPublished, usePublished } from "../version/published.js";

import { ReviewBody } from "./body.js";
import { dropFocus, standing, useFlight } from "./flight/store.js";
import { useFlightFocus } from "./flight/use-focus.js";
import { reviewSub } from "./owners.js";
import { RefusalBox } from "./refusal-box.js";
import { reviewed } from "./reviewed.js";

const rereadDraft = () => void loadDraft();

/** What the review stands on: the deployed commit, its tasks and the draft, which is read again as the screen opens. */
function useReview() {
  const published = usePublished();
  const tasks = useRead(() => get<TasksAnswer>("/tasks"), "tasks");
  const draft = useDraftState();
  useEffect(rereadDraft, []);
  const commit = published.answer?.commit;
  const review = useMemo(
    () => reviewed(commit, draft, tasks),
    [commit, tasks.data, tasks.error, draft.status, draft.files],
  );
  return { published, tasks, draft, review };
}

/**
 * The draft's review, `#draft`: what publishing the draft would change, over the commit the server runs. Without
 * changes it says there is nothing to publish.
 */
export function DraftReview({ settings }: { readonly settings: SettingsStore }) {
  const reads = useReview();
  const { published, draft, tasks, review } = reads;
  const title = useRef<HTMLHeadingElement>(null);
  const flight = useFlight();
  const refusal = standing(flight, draft, published.answer?.commit);
  useFlightFocus("title", title);
  // After the effects of the targets, which run first, being inside this or before it.
  useEffect(() => {
    dropFocus(flight, review !== undefined);
  });
  return (
    <Page label="Draft review">
      <PageHeader title="Draft review" titleRef={title} sub={review && reviewSub(review.commit, review.owned)} />
      {!review ? (
        waiting(reads)
      ) : (
        <>
          {draft.error !== undefined && <ReadFailure what="The draft" error={draft.error} onRetry={rereadDraft} />}
          {review.owned.length === 0 ? (
            <>
              {refusal && <RefusalBox refusal={refusal} />}
              {nothingToPublish}
            </>
          ) : (
            <ReviewBody
              review={review}
              settings={settings}
              tasks={tasks}
              draft={draft}
              refusal={refusal}
              focusTitle={() => title.current?.focus()}
            />
          )}
        </>
      )}
    </Page>
  );
}

/** What the screen says until all it stands on is read: which read failed, or that it is being read. */
function waiting({ published, draft }: ReturnType<typeof useReview>) {
  if (published.error !== undefined) {
    return <ReadFailure what="The version" error={published.error} onRetry={() => void readPublished()} />;
  }
  return <Reading what="The draft" error={draft.error} onRetry={rereadDraft} />;
}

const nothingToPublish = (
  <Panel>
    <PanelTitle>Nothing to publish</PanelTitle>
    <span>Edit a task’s code and its changes are listed here until you publish them.</span>
  </Panel>
);
