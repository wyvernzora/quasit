import { useMemo } from "react";

import type { Files } from "../api/client.js";
import { useDraftState } from "../draft/store.js";
import { useWorkingTasks } from "../tasks/working.js";

import { savedCases } from "./list.js";

/** The saved cases in the working state of the task at `path`, none for no path and until Published's files are read. */
export function useSavedCases(path: string | undefined, published: Files | undefined) {
  const draft = useDraftState().files;
  const tasks = useWorkingTasks();
  return useMemo(
    () => (path === undefined || published === undefined ? undefined : savedCases(path, { published, draft, tasks })),
    [path, published, draft, tasks],
  );
}
