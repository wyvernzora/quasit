import { useEffect, useMemo } from "react";

import * as api from "@quasit/api";

import { type Files, via } from "../../api/client.js";
import { savedCases } from "../../cases/list.js";
import { draftMark } from "../../cases/words.js";
import { useDraftState } from "../../draft/store.js";
import { useRead } from "../../reads/use-read.js";
import { isUnloaded, type TaskEntry } from "../../tasks/entries.js";
import { useWorkingTasks } from "../../tasks/working.js";
import { commitFiles } from "../history/commit-files.js";

/** Published's files, a commit's from what the page keeps of it; a working tree has no commit to keep them by. */
const publishedFiles = (commit: string | undefined): Promise<Files> =>
  commit === undefined ? api.readWorkspaceFiles({}, { via }).then(answer => answer.files) : commitFiles(commit);

/**
 * A task's saved cases in the working state, none until the files are read, and for a task that does not load or whose
 * files are not listed, which reads nothing. A working tree changes on disk unseen, so on one the files are read again
 * each time the tab is `shown`. `markOf` tells what the draft makes of a case's file.
 */
export function useTaskCases(task: TaskEntry, commit: string | undefined, shown: boolean) {
  const path = isUnloaded(task) ? undefined : task.path;
  const { data, error, reload } = useRead(
    () => publishedFiles(commit),
    path === undefined ? undefined : (commit ?? ""),
  );
  useEffect(() => {
    if (shown && commit === undefined && data !== undefined) {
      reload();
    }
  }, [shown]);
  const draft = useDraftState().files;
  const tasks = useWorkingTasks();
  const list = useMemo(
    () => (path === undefined || data === undefined ? undefined : savedCases(path, { published: data, draft, tasks })),
    [path, data, draft, tasks],
  );
  return { list, error, reload, markOf: (file: string) => draftMark(file, draft, data ?? {}) };
}
