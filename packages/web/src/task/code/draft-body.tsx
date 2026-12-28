import type { FilesAnswer } from "../../api/client.js";
import type { shownFile } from "../../draft/overlay.js";
import { typed } from "../../draft/store.js";
import { ReadFailure } from "../../controls/read-failure.js";

import { DraftEditor } from "./draft-editor.js";
import { editorMarks, type TaskProblems } from "./problems.js";
import type { ReadState } from "./view.js";

const muted = "px-3 py-2.5 text-muted-foreground";

interface Body {
  readonly files: ReadState<FilesAnswer>;
  readonly file: ReturnType<typeof shownFile> | undefined;
  readonly unread: boolean;
  readonly current: boolean;
  readonly found: TaskProblems;
}

/** The code of a task's Code tab on a server that keeps a draft, or why it is not shown. */
export function draftBody({ files, file, unread, current, found }: Body) {
  if (files.error !== undefined) {
    return (
      <div className="px-3 py-2.5">
        <ReadFailure what="The files" error={files.error} onRetry={files.reload} />
      </div>
    );
  }
  if (unread) {
    return <p className={muted}>The draft could not be read.</p>;
  }
  if (files.data === undefined) {
    return <p className={muted}>Reading the files…</p>;
  }
  if (file === undefined) {
    return <p className={muted}>The workspace has no task.ts or task.md for this task.</p>;
  }
  return (
    <DraftEditor
      key={file.path}
      path={file.name}
      text={file.text}
      marks={editorMarks(current, found, file.path)}
      label={file.label}
      onChange={text => {
        typed(file.path, text, file.published);
      }}
    />
  );
}
