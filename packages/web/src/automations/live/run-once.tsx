import { Icon } from "../../controls/icon.js";
import { useSay } from "../../controls/toast.js";
import { shortRun } from "../../runs/words.js";
import { commandOf, startRun } from "../../saved/command.js";
import { live } from "../../saved/members.js";
import { settings } from "../../saved/settings.js";
import { sameJson } from "../../automation/config/conflict.js";
import { reasonsOf } from "../change/faults.js";
import { WaitingButton } from "../change/waiting-button.js";

import type { LiveAutomation } from "./entries.js";

export const runAction = (automationId: string) => "run/" + automationId;

/** Whether the automation is still as it was shown, so that a run of it was of that. */
async function isStill(shown: LiveAutomation) {
  await settings.refresh();
  const { value: now, error } = settings.snapshot();
  const stored = now?.automations.find(({ automationId }) => automationId === shown.automationId);
  return error === undefined && sameJson(stored, shown);
}

/** Start one run of an automation by hand. Answers what a toast says came of it, or nothing where nobody knows. */
export async function runOnce(shown: LiveAutomation) {
  const { automationId, name, taskId } = shown;
  const settled = await startRun(runAction(automationId), { kind: "automation", automationId });
  if (settled?.state === "refused") {
    return { kind: "info" as const, text: name + " did not run: " + reasonsOf(settled.error, automationId) };
  }
  if (!settled) {
    return undefined;
  }
  const started = "Started " + shortRun(settled.answer.result.runId) + " of ";
  const task = live.snapshot().value?.tasks.get(taskId);
  // The server starts an automation as it is by then, which nothing in the request can hold it to.
  const text =
    task && (await isStill(shown))
      ? task.name + " by hand, with " + name + "’s input. The schedule is unchanged."
      : name + " by hand. Its run tells which task and input it had.";
  return { kind: "now" as const, text: started + text };
}

interface Props {
  readonly automation: LiveAutomation;
  readonly small?: boolean;
}

/** The button that runs an automation once now, switched on or not. One that polls has none. */
export function RunOnceButton({ automation, small = false }: Props) {
  const say = useSay();
  const isIdle = commandOf(runAction(automation.automationId)).useSnapshot() === "idle";
  if (automation.producer.kind === "poll") {
    return null;
  }
  const run = () => {
    void runOnce(automation).then(told => {
      if (told) {
        say(told.text, told.kind);
      }
    });
  };
  return (
    <WaitingButton
      look="now"
      small={small}
      aria-label={"Run " + automation.name + " once now"}
      isWaiting={!isIdle}
      onClick={run}
    >
      <Icon name="now" />
      Run once now
    </WaitingButton>
  );
}
