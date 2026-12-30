import type { ComponentProps } from "react";

import { useDraftState } from "../../draft/store.js";
import { isUnloaded } from "../../tasks/entries.js";
import { Opener } from "../grant-tool/opener.js";

import { TaskPicker } from "./task-picker.js";

type Props = Omit<ComponentProps<typeof TaskPicker>, "closing"> &
  Pick<ComponentProps<typeof Opener>, "open" | "onOpen" | "children">;

/**
 * The button under what starts the task, after `children`, and the picker of the tasks that may call it. Nothing is there
 * for a task that does not load, and `children` alone without a draft that was read. The task's own file is not written,
 * so it need not be one that can be.
 */
export function GrantToTask({ task, tasks, commit, open, onOpen, children }: Props) {
  const { status } = useDraftState();
  if (isUnloaded(task)) {
    return null;
  }
  if (status !== "read") {
    return <div className="col-start-1 row-start-3">{children}</div>;
  }
  return (
    <Opener
      text="Grant to a task"
      className="col-start-1"
      {...{ open, onOpen }}
      picker={closing => <TaskPicker {...{ task, tasks, commit, closing }} />}
    >
      {children}
    </Opener>
  );
}
