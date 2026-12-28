import type { RunSummary } from "../api/client.js";
import { Chip } from "../controls/chip.js";
import { ConsoleButton } from "../controls/button.js";
import type { Payload } from "../trace/events.js";
import { Icon } from "../controls/icon.js";
import { PageHeader } from "../controls/page-header.js";
import { statusLook } from "../runs/status.js";
import { runHash, taskHash } from "../routes/hashes.js";
import { formatDuration } from "../format/durations.js";
import { shortRun, startedByLine, startedText, versionOf } from "../runs/words.js";
import { shortName } from "../tasks/sets.js";
import { TextLink } from "../controls/text-link.js";

import { StartTest } from "./start-test.js";
import { runAgain } from "./again.js";
import { rerun, stillOn, useRerunFailure, useRerunning } from "./rerun.js";

interface Props {
  readonly run: RunSummary;
  /** The input the run's root call recorded, which running it again sends. */
  readonly input: Payload | undefined;
}

/** The run's sub-line: its task, who started it, when, how long it took and the version it ran. */
function SubLine({ run }: { readonly run: RunSummary }) {
  const now = Date.now();
  const by = startedByLine(run);
  const version = versionOf(run);
  const took = run.endedAt ?? (run.status === "running" ? now : undefined);
  const parts = [
    startedText(run.startedAt, now),
    ...(took === undefined ? [] : ["took " + formatDuration(Math.max(0, took - run.startedAt))]),
    ...(version === undefined ? [] : ["draft" in version ? "a draft" : "commit " + version.commit]),
  ];
  return (
    <>
      <span title={run.task}>{shortName(run.task)}</span> · {by.text}
      {by.run !== undefined && (
        <TextLink href={runHash(by.run)} title={by.run}>
          {shortRun(by.run)}
        </TextLink>
      )}
      {parts.map(part => " · " + part).join("")}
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
    void rerun(run, input?.value).then(outcome => {
      if ("runId" in outcome && stillOn(run.runId, location.hash)) {
        location.hash = runHash(outcome.runId);
      }
    });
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
        actions={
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
        }
        sub={<SubLine run={run} />}
      />
      {error !== undefined && <p className="text-bad">{error}</p>}
    </>
  );
}
