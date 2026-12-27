import { HistoryList } from "./history-list.js";
import { selection } from "./history.js";
import { ReadFailure } from "./read-failure.js";
import { commitHash } from "./route.js";
import type { TaskEntry } from "./tasks.js";
import { useHistory } from "./use-history.js";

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
 * reads a working tree has no commits, and a mounted task's files are in no commit of this repository.
 */
export function TaskHistory({ task, commit, shown, wanted }: Props) {
  if (commit === undefined)
    return <p className={muted}>The server runs the working tree, so this task has no published commits.</p>;
  if (task.path === undefined)
    return <p className={muted}>This task comes from a mount. Its code is not kept in this workspace.</p>;
  return <Commits name={task.name} shown={shown} wanted={wanted} />;
}

interface CommitsProps {
  readonly name: string;
  readonly shown: boolean;
  readonly wanted: string | undefined;
}

/** The task's commits, read page by page, and the one selected. */
function Commits({ name, shown, wanted }: CommitsProps) {
  const { state, ask } = useHistory(name, shown, wanted);
  const index = selection(state, wanted);
  const { failed, cursor } = state;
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
      {state.read && (
        <div className="grid grid-cols-[300px_minmax(0,1fr)] items-start gap-3.5">
          <HistoryList
            commits={state.commits}
            selected={index === undefined ? undefined : state.commits[index]?.commit}
            onSelect={selected => {
              location.hash = commitHash(name, selected);
            }}
            onMore={
              cursor !== undefined && state.asking === undefined && !failed
                ? () => {
                    ask(cursor);
                  }
                : undefined
            }
          />
        </div>
      )}
    </div>
  );
}
