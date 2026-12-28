import type { FilesAnswer } from "../../api/client.js";
import { cn } from "../../components/ui/utils.js";
import { ConsoleButton } from "../../controls/button.js";
import { shownFile } from "../../draft/overlay.js";
import { loadDraft, retry, typed, useDraftState } from "../../draft/store.js";
import { barStatus } from "../../draft/words.js";
import { ReadFailure } from "../../controls/read-failure.js";
import { RevertTask } from "../../draft/revert-task.js";

import { DraftEditor } from "./draft-editor.js";
import type { ReadState } from "./view.js";
import { editorMarks, type TaskProblems } from "./problems.js";

interface Props {
  readonly task: { readonly name: string; readonly path: string };
  readonly files: ReadState<FilesAnswer>;
  /** The directories of Published's tasks, which with those the draft adds decide which files are the task's. */
  readonly taskPaths: readonly string[];
  readonly found: TaskProblems;
  /** Whether the check answered for exactly the text shown, which alone may mark its lines. */
  readonly current: boolean;
}

const muted = "px-3 py-2.5 text-muted-foreground";

/**
 * The bar and the code of a task's Code tab on a server that keeps a draft: the file as the draft has it, else as
 * Published has it, in an editor, typing into which changes the draft. The bar says which the file is, on the draft's
 * violet while there are changes, or that a change is being saved, or why it could not be, or why the draft could not
 * be read, with a button that tries again; and Revert task while the draft holds a file of the task's.
 */
export function DraftCode({ task, taskPaths, files, found, current }: Props) {
  const draft = useDraftState();
  const changed = draft.files.size > 0;
  const file = files.data && shownFile(task.name, task.path, files.data.files, draft.files);
  const unread = draft.status === "unread";
  const status =
    unread && draft.error !== undefined ? (
      <ReadFailure what="The draft" error={draft.error} onRetry={() => void loadDraft()} />
    ) : draft.failure === undefined ? (
      barStatus(changed, file?.holds === true, draft.saving)
    ) : (
      <span role="alert" className="flex flex-wrap items-center gap-2.5 text-bad">
        {draft.failure}
        <ConsoleButton small onClick={retry}>
          Try again
        </ConsoleButton>
      </span>
    );
  const body =
    files.error !== undefined ? (
      <div className="px-3 py-2.5">
        <ReadFailure what="The files" error={files.error} onRetry={files.reload} />
      </div>
    ) : unread ? (
      <p className={muted}>The draft could not be read.</p>
    ) : files.data === undefined ? (
      <p className={muted}>Reading the files…</p>
    ) : file === undefined ? (
      <p className={muted}>The workspace has no task.ts or task.md for this task.</p>
    ) : (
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
  return (
    <>
      <div
        className={cn(
          "flex min-h-[42px] flex-wrap items-center gap-2.5 border-b border-border px-3 py-1.5",
          changed && "bg-draft-fill",
        )}
      >
        <span className="font-mono text-[12.5px] font-semibold">{file?.label ?? task.path}</span>
        <div className={cn("text-[12.5px] font-semibold text-muted-foreground", changed && "text-draft-ink")}>
          {status}
        </div>
        <RevertTask task={task} published={taskPaths} className="ml-auto" />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">{body}</div>
    </>
  );
}
