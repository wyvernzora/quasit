import type { ComponentProps } from "react";

import { useDraftState } from "../../draft/store.js";
import { isUnloaded } from "../../tasks/entries.js";
import { Opener } from "../grant-tool/opener.js";

import { TaskPicker } from "./task-picker.js";

type Props = Omit<ComponentProps<typeof TaskPicker>, "closing"> &
  Pick<ComponentProps<typeof Opener>, "open" | "onOpen">;

/**
 * The button under what starts the task and the picker of the tasks that may call it. Neither is there without a draft
 * that was read or for a task that does not load; its own file is not written, so it need not be one that can be.
 */
export function GrantToTask({ task, tasks, commit, open, onOpen }: Props) {
  const { status } = useDraftState();
  if (status !== "read" || isUnloaded(task)) {
    return null;
  }
  return (
    <Opener
      text="Grant to a task"
      className="col-start-1"
      {...{ open, onOpen }}
      picker={closing => <TaskPicker {...{ task, tasks, commit, closing }} />}
    />
  );
}
