import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import type { Problem, Workflow } from "../settings/document.js";
import { statusLook } from "../runs/status.js";
import { RunStatus } from "../runs/status-mark.js";

import type { NewestRun } from "./live/newest.js";
import { useRunningOnce } from "./run-once.js";
import { lastRunText, type TriggerWords } from "./words.js";

/** A trigger in words, a schedule's expression in the code face. */
export function TriggerText({ words }: { readonly words: TriggerWords }) {
  if ("text" in words) {
    return words.text;
  }
  return (
    <>
      <code className="font-mono text-[12.5px]">{words.cron}</code>, {words.zone}
    </>
  );
}

/**
 * A workflow's newest run: its status, in words for a screen reader alone, with when it started, the time alone for a run of today, "Not yet" before its
 * first, a dash until it is read.
 */
export function LastRun({ run, now }: { readonly run: NewestRun | undefined; readonly now: number }) {
  if (run === undefined) {
    return "—";
  }
  if (run === null) {
    return <RunStatus status="notrun" text="Not yet" />;
  }
  return (
    <>
      <span className="sr-only">{statusLook(run.status).word}, </span>
      <RunStatus status={run.status} text={lastRunText(run.startedAt, now)} />
    </>
  );
}

interface RunOnceProps {
  readonly workflow: Workflow;
  /** What the server cannot run of the workflow, which keeps the button disabled and says why. */
  readonly problem: Problem | undefined;
  readonly small?: boolean;
  readonly onRun: (workflow: Workflow) => void;
}

/**
 * The button that runs a workflow once now, outside its schedule; a switched-off workflow can be run once too. It is
 * disabled while the server has not answered the last press.
 */
export function RunOnceButton({ workflow, problem, small = false, onRun }: RunOnceProps) {
  const running = useRunningOnce(workflow.id);
  return (
    <ConsoleButton
      look="now"
      small={small}
      aria-label={"Run " + workflow.name + " once now"}
      disabled={problem !== undefined || running}
      title={problem?.message}
      onClick={() => {
        onRun(workflow);
      }}
    >
      <Icon name="now" />
      Run once now
    </ConsoleButton>
  );
}
