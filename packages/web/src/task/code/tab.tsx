import { useEffect, useRef, useState } from "react";

import { type FilesAnswer, get } from "../../api/client.js";
import { testReadiness, useCheck } from "../../draft/check.js";
import { workingTasks } from "../../draft/overlay.js";
import { type DraftState, loadDraft, useDraftState } from "../../draft/store.js";
import { owningPaths } from "../../tasks/drafted.js";
import { useWorkingTasks } from "../../tasks/working.js";
import type { ContractsAnswer } from "../../tasks/may-call.js";
import type { Problem } from "../../settings/document.js";
import { TaskTestPanel } from "../test-panel/view.js";
import { isUnloaded, type TaskEntry } from "../../tasks/entries.js";
import { useRead } from "../../reads/use-read.js";
import { testedTask } from "../parts.js";

import { noProblems, taskDiagnostics } from "./problems.js";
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
}

/**
 * A task's Code tab: one of its files over the Problems strip, beside the test panel, which is hidden while the task
 * does not load. The files, the tools and the check are read when the tab is first shown and again when the commit the
 * server runs changes, or when a read that failed is tried again; never on a timer. A working tree, which has no commit,
 * changes on disk unseen, so on one they are also read again each time the tab is shown again. The check is of the
 * working state, made again as it changes; while the draft could not be read, the strip and the test panel say so.
 */
export function TaskCode({ task, tasks, commit, file, shown, problems }: Props) {
  const key = useOpened(shown) ? (commit ?? "") : undefined;
  const files = useRead(() => get<FilesAnswer>("/files"), key);
  const contracts = useRead(() => get<ContractsAnswer>("/contracts"), key);
  const draft = useDraftState();
  const check = useCheck(task.path === undefined ? undefined : key, draft);
  useReadAgainWhenShown({ shown, commit, reads: [files, contracts], check });
  const owners = workingTasks(owningPaths(useWorkingTasks()), draft.files);
  const unread = draftUnread(draft);
  const last = useRef<TaskEntry>(undefined);
  const tested = testedTask(task, last.current);
  last.current = tested;
  const found =
    check.data && task.path !== undefined ? taskDiagnostics(check.data.diagnostics, task.path, owners) : noProblems;
  return (
    <div className="-mx-6 grid min-h-0 flex-1 grid-flow-col auto-cols-[minmax(330px,410px)] grid-cols-[minmax(50vw,1fr)] grid-rows-[minmax(0,1fr)] border-t border-rule">
      <CodeView {...{ task, commit, files, found }} check={unread ?? check} wanted={file} />
      {tested && (
        <TaskTestPanel
          key={tested.name}
          task={tested}
          tasks={tasks}
          commit={commit}
          contracts={contracts}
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

/** Whether the tab has been shown, which it stays once it has. */
function useOpened(shown: boolean) {
  const [opened, setOpened] = useState(false);
  if (shown && !opened) {
    setOpened(true);
  }
  return opened;
}

interface ShownReads {
  readonly shown: boolean;
  readonly commit: string | undefined;
  readonly reads: readonly { readonly reload: () => void }[];
  readonly check: { readonly reread: () => void };
}

/** On a working tree, which has no commit, reads the files, the tools and the check again each time the tab shows again. */
function useReadAgainWhenShown({ shown, commit, reads, check }: ShownReads) {
  const shownBefore = useRef(false);
  useEffect(() => {
    if (!shown) {
      return;
    }
    if (shownBefore.current && commit === undefined) {
      for (const read of reads) {
        read.reload();
      }
      check.reread();
    }
    shownBefore.current = true;
  }, [shown]);
}

const draftUnread = (draft: DraftState) =>
  draft.status === "unread" && draft.error !== undefined
    ? { what: "The draft", error: draft.error, current: false, reload: () => void loadDraft() }
    : undefined;
