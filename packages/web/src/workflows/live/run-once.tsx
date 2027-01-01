import { Icon } from "../../controls/icon.js";
import { useSay } from "../../controls/toast.js";
import { shortRun } from "../../runs/words.js";
import { commandOf, startRun } from "../../saved/command.js";
import { live } from "../../saved/members.js";
import { settings } from "../../saved/settings.js";
import { shortName } from "../../tasks/sets.js";
import { sameJson } from "../../workflow/config/conflict.js";
import { reasonsOf } from "../change/faults.js";
import { WaitingButton } from "../change/waiting-button.js";

import type { LiveWorkflow } from "./entries.js";

export const runAction = (workflowId: string) => "run/" + workflowId;

/** Whether the workflow is still as it was shown, so that a run of it was of that. */
async function isStill(shown: LiveWorkflow) {
  await settings.refresh();
  const { value: now, error } = settings.snapshot();
  const stored = now?.workflows.find(({ workflowId }) => workflowId === shown.workflowId);
  return error === undefined && sameJson(stored, shown);
}

/** Start one run of a workflow by hand. Answers what a toast says came of it, or nothing where nobody knows. */
export async function runOnce(shown: LiveWorkflow) {
  const { workflowId, name, taskId } = shown;
  const settled = await startRun(runAction(workflowId), { kind: "workflow", workflowId });
  if (settled?.state === "refused") {
    return { kind: "info" as const, text: name + " did not run: " + reasonsOf(settled.error, workflowId) };
  }
  if (!settled) {
    return undefined;
  }
  const started = "Started " + shortRun(settled.answer.result.runId) + " of ";
  const task = live.snapshot().value?.tasks.get(taskId);
  // The server starts a workflow as it is by then, which nothing in the request can hold it to.
  const text =
    task && (await isStill(shown))
      ? shortName(task.name) + " by hand, with " + name + "’s input. The schedule is unchanged."
      : name + " by hand. Its run tells which task and input it had.";
  return { kind: "now" as const, text: started + text };
}

interface Props {
  readonly workflow: LiveWorkflow;
  readonly small?: boolean;
}

/** The button that runs a workflow once now, switched on or not. One that polls has none. */
export function RunOnceButton({ workflow, small = false }: Props) {
  const say = useSay();
  const isIdle = commandOf(runAction(workflow.workflowId)).useSnapshot() === "idle";
  if (workflow.producer.kind === "poll") {
    return null;
  }
  const run = () => {
    void runOnce(workflow).then(told => {
      if (told) {
        say(told.text, told.kind);
      }
    });
  };
  return (
    <WaitingButton
      look="now"
      small={small}
      aria-label={"Run " + workflow.name + " once now"}
      isWaiting={!isIdle}
      onClick={run}
    >
      <Icon name="now" />
      Run once now
    </WaitingButton>
  );
}
