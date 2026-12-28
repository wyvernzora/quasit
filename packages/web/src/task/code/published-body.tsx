import type { FilesAnswer } from "../../api/client.js";
import { CodeLines } from "../../code/blocks.js";
import { ReadFailure } from "../../controls/read-failure.js";

import type { codeFile } from "./implementation.js";
import { isNote, markedLines, type TaskProblems } from "./problems.js";
import type { ReadState } from "./view.js";

export const muted = "px-3 py-2.5 text-muted-foreground";

interface Published {
  readonly files: ReadState<FilesAnswer>;
  readonly file: ReturnType<typeof codeFile> | undefined;
  readonly found: TaskProblems;
  readonly path: string;
}

/** The code of a task's Code tab as Published has it, or why it is not shown. */
export function publishedBody({ files, file, found, path }: Published) {
  if (files.error !== undefined) {
    return (
      <div className="px-3 py-2.5">
        <ReadFailure what="The files" error={files.error} onRetry={files.reload} />
      </div>
    );
  }
  if (files.data === undefined) {
    return <p className={muted}>Reading the files…</p>;
  }
  if (file === undefined) {
    return <p className={muted}>The workspace has no task.ts or task.md for this task.</p>;
  }
  return (
    <CodeLines
      lines={file.text.split("\n")}
      path={file.name}
      marked={markedLines(
        found.own.filter(each => !isNote(each)),
        path + "/" + file.name,
      )}
    />
  );
}
