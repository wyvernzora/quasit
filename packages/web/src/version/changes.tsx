import { get } from "../api/client.js";
import { changedTasks } from "../draft/overlay.js";
import { fileCount } from "../draft/words.js";
import { Icon } from "../controls/icon.js";
import { Reading } from "../controls/read-failure.js";
import { RevertAll } from "../draft/revert-all.js";
import { taskHash } from "../routes/hashes.js";
import type { TasksAnswer } from "../tasks/entries.js";
import { useRead } from "../reads/use-read.js";

import type { Props } from "./items.js";

/** A row of the version menu. */
export const row = "flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left";

/** A changed row's icon, name and how many files it changes. */
const rowWords = (icon: "task" | "folder", name: string, files: number) => (
  <>
    <Icon name={icon} className="mt-0.5" />
    <span className="font-bold">{name}</span>
    <span className="ml-auto flex-none text-[12.5px] text-muted-foreground">{fileCount(files)}</span>
  </>
);

/**
 * The draft's changes, by the task of the working state that owns each file, a listed task's row opening its Code tab;
 * the files no task owns; and Revert all, under the rows, which scroll.
 */
export function Changes({ answer, draft, opens, close }: Props) {
  const tasks = useRead(() => get<TasksAnswer>("/tasks"), String(opens) + " " + (answer.commit ?? ""));
  const changed = tasks.data && changedTasks(draft.files, tasks.data.tasks);
  return (
    <div className="mt-1 flex min-h-0 flex-col border-t border-hairline pt-1.5">
      <h3 className="px-2.5 pt-1 pb-1 text-[12.5px] font-bold text-ink-2">Changed in the draft</h3>
      {changed === undefined ? (
        <div className="px-2.5 py-2 text-[12.5px]">
          <Reading what="The tasks" error={tasks.error} onRetry={tasks.reload} />
        </div>
      ) : (
        <>
          <div className="min-h-0 overflow-y-auto">
            {changed.rows.map(({ name, count: files, listed }) =>
              listed ? (
                <a
                  key={name}
                  role="menuitem"
                  href={taskHash(name) + "/code"}
                  className={row + " hover:bg-accent"}
                  onClick={close}
                >
                  {rowWords("task", name, files)}
                </a>
              ) : (
                <div key={name} className={row}>
                  {rowWords("task", name, files)}
                </div>
              ),
            )}
            {changed.other > 0 && <div className={row}>{rowWords("folder", "Other files", changed.other)}</div>}
          </div>
          <RevertAll count={draft.files.size} tasks={changed.rows.length} close={close} />
        </>
      )}
    </div>
  );
}
