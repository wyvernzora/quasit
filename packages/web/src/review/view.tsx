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
import { standing, useFlight } from "./flight/store.js";
import { useFlightFocus } from "./flight/use-focus.js";
import { changedPaths, reviewSub } from "./owners.js";
import { RefusalBox } from "./refusal-box.js";

const rereadDraft = () => void loadDraft();

/** What the review stands on: the deployed commit, its tasks and the draft, which is read again as the screen opens. */
function useReview() {
  const published = usePublished();
  const tasks = useRead(() => get<TasksAnswer>("/tasks"), "tasks");
  const draft = useDraftState();
  useEffect(rereadDraft, []);
  const commit = published.answer?.commit;
  const listed = tasks.data?.tasks;
  const owned = useMemo(
    () => (listed && draft.status === "read" ? changedPaths(draft.files, listed) : undefined),
    [listed, draft.status, draft.files],
  );
  return { published, tasks, draft, commit, listed, owned };
}

/**
 * The draft's review, `#draft`: what publishing the draft would change, over the commit the server runs. Without
 * changes it says there is nothing to publish.
 */
export function DraftReview({ settings }: { readonly settings: SettingsStore }) {
  const review = useReview();
  const { draft, commit, listed, owned } = review;
  const title = useRef<HTMLHeadingElement>(null);
  const refusal = standing(useFlight(), draft.version);
  useFlightFocus("title", title);
  const ready = commit !== undefined && listed !== undefined && owned !== undefined;
  return (
    <Page label="Draft review">
      <PageHeader title="Draft review" titleRef={title} sub={ready && reviewSub(commit, owned)} />
      {!ready ? (
        waiting(review)
      ) : (
        <>
          {draft.error !== undefined && <ReadFailure what="The draft" error={draft.error} onRetry={rereadDraft} />}
          {owned.length === 0 ? (
            <>
              {refusal && <RefusalBox refusal={refusal} />}
              {nothingToPublish}
            </>
          ) : (
            <ReviewBody
              commit={commit}
              settings={settings}
              tasks={listed}
              draft={draft}
              owned={owned}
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
function waiting({ published, tasks, draft }: ReturnType<typeof useReview>) {
  if (published.error !== undefined) {
    return <ReadFailure what="The version" error={published.error} onRetry={() => void readPublished()} />;
  }
  if (tasks.error !== undefined) {
    return <ReadFailure what="The tasks" error={tasks.error} onRetry={tasks.reload} />;
  }
  return <Reading what="The draft" error={draft.error} onRetry={rereadDraft} />;
}

const nothingToPublish = (
  <Panel>
    <PanelTitle>Nothing to publish</PanelTitle>
    <span>Edit a task’s code and its changes are listed here until you publish them.</span>
  </Panel>
);
