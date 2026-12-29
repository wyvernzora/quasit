import type { TaskRow } from "../../tasks/entries.js";
import { TaskLimits } from "../limits/panel.js";

import { useManifestFile } from "./file.js";

interface Props {
  readonly row: TaskRow;
  /** The task's directory. */
  readonly path: string;
  readonly commit: string | undefined;
}

/** The panels that show parts of a task's `task.yaml` and, on a server that keeps a draft, change them there. */
export function ManifestPanels({ row, path, commit }: Props) {
  const file = useManifestFile(path + "/task.yaml", commit);
  return <TaskLimits task={row.task.name} file={file} />;
}
