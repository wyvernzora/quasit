import { useRef } from "react";

import * as api from "@quasit/api";

import { via } from "../../api/client.js";
import { testReadiness } from "../../draft/check.js";
import { workingTasks } from "../../draft/overlay.js";
import { type DraftState, loadDraft, useDraftState } from "../../draft/store.js";
import { owningPaths } from "../../tasks/drafted.js";
import { useWorkingTasks } from "../../tasks/working.js";
import type { Problem } from "../../settings/document.js";
import { TaskTestPanel } from "../test-panel/view.js";
import { isUnloaded, type TaskEntry } from "../../tasks/entries.js";
import { useRead } from "../../reads/use-read.js";
import { draftedGrants } from "../drafted-grants.js";
import { testedTask } from "../parts.js";
import { type TaskReads, useOpened, useReadAgainWhenShown } from "../reads.js";

import { listState, noProblems, shownProblems, taskDiagnostics, uncalledNotes } from "./problems.js";
import { CodeView } from "./view.js";

interface Props {
  readonly task: TaskEntry;
  readonly tasks: readonly TaskEntry[];
  /** The commit the tasks were read at, when the server runs one. */
  readonly commit: string | undefined;
  /** The file the address names, by its path in the task; the implementation when it names none. */
  readonly file: string | undefined;
  /** Whether the tab is in view. */
  readonly shown: boolean;
  /** The settings' problems, which say which connections are broken. */
  readonly problems: readonly Problem[];
  readonly reads: TaskReads;
}

/**
 * A task's Code tab: one of its files over the Problems strip, beside the test panel, which is hidden while the task
 * does not load. The files are read as the page's `reads` are: when the tab is first shown, again when the commit the
 * server runs changes or a read that failed is tried again, and on a working tree each time the tab is shown again.
 * While the draft could not be read, the strip and the test panel say so.
 */
export function TaskCode({ task, tasks, commit, file, shown, problems, reads }: Props) {
  const key = useOpened(shown) ? (commit ?? "") : undefined;
  const files = useRead(() => api.readWorkspaceFiles({}, { via }), key);
  const draft = useDraftState();
  const { contracts, check } = reads;
  useReadAgainWhenShown({ shown, commit, reads: [files.reload] });
  const { found, ...answered } = useProblems(task, check, draft);
  const unread = draftUnread(draft);
  const last = useRef<TaskEntry>(undefined);
  const tested = testedTask(task, last.current);
  last.current = tested;
  return (
    <div className="-mx-6 grid min-h-0 flex-1 grid-flow-col auto-cols-[minmax(330px,410px)] grid-cols-[minmax(50vw,1fr)] grid-rows-[minmax(0,1fr)] border-t border-rule">
      <CodeView {...{ task, commit, files, found }} check={unread ?? { ...check, ...answered }} wanted={file} />
      {tested && (
        <TaskTestPanel
          task={tested}
          tasks={tasks}
          commit={commit}
          contracts={contracts}
          published={files.data?.files}
          check={testReadiness(draft, task.path === undefined ? undefined : check)}
          problems={problems}
          errors={found.errors}
          hidden={isUnloaded(task)}
          shown={shown && !isUnloaded(task)}
        />
      )}
    </div>
  );
}

/** What the strip shows of a task, which is not checked without a path. */
function useProblems(task: TaskEntry, check: TaskReads["check"], draft: DraftState) {
  const tasks = useWorkingTasks();
  const { path } = task;
  if (check.data === undefined || path === undefined) {
    return { found: noProblems, current: check.current, reading: !check.current };
  }
  const { diagnostics, unreferenced } = check.data;
  const all = [
    ...diagnostics,
    ...draftedGrants([task], draft.files, tasks.published).flatMap(each => uncalledNotes(unreferenced, each)),
  ];
  const found = taskDiagnostics(all, path, workingTasks(owningPaths(tasks), draft.files));
  const unloaded = tasks.data?.unloaded.find(each => each.path === path);
  return shownProblems(found, unloaded, { check: check.current, list: listState(tasks, draft) });
}

const draftUnread = (draft: DraftState) =>
  draft.status === "unread" && draft.error !== undefined
    ? { what: "The draft", error: draft.error, current: false, reading: false, reload: () => void loadDraft() }
    : undefined;
