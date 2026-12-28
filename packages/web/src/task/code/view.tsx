import type { CheckAnswer, FilesAnswer } from "../../api/client.js";
import { CodeLines } from "../../code/blocks.js";
import { useDraftState } from "../../draft/store.js";
import { ReadFailure } from "../../controls/read-failure.js";
import type { TaskEntry } from "../../tasks/entries.js";
import { unlistedText } from "../../tasks/unlisted.js";

import { isNote, markedLines, type TaskProblems } from "./problems.js";
import { ProblemsStrip } from "./problems-strip.js";
import { DraftCode } from "./draft.js";
import { codeChip, codeFile } from "./implementation.js";

/** A read as `useRead` holds it: its answer or why it failed, and how to read it again. */
export interface ReadState<T> {
  readonly data?: T;
  readonly error?: string;
  readonly reload: () => void;
}

interface Props {
  readonly task: TaskEntry;
  readonly commit: string | undefined;
  readonly files: ReadState<FilesAnswer>;
  /** The check, whether its answer is of exactly the text shown, and whether it failed as the server takes no files. */
  readonly check: ReadState<CheckAnswer> & {
    readonly current: boolean;
    readonly off?: boolean;
    readonly what?: string;
  };
  /** What the check found that is the task's own, and how many errors lie elsewhere. */
  readonly found: TaskProblems;
  /** The directories of Published's tasks, which with those the draft adds decide which files are the task's. */
  readonly taskPaths: readonly string[];
}

const muted = "px-3 py-2.5 text-muted-foreground";

/**
 * The left column of a task's Code tab: the bar with the file's path and the version it was read at, the code with
 * the lines a problem names marked, and the Problems strip. A task without a path, a file the server does not list and
 * a failed read say so as the workflow's Code tab does. On a server that keeps a draft, once the draft is read or its
 * read failed, the code is in an editor.
 */
export function CodeView({ task, commit, files, check, found, taskPaths }: Props) {
  const draft = useDraftState();
  if (task.path === undefined) {
    return <p className={muted}>{unlistedText(task.unlisted)}</p>;
  }
  const { path } = task;
  const strip = <ProblemsStrip task={{ ...task, path }} check={check} found={found} />;
  if (draft.status === "read" || (draft.status === "unread" && draft.error !== undefined)) {
    return (
      <section aria-label="Code" className="flex min-h-0 min-w-0 flex-col">
        <DraftCode
          task={{ name: task.name, path }}
          taskPaths={taskPaths}
          files={files}
          found={found}
          current={check.current}
        />
        {strip}
      </section>
    );
  }
  const file = files.data && codeFile(task, files.data.files);
  const body =
    files.error !== undefined ? (
      <div className="px-3 py-2.5">
        <ReadFailure what="The files" error={files.error} onRetry={files.reload} />
      </div>
    ) : files.data === undefined ? (
      <p className={muted}>Reading the files…</p>
    ) : file === undefined ? (
      <p className={muted}>The workspace has no task.ts or task.md for this task.</p>
    ) : (
      <CodeLines
        lines={file.text.split("\n")}
        path={file.name}
        marked={markedLines(
          found.own.filter(each => !isNote(each)),
          path + "/" + file.name,
        )}
      />
    );
  return (
    <section aria-label="Code" className="flex min-h-0 min-w-0 flex-col">
      <div className="flex min-h-[42px] flex-wrap items-center gap-2.5 border-b border-border px-3 py-1.5">
        <span className="font-mono text-[12.5px] font-semibold">{file?.label ?? path}</span>
        <span className="text-[12.5px] font-semibold text-muted-foreground">
          {codeChip(files.data?.commit ?? commit)}
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">{body}</div>
      {strip}
    </section>
  );
}
