import { type ReactNode, useState } from "react";

import type { FilesAnswer } from "../../api/client.js";
import type { CheckAnswer } from "../../api/check.js";
import { type DraftState, useDraftState } from "../../draft/store.js";
import { owningPaths } from "../../tasks/drafted.js";
import type { TaskEntry } from "../../tasks/entries.js";
import { unlistedText } from "../../tasks/unlisted.js";
import { useWorkingTasks } from "../../tasks/working.js";

import { FileChoice } from "./file-choice.js";
import { addressOf, lineIn, publishedTexts, shownFile, taskFiles } from "./files.js";
import type { FilePlace, TaskProblems } from "./problems.js";
import { ProblemsStrip } from "./problems-strip.js";
import { DraftCode } from "./draft.js";
import { codeChip } from "./implementation.js";
import { muted, publishedBody } from "./published-body.js";

/** A read as `useRead` holds it: its answer or why it failed, and how to read it again. */
export interface ReadState<T> {
  readonly data?: T;
  readonly error?: string;
  readonly reload: () => void;
}

/**
 * The check, whether its answer is of exactly the text shown, whether it failed as the server takes no files, and what
 * could not be read when not the check.
 */
export interface CheckRead extends ReadState<CheckAnswer> {
  readonly current: boolean;
  readonly off?: boolean;
  readonly what?: string;
}

interface Props {
  readonly task: TaskEntry;
  readonly commit: string | undefined;
  readonly files: ReadState<FilesAnswer>;
  readonly check: CheckRead;
  /** What the check found that is the task's own, and how many errors lie elsewhere. */
  readonly found: TaskProblems;
  /** The file the address names, by its path in the task; the implementation when it names none. */
  readonly wanted: string | undefined;
}

interface FilesProps extends Omit<Props, "task"> {
  readonly task: TaskEntry & { readonly path: string };
}

/**
 * The left column of a task's Code tab: the bar with the file and the version it was read at, the code with the lines a
 * problem names marked, and the Problems strip. A task without a path, a file the server does not list and a failed read
 * say so as the workflow's Code tab does. On a server that keeps a draft, once the draft is read or its read failed, the
 * code is in an editor.
 */
export function CodeView({ task, ...props }: Props) {
  if (task.path === undefined) {
    return <p className={muted}>{unlistedText(task.unlisted)}</p>;
  }
  return <FilesView {...props} task={{ ...task, path: task.path }} />;
}

function FilesView({ task, commit, files, check, found, wanted }: FilesProps) {
  const draft = useDraftState();
  const tasks = useWorkingTasks();
  const published = publishedTexts(files);
  const own = published ? taskFiles(task, { published, draft: draft.files, tasks }) : [];
  const file = shownFile(own, wanted);
  const [place, setPlace] = useState<FilePlace>();
  const shown = {
    ...{ files, file, wanted, found },
    goTo: lineIn(file, place),
    onShown: () => {
      setPlace(undefined);
    },
  };
  const choice = <FileChoice task={task} files={own} shown={file?.name ?? wanted} />;
  return (
    <section aria-label="Code" className="flex min-h-0 min-w-0 flex-col">
      {editable(draft) ? (
        <DraftCode
          {...{ task, taskPaths: owningPaths(tasks, draft.files), choice, current: check.current }}
          {...shown}
        />
      ) : (
        publishedCode(choice, files.data?.commit ?? commit, shown)
      )}
      <ProblemsStrip {...{ task, check, found }} addressOf={name => addressOf(own, name)} onGo={setPlace} />
    </section>
  );
}

/** The bar and the code on a server that keeps no draft, or until the draft is read. */
const publishedCode = (choice: ReactNode, commit: string | undefined, shown: Parameters<typeof publishedBody>[0]) => (
  <>
    <div className="flex min-h-[42px] flex-wrap items-center gap-2.5 border-b border-border px-3 py-1.5">
      {choice}
      <span className="text-[12.5px] font-semibold text-muted-foreground">{codeChip(commit)}</span>
    </div>
    <div className="min-h-0 flex-1 overflow-auto">{publishedBody(shown)}</div>
  </>
);

/** Whether the code is in an editor: the server keeps a draft, which was read or could not be. */
const editable = ({ status, error }: DraftState) => status === "read" || (status === "unread" && error !== undefined);
