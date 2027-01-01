import { Chip } from "../controls/chip.js";
import { PageHeader } from "../controls/page-header.js";
import { setHash } from "../routes/hashes.js";
import { shortName } from "../tasks/sets.js";
import { kindText } from "../tasks/entries.js";

import { TaskDescription } from "./description/line.js";
import type { TaskView } from "./view.js";

/**
 * The task's place under the tasks, one step per segment of its name, each set a link to the list narrowed to it, its
 * name, its kind, whether the draft changes it, and its description.
 */
export function TaskHeader({ view }: { readonly view: TaskView }) {
  const { task } = view.row;
  const segments = task.name.split("/");
  const crumbs = [
    { label: "Tasks", href: "#tasks" },
    ...segments.map((label, index) => ({ label, href: setHash(segments.slice(0, index + 1).join("/")) })),
  ];
  return (
    <PageHeader
      crumbs={crumbs}
      title={shortName(task.name)}
      titleHint={task.name}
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
