import { ReadFailure } from "../../controls/read-failure.js";
import { commitHash } from "../../routes/hashes.js";
import type { TaskEntry } from "../../tasks/entries.js";
import { unlistedText } from "../../tasks/unlisted.js";

import { comparedWith, type HistoryState, selection } from "./pages.js";
import { CommitDiff } from "./commit-diff.js";
import { HistoryList } from "./list.js";
import { useHistory } from "./use-pages.js";

interface Props {
  readonly task: TaskEntry;
  /** The commit the server runs, `undefined` when it reads a working tree. */
  readonly commit: string | undefined;
  /** Whether the tasks view is shown, the only time the tab reads. */
  readonly shown: boolean;
  /** The commit the address selects. */
  readonly wanted: string | undefined;
}

const muted = "text-muted-foreground";

/**
 * A task's History tab: the commits that changed its directory, beside what the selected one changed. A server that
 * reads a working tree has no commits, and a task without a `path` has no directory whose commits it could list, for
 * the reason the task list gives.
 */
export function TaskHistory({ task, commit, shown, wanted }: Props) {
  if (commit === undefined) {
    return <p className={muted}>The server runs the working tree, so this task has no published commits.</p>;
  }
  if (task.unlisted !== undefined) {
    return <p className={muted}>{unlistedText(task.unlisted)}</p>;
  }
  return <Commits name={task.name} dir={task.path} shown={shown} wanted={wanted} />;
}

interface CommitsProps {
  readonly name: string;
  readonly dir: string;
  readonly shown: boolean;
  readonly wanted: string | undefined;
}

/** The task's commits, read page by page, and the one selected. */
function Commits({ name, dir, shown, wanted }: CommitsProps) {
  const { state, ask } = useHistory(name, shown, wanted);
  const index = selection(state, wanted);
  const selected = index === undefined ? undefined : state.commits[index]?.commit;
  const base = index === undefined ? undefined : comparedWith(state, index);
  const { failed } = state;
  return (
    <div className="flex flex-col gap-3.5">
      {failed && (
        <ReadFailure
          what="The history"
          error={failed.error}
          onRetry={() => {
            ask(failed.cursor);
          }}
        />
      )}
      {!state.read && !failed && <p className={muted}>Reading the history…</p>}
      {state.read && commitsRead({ name, dir, shown, state, ask, selected, base })}
    </div>
  );
}

interface CommitsRead {
  readonly name: string;
  readonly dir: string;
  readonly shown: boolean;
  readonly state: HistoryState;
  readonly ask: (cursor: string) => void;
  readonly selected: string | undefined;
  readonly base: string | null | undefined;
}

/** The commits read so far beside what the selected one changed. */
function commitsRead({ name, dir, shown, state, ask, selected, base }: CommitsRead) {
  const { failed, cursor } = state;
  return (
    <div className="grid grid-cols-[300px_minmax(0,1fr)] items-start gap-3.5">
      <HistoryList
        commits={state.commits}
        selected={selected}
        onSelect={commit => {
          location.hash = commitHash(name, commit);
        }}
        onMore={
          cursor !== undefined && state.asking === undefined && !failed
            ? () => {
                ask(cursor);
              }
            : undefined
        }
      />
      <section aria-label="Diff" className="flex min-w-0 flex-col gap-3.5">
        {selected !== undefined && base !== undefined && shown && (
          <CommitDiff task={name} dir={dir} commit={selected} base={base} />
        )}
      </section>
    </div>
  );
}
