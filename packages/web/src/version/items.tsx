import { ConsoleButton } from "../controls/button.js";
import { loadDraft, retry, type DraftState } from "../draft/store.js";
import { publishedSub } from "../draft/words.js";
import { Icon } from "../controls/icon.js";
import { ReadFailure } from "../controls/read-failure.js";

import { Changes, row } from "./changes.js";
import { type CommitAnswer, versionText } from "./commit.js";

export interface Props {
  readonly answer: CommitAnswer;
  readonly draft: DraftState;
  /** How many times the menu was opened, the tasks being read again each time. */
  readonly opens: number;
  readonly close: () => void;
}

/**
 * The menu's entries: the version the server runs, with when its commit was made; on a server that keeps a draft, why a
 * write or a revert could not be stored and why the draft could not be read, each with Try again, then the draft's
 * changes by task, or that there are none.
 */
export function VersionItems({ answer, draft, opens, close }: Props) {
  const { label, commit } = versionText(answer);
  const sub = answer.commit === undefined ? commit : publishedSub(answer.commit, answer.committedAt, Date.now());
  return (
    <>
      <div className={row}>
        <Icon name="cap3" className="mt-0.5" />
        <span>
          <span className="block font-bold">{label}</span>
          {sub !== undefined && <span className="block text-[12.5px] text-muted-foreground">{sub}</span>}
        </span>
      </div>
      {draft.failure !== undefined && (
        <p role="alert" className="flex flex-wrap items-center gap-2.5 px-2.5 py-2 text-[12.5px] text-bad">
          {draft.failure}
          <ConsoleButton role="menuitem" small onClick={retry}>
            Try again
          </ConsoleButton>
        </p>
      )}
      {draft.status !== "off" && draft.error !== undefined && (
        <div className="px-2.5 py-2 text-[12.5px]">
          <ReadFailure what="The draft" error={draft.error} onRetry={() => void loadDraft()} />
        </div>
      )}
      {draft.status === "read" &&
        (draft.files.size > 0 ? (
          <Changes answer={answer} draft={draft} opens={opens} close={close} />
        ) : (
          <p className="px-2.5 pt-1 pb-2 text-[12.5px] text-muted-foreground">
            No changes. Editing a task’s code starts a draft.
          </p>
        ))}
    </>
  );
}
