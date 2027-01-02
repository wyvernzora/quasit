import type { ToldRun } from "@quasit/api/internal";

import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { useSay } from "../controls/toast.js";
import { tabHash } from "../routes/hashes.js";
import { draft } from "../saved/members.js";
import { runSource } from "../task/test-panel/recorded.js";
import { openedText, openFromRun } from "../task/test-panel/source.js";

/** What a test of the run's task takes from it, or why none can start from it. */
function testFrom(told: ToldRun, tasks: ReadonlyMap<string, unknown> | undefined) {
  const source = runSource(told);
  const { selection } = told;
  if (!source || selection.state === "unproven") {
    return { title: "The task and the input of this run are not both told, so no test can start from it." };
  }
  const { rootTaskId: taskId } = selection;
  return tasks?.has(taskId) === false
    ? { title: "The draft does not have the task of this run any more, so it cannot be tested." }
    : { taskId, source };
}

/**
 * The run page's button that opens the run's task on its Code tab with the test panel set to the run: its input, and
 * its recorded answers offered as pins. It sends nothing; a toast says so.
 */
export function StartTest({ told }: { readonly told: ToldRun }) {
  const say = useSay();
  const { taskId, source, title } = testFrom(told, draft.useSnapshot().value?.tasks);
  return (
    <ConsoleButton
      look="goOutline"
      disabled={source === undefined}
      title={title}
      onClick={() => {
        if (source) {
          openFromRun(taskId, source);
          location.hash = tabHash(taskId, "code");
          say(openedText(source.runId), "info");
        }
      }}
    >
      <Icon name="play" />
      Start a test from this run
    </ConsoleButton>
  );
}
