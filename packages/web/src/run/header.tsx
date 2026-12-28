import type { RunSummary } from "../api/client.js";
import { Chip } from "../controls/chip.js";
import { ConsoleButton } from "../controls/button.js";
import type { Payload } from "../trace/events.js";
import { Icon } from "../controls/icon.js";
import { PageHeader } from "../controls/page-header.js";
import { statusLook } from "../runs/status.js";
import { runHash, taskHash } from "../routes/hashes.js";
import { shortRun } from "../runs/words.js";

import { StartTest } from "./start-test.js";
import { runAgain } from "./again.js";
import { SubLine } from "./sub-line.js";
import { rerun, stillOn, useRerunFailure, useRerunning } from "./rerun.js";

interface Props {
  readonly run: RunSummary;
  /** The input the run's root call recorded, which running it again sends. */
  readonly input: Payload | undefined;
}

function rerunAndOpen(run: RunSummary, input: Payload | undefined) {
  void rerun(run, input?.value).then(outcome => {
    if ("runId" in outcome && stillOn(run.runId, location.hash)) {
      location.hash = runHash(outcome.runId);
    }
  });
}

function headerActions(run: RunSummary, again: ReturnType<typeof runAgain>, start: () => void) {
  return (
    <>
      <ConsoleButton
        onClick={() => {
          location.hash = taskHash(run.task);
        }}
      >
        <Icon name="task" />
        Open task
      </ConsoleButton>
      <StartTest run={run} />
      <ConsoleButton disabled={!again.enabled} title={again.title} onClick={start}>
        Run again
      </ConsoleButton>
    </>
  );
}

/**
 * The top of a run's page: the breadcrumb back to the runs, the run's short ID with its status, the sub-line, and the
 * buttons that open its task, open its task's test panel with this run's input and answers, which sends nothing, and
 * run it again. Running again starts a run of the same task with the same input and
 * opens it while the run's page is still in view; the button is disabled while that request is in flight, also after
 * leaving the page and opening it again, so one press starts one run. What a request that started no run failed with
 * is shown under the header, also when the page was left and opened again while it waited.
 */
export function RunPageHeader({ run, input }: Props) {
  const error = useRerunFailure(run.runId);
  const starting = useRerunning(run.runId);
  const again = runAgain(run, input, starting);
  const look = statusLook(run.status);
  const start = () => {
    if (starting) {
      return;
    }
    rerunAndOpen(run, input);
  };
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Runs", href: "#runs" }, { label: shortRun(run.runId) }]}
        title={"Run " + shortRun(run.runId)}
        titleHint={run.runId}
        chips={
          <Chip icon={look.icon} className={look.chip}>
            {look.word}
          </Chip>
        }
        actions={headerActions(run, again, start)}
        sub={<SubLine run={run} />}
      />
      {error !== undefined && <p className="text-bad">{error}</p>}
    </>
  );
}
