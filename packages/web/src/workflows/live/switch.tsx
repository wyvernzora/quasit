import { useState } from "react";

import { useSay } from "../../controls/toast.js";
import { live } from "../../saved/members.js";
import { changeEntry, type EntryChanged, isChanging } from "../change/entry.js";
import { reasonsOf } from "../change/faults.js";
import { Question } from "../change/question.js";
import { sameJson } from "../../workflow/config/conflict.js";

import { doesText, type LiveWorkflow } from "./entries.js";

export const switchAction = (workflowId: string) => "switch/" + workflowId;

/** Switch a workflow to what it is not. One that changed otherwise since it was shown is not switched on. */
export const switchWorkflow = (shown: LiveWorkflow) =>
  changeEntry(switchAction(shown.workflowId), ({ workflows }) => {
    const { workflowId, enabled } = shown;
    const now = workflows.find(one => one.workflowId === workflowId);
    const intent = enabled ? "restrict" : "configure";
    const isAsShown = [shown, { ...shown, enabled: true }].some(one => sameJson(now, one));
    return now && (enabled || isAsShown)
      ? { intent, changes: [{ op: "switchWorkflow", workflowId, enabled: !enabled }] }
      : undefined;
  });

const stoppedText = "The settings changed elsewhere, so the switch was not applied. Check it and try again.";

/** What a toast says came of it, or nothing where nobody knows. */
export function switchedText({ workflowId, name, enabled }: LiveWorkflow, settled: EntryChanged | undefined) {
  if (settled?.state === "refused") {
    return name + " was not switched. " + reasonsOf(settled.error, workflowId);
  }
  if (settled?.state === "conflict") {
    return stoppedText;
  }
  return settled && name + " is " + (enabled ? "off" : "on") + " now. Applies at once; nothing to publish.";
}

/** What a toast says where nobody can be told what a workflow would do, as its tasks are not read. */
const unreadText = (name: string, error: string | undefined) =>
  name +
  " was not switched on, since the tasks that it starts " +
  (error === undefined ? "are still being read. Try again in a moment." : "could not be read: " + error);

/** The question about a workflow as it was when its switch was pressed. */
interface Asked {
  readonly workflow: LiveWorkflow;
  readonly text: string;
}

/** The switch of workflows, with the question that it asks before one goes live. */
export function useSwitch() {
  const say = useSay();
  const [asked, setAsked] = useState<Asked>();
  const send = (workflow: LiveWorkflow) => {
    void switchWorkflow(workflow).then(settled => {
      setAsked(now => (now?.workflow === workflow ? undefined : now));
      const told = switchedText(workflow, settled);
      if (told !== undefined) {
        say(told, settled?.state === "completed" ? "now" : "info");
      }
    });
  };
  const ask = (workflow: LiveWorkflow) => {
    const { value, error } = live.snapshot();
    if (value) {
      setAsked({ workflow, text: "It goes live at once: it " + doesText(workflow, value.tasks) + "." });
    } else {
      say(unreadText(workflow.name, error), "info");
    }
  };
  const toggle = (workflow: LiveWorkflow) => {
    // The switch is not disabled meanwhile, since it would lose the focus.
    if (!isChanging(switchAction(workflow.workflowId))) {
      (workflow.enabled ? send : ask)(workflow);
    }
  };
  const leave = () => {
    setAsked(undefined);
  };
  return { question: asked && switchQuestion(asked, send, leave), toggle, askedId: asked?.workflow.workflowId };
}

const switchQuestion = ({ workflow, text }: Asked, send: (workflow: LiveWorkflow) => void, onNo: () => void) => (
  <Question
    key={workflow.workflowId}
    title={"Switch " + workflow.name + " on?"}
    yes="Switch on"
    no="Leave it off"
    action={switchAction(workflow.workflowId)}
    what={workflow.name + " was switched"}
    onYes={() => {
      send(workflow);
    }}
    {...{ text, onNo }}
  />
);
