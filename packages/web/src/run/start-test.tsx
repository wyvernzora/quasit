import type { RunSummary } from "@quasit/api";

import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { taskHash } from "../routes/hashes.js";
import { openedText, openFromRun } from "../task/test-panel/source.js";
import { useWorkingTasks } from "../tasks/working.js";
import { useSay } from "../controls/toast.js";

import { testRefusal } from "./test-refusal.js";

/**
 * The run page's button that opens the run's task on its Code tab with the test panel set to the run: its input, and
 * its recorded answers offered as pins. It sends nothing; a toast says so. While the task's page has no test panel it is
 * disabled, with why.
 */
export function StartTest({ run }: { readonly run: RunSummary }) {
  const say = useSay();
  const refusal = testRefusal(run.task, useWorkingTasks().data);
  return (
    <ConsoleButton
      look="goOutline"
      disabled={refusal !== undefined}
      title={refusal}
      onClick={() => {
        openFromRun(run.task, run.runId);
        location.hash = taskHash(run.task) + "/code";
        say(openedText(run.runId), "info");
      }}
    >
      <Icon name="play" />
      Start a test from this run
    </ConsoleButton>
  );
}
