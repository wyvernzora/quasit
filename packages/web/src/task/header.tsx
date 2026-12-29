import { Chip } from "../controls/chip.js";
import { draftChip } from "../draft/words.js";
import { PageHeader } from "../controls/page-header.js";
import { setHash } from "../routes/hashes.js";
import { shortName } from "../tasks/sets.js";
import { isUnloaded, kindText, type TaskEntry } from "../tasks/entries.js";
import { unlistedChip } from "../tasks/unlisted.js";

import { TaskDescription } from "./description/line.js";

interface Props {
  readonly task: TaskEntry;
  /** The commit the tasks were read at, when the server runs one. */
  readonly commit: string | undefined;
  /** How many of the draft's files are the task's, none while the draft has no changes. */
  readonly changed: number | undefined;
}

/**
 * The task's place under the tasks, one step per segment of its name, each set a link to the list narrowed to it, its name, its kind, the published commit, or
 * the draft and how many of its files are the task's while it has changes, why its files are not listed when they are not, and its description.
 */
export function TaskHeader({ task, commit, changed }: Props) {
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
          {!isUnloaded(task) && (
            <Chip icon={task.driver === "inference" ? "model" : "task"}>{kindText(task.driver)}</Chip>
          )}
          {changed !== undefined ? (
            <Chip tone="draft" icon="cap3">
              {draftChip(changed)}
            </Chip>
          ) : (
            commit !== undefined && <Chip icon="cap3">Published {commit.slice(0, 7)}</Chip>
          )}
          {task.unlisted !== undefined && <Chip>{unlistedChip(task.unlisted)}</Chip>}
        </>
      }
    >
      <TaskDescription task={task} />
    </PageHeader>
  );
}
