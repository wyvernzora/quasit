import { SaveRefusal } from "../commands/refusal.js";
import type { LabelEdit } from "../commands/request.js";
import { presentSet, type TaskLabel } from "../labels/labels.js";

import type { Batch, Handler } from "./handler.js";
import { present } from "./proposed.js";

const pointerTo = (index: number, field: string) => `/edits/${String(index)}/${field}`;

function requireSet({ draft }: Batch, setId: string, index: number) {
  if (presentSet(draft.labels, setId) === null) {
    throw new SaveRefusal("unknown_set", pointerTo(index, "setId"));
  }
}

/** Give a task that no task had the ID of its first label. */
export function labelNewTask(batch: Batch, taskId: string, label: TaskLabel, index: number) {
  const { tasks } = batch.draft.labels;
  if (tasks.has(taskId)) {
    throw new SaveRefusal("used_id", pointerTo(index, "taskId"));
  }
  tasks.set(taskId, label);
}

function relabel({ draft, live }: Batch, taskId: string, change: Partial<TaskLabel>, index: number) {
  if (![...draft.tasks.keys(), ...live.tasks.map(({ id }) => id)].some(id => id === taskId)) {
    throw new SaveRefusal("unknown_task", pointerTo(index, "taskId"));
  }
  const { tasks } = draft.labels;
  tasks.set(taskId, { ...present(tasks.get(taskId)), ...change });
}

/** None of them touches a member, so none makes another draft. Whether a task's set is there is looked at after all. */
export const labelHandlers: { readonly [Op in LabelEdit["op"]]: Handler<Op> } = {
  createSet({ setId, name }, { draft }, index) {
    if (draft.labels.sets.has(setId)) {
      throw new SaveRefusal("used_id", pointerTo(index, "setId"));
    }
    draft.labels.sets.set(setId, name);
    return undefined;
  },
  renameSet({ setId, name }, batch, index) {
    requireSet(batch, setId, index);
    batch.draft.labels.sets.set(setId, name);
    return undefined;
  },
  deleteSet({ setId }, batch, index) {
    requireSet(batch, setId, index);
    batch.draft.labels.sets.set(setId, null);
    return undefined;
  },
  renameTask({ taskId, name }, batch, index) {
    relabel(batch, taskId, { name }, index);
    return undefined;
  },
  moveTask({ taskId, setId }, batch, index) {
    relabel(batch, taskId, { setId }, index);
    return undefined;
  },
};
