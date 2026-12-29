import type { ReactNode } from "react";

import { cn } from "../../components/ui/utils.js";
import { ConsoleButton } from "../../controls/button.js";
import { type DraftState, loadDraft, retry, useDraftState } from "../../draft/store.js";
import { barStatus } from "../../draft/words.js";
import { ReadFailure } from "../../controls/read-failure.js";
import { RevertTask } from "../../draft/revert-task.js";

import { draftBody } from "./draft-body.js";

interface Props extends Omit<Parameters<typeof draftBody>[0], "unread"> {
  readonly task: { readonly name: string; readonly path: string };
  /** The bar's name of the file, which chooses another. */
  readonly choice: ReactNode;
  /** The directories of the tasks that own files, which decide which of them are the task's. */
  readonly taskPaths: readonly string[];
}

/**
 * The bar and the code of a task's Code tab on a server that keeps a draft: the file as the draft has it, else as
 * Published has it, in an editor, typing into which changes the draft. The bar names the file and says which it is, on the draft's
 * violet while there are changes, or that a change is being saved, or why it could not be, or why the draft could not
 * be read, with a button that tries again; and Revert task while the draft holds a file of the task's. When Published's
 * files could not be read it says so, over the file when the draft holds it.
 */
export function DraftCode({ task, taskPaths, choice, ...shown }: Props) {
  const draft = useDraftState();
  const changed = draft.files.size > 0;
  const unread = draft.status === "unread";
  const status = barText(draft, shown.file?.holds === true);
  const body = draftBody({ ...shown, unread });
  return (
    <>
      <div
        className={cn(
          "flex min-h-[42px] flex-wrap items-center gap-2.5 border-b border-border px-3 py-1.5",
          changed && "bg-draft-fill",
        )}
      >
        {choice}
        <div className={cn("text-[12.5px] font-semibold text-muted-foreground", changed && "text-draft-ink")}>
          {status}
        </div>
        <RevertTask task={task} published={taskPaths} className="ml-auto" />
      </div>
      {shown.files.error !== undefined && (
        <div className="px-3 py-2.5">
          <ReadFailure what="The files" error={shown.files.error} onRetry={shown.files.reload} />
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-hidden">{body}</div>
    </>
  );
}

function barText(draft: DraftState, holds: boolean) {
  const changed = draft.files.size > 0;
  if (draft.status === "unread" && draft.error !== undefined) {
    return <ReadFailure what="The draft" error={draft.error} onRetry={() => void loadDraft()} />;
  }
  if (draft.failure === undefined) {
    return barStatus(changed, holds, draft.saving);
  }
  return (
    <span role="alert" className="flex flex-wrap items-center gap-2.5 text-bad">
      {draft.failure}
      <ConsoleButton small onClick={retry}>
        Try again
      </ConsoleButton>
    </span>
  );
}
