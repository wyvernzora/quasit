import { Chip } from "../controls/chip.js";
import { PageHeader } from "../controls/page-header.js";
import { setHash } from "../routes/hashes.js";
import { setOf, setText, shortName } from "../tasks/sets.js";
import { kindText } from "../tasks/entries.js";
import { RenameTask } from "../tasks/rename/task.js";

import { TaskDescription } from "./description/line.js";
import { DeleteTask, DropTask } from "./drop.js";
import type { TaskView } from "./view.js";

/**
 * The task's place under the tasks, with its set as a link to the list narrowed to it, its name, its kind, whether the
 * draft changes it, the buttons that rename it, drop its changes and delete it, and its description.
 */
export function TaskHeader({ view }: { readonly view: TaskView }) {
  const { task } = view.row;
  const set = setOf(task.name);
  const crumbs = [
    { label: "Tasks", href: "#tasks" },
    { label: setText(set), href: setHash("tasks", task.setId) },
    { label: shortName(task.name) },
  ];
  return (
    <PageHeader
      crumbs={crumbs}
      title={shortName(task.name)}
      titleHint={task.name}
      actions={
        <>
          <RenameTask task={task} tasks={view.linked.tasks} />
          <DropTask taskId={task.taskId} />
          <DeleteTask taskId={task.taskId} />
        </>
      }
      chips={
        <>
          <Chip icon={task.driver === "inference" ? "model" : "task"}>{kindText(task.driver)}</Chip>
          {view.isLiveRead && (
            <Chip tone={view.mark ? "draft" : "mute"} icon="cap3">
              {view.mark ?? "Published"}
            </Chip>
          )}
        </>
      }
    >
      <TaskDescription view={view} />
    </PageHeader>
  );
}
