import { useEffect, useRef, useState } from "react";

import { type CheckAnswer, type FilesAnswer, get, post } from "./api.js";
import { CodeView } from "./code-view.js";
import type { ContractsAnswer } from "./may-call.js";
import type { Problem } from "./settings.js";
import { noProblems, taskDiagnostics } from "./task-problems.js";
import { TaskTestPanel } from "./task-test-panel.js";
import { readStatus } from "./test-run.js";
import type { TaskEntry } from "./tasks.js";
import { useRead } from "./use-read.js";

interface Props {
  readonly task: TaskEntry;
  readonly tasks: readonly TaskEntry[];
  /** The commit the tasks were read at, when the server runs one. */
  readonly commit: string | undefined;
  /** Whether the tab is in view. */
  readonly shown: boolean;
  /** The settings' problems, which say which connections are broken. */
  readonly problems: readonly Problem[];
}

/**
 * A task's Code tab: its implementation, read-only, over the Problems strip, beside the test panel. The files, the
 * tools and the check are read when the tab is first shown and again when the commit the server runs changes, or when
 * a read that failed is tried again; never on a timer. A working tree, which has no commit, changes on disk unseen,
 * so on one they are also read again each time the tab is shown again.
 */
export function TaskCode({ task, tasks, commit, shown, problems }: Props) {
  const [opened, setOpened] = useState(false);
  if (shown && !opened) setOpened(true);
  const key = opened ? (commit ?? "") : undefined;
  const files = useRead(() => get<FilesAnswer>("/files"), key);
  const contracts = useRead(() => get<ContractsAnswer>("/contracts"), key);
  const check = useRead(() => post<CheckAnswer>("/check", {}), task.path === undefined ? undefined : key);
  const shownBefore = useRef(false);
  useEffect(() => {
    if (!shown) return;
    if (shownBefore.current && commit === undefined) for (const read of [files, contracts, check]) read.reload();
    shownBefore.current = true;
  }, [shown]);
  const paths = tasks.flatMap(each => (each.path === undefined ? [] : [each.path]));
  const found =
    check.data && task.path !== undefined ? taskDiagnostics(check.data.diagnostics, task.path, paths) : noProblems;
  return (
    <div className="-mx-6 grid min-h-0 flex-1 grid-cols-[minmax(50vw,1fr)_minmax(330px,410px)] grid-rows-[minmax(0,1fr)] border-t border-rule">
      <CodeView task={task} commit={commit} files={files} check={check} found={found} />
      <TaskTestPanel
        task={task}
        tasks={tasks}
        commit={commit}
        contracts={contracts}
        check={task.path === undefined ? undefined : readStatus(check)}
        problems={problems}
        errors={found.errors}
        shown={shown}
      />
    </div>
  );
}
