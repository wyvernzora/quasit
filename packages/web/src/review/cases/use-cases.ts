import { useMemo, useSyncExternalStore } from "react";

import type { Files } from "../../api/client.js";
import { resultOf, subscribe } from "../../cases/results.js";
import { draftMark } from "../../cases/words.js";
import type { DraftFiles } from "../../draft/server.js";
import type { WorkingTasks } from "../../tasks/working.js";

import { changedTasksCases, type ReviewCase } from "./listed.js";

/**
 * The cases of the tasks the draft changes, over the deployed commit's files, each with its last result: rendered again
 * when one changes, and none until the files and the tasks are read.
 */
export function useReviewCases(
  published: Files | undefined,
  draft: DraftFiles,
  { data, published: deployed }: Pick<WorkingTasks, "data" | "published">,
): readonly ReviewCase[] | undefined {
  const cases = useMemo(
    () => published && data && changedTasksCases({ published, draft, tasks: { data, published: deployed } }),
    [published, draft, data, deployed],
  );
  // A snapshot must equal the one before it while nothing changed, which a new list never does.
  useSyncExternalStore(subscribe, () => JSON.stringify(cases?.map(each => resultOf(each))));
  return (
    published &&
    cases?.map(saved => ({ saved, result: resultOf(saved), mark: draftMark(saved.path, draft, published) }))
  );
}
