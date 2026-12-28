import type { RunSummary } from "../api/client.js";
import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { taskHash } from "../routes/hashes.js";
import { openedText, openFromRun } from "../task/test-panel/source.js";
import { useSay } from "../controls/toast.js";

/**
 * The run page's button that opens the run's task on its Code tab with the test panel set to the run: its input, and
 * its recorded answers offered as pins. It sends nothing; a toast says so.
 */
export function StartTest({ run }: { readonly run: RunSummary }) {
  const say = useSay();
  return (
    <ConsoleButton
      look="goOutline"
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
