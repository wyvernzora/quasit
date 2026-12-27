import { useState } from "react";

import { type CheckAnswer, type FilesAnswer, get, post } from "./api.js";
import { CodeView } from "./code-view.js";
import { taskDiagnostics } from "./task-problems.js";
import type { TaskEntry } from "./tasks.js";
import { useRead } from "./use-read.js";

interface Props {
  readonly task: TaskEntry;
  /** The commit the tasks were read at, when the server runs one. */
  readonly commit: string | undefined;
  /** Whether the tab is in view. */
  readonly shown: boolean;
}

/**
 * A task's Code tab: its implementation, read-only, over the Problems strip. The files and the check are read when
 * the tab is first shown and again only when the commit the server runs changes, or when a read that failed is tried
 * again; never on a timer.
 */
export function TaskCode({ task, commit, shown }: Props) {
  const [opened, setOpened] = useState(false);
  if (shown && !opened) setOpened(true);
  const key = opened ? (commit ?? "") : undefined;
  const files = useRead(() => get<FilesAnswer>("/files"), key);
  const check = useRead(() => post<CheckAnswer>("/check", {}), task.path === undefined ? undefined : key);
  const errors = check.data && task.path !== undefined ? taskDiagnostics(check.data.diagnostics, task.path) : [];
  return (
    <div className="-mx-6 grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] border-t border-rule">
      <CodeView task={task} commit={commit} files={files} check={check} errors={errors} />
    </div>
  );
}
