import { Chip } from "./chip.js";
import { PageHeader } from "./page-header.js";
import { setHash } from "./route.js";
import { shortName } from "./task-sets.js";
import { kindText, type TaskEntry } from "./tasks.js";

interface Props {
  readonly task: TaskEntry;
  /** The commit the tasks were read at, when the server runs one. */
  readonly commit: string | undefined;
}

/**
 * The task's place under the tasks, one step per segment of its name, each set a link to the list narrowed to it, its name, its kind, the published commit in
 * view, whether its files come from a mount, and its description.
 */
export function TaskHeader({ task, commit }: Props) {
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
          {commit !== undefined && <Chip icon="cap3">Published {commit.slice(0, 7)}</Chip>}
          {task.path === undefined && <Chip>Files from a mount</Chip>}
        </>
      }
      sub={task.description || "No description yet."}
    />
  );
}
