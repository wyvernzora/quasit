import { useState } from "react";

import { useSay } from "../../controls/toast.js";
import { live } from "../../saved/members.js";
import { changeEntry, type EntryChanged, isChanging } from "../change/entry.js";
import { reasonsOf } from "../change/faults.js";
import { Question } from "../change/question.js";
import { sameJson } from "../../automation/config/conflict.js";

import { doesText, type LiveAutomation } from "./entries.js";

export const switchAction = (automationId: string) => "switch/" + automationId;

/** Switch an automation to what it is not. One that changed otherwise since it was shown is not switched on. */
export const switchAutomation = (shown: LiveAutomation) =>
  changeEntry(switchAction(shown.automationId), ({ automations }) => {
    const { automationId, enabled } = shown;
    const now = automations.find(one => one.automationId === automationId);
    const intent = enabled ? "restrict" : "configure";
    const isAsShown = [shown, { ...shown, enabled: true }].some(one => sameJson(now, one));
    return now && (enabled || isAsShown)
      ? { intent, changes: [{ op: "switchAutomation", automationId, enabled: !enabled }] }
      : undefined;
  });

const stoppedText = "The settings changed elsewhere, so the switch was not applied. Check it and try again.";

/** What a toast says came of it, or nothing where nobody knows. */
export function switchedText({ automationId, name, enabled }: LiveAutomation, settled: EntryChanged | undefined) {
  if (settled?.state === "refused") {
    return name + " was not switched. " + reasonsOf(settled.error, automationId);
  }
  if (settled?.state === "conflict") {
    return stoppedText;
  }
  return settled && name + " is " + (enabled ? "off" : "on") + " now. Applies at once; nothing to publish.";
}

/** What a toast says where nobody can be told what an automation would do, as its tasks are not read. */
const unreadText = (name: string, error: string | undefined) =>
  name +
  " was not switched on, since the tasks that it starts " +
  (error === undefined ? "are still being read. Try again in a moment." : "could not be read: " + error);

/** The question about an automation as it was when its switch was pressed. */
interface Asked {
  readonly automation: LiveAutomation;
  readonly text: string;
}

/** The switch of automations, with the question that it asks before one goes live. */
export function useSwitch() {
  const say = useSay();
  const [asked, setAsked] = useState<Asked>();
  const send = (automation: LiveAutomation) => {
    void switchAutomation(automation).then(settled => {
      setAsked(now => (now?.automation === automation ? undefined : now));
      const told = switchedText(automation, settled);
      if (told !== undefined) {
        say(told, settled?.state === "completed" ? "now" : "info");
      }
    });
  };
  const ask = (automation: LiveAutomation) => {
    const { value, error } = live.snapshot();
    if (value) {
      setAsked({ automation, text: "It goes live at once: it " + doesText(automation, value.tasks) + "." });
    } else {
      say(unreadText(automation.name, error), "info");
    }
  };
  const toggle = (automation: LiveAutomation) => {
    // The switch is not disabled meanwhile, since it would lose the focus.
    if (!isChanging(switchAction(automation.automationId))) {
      (automation.enabled ? send : ask)(automation);
    }
  };
  const leave = () => {
    setAsked(undefined);
  };
  return { question: asked && switchQuestion(asked, send, leave), toggle, askedId: asked?.automation.automationId };
}

const switchQuestion = ({ automation, text }: Asked, send: (automation: LiveAutomation) => void, onNo: () => void) => (
  <Question
    key={automation.automationId}
    title={"Switch " + automation.name + " on?"}
    yes="Switch on"
    no="Leave it off"
    action={switchAction(automation.automationId)}
    what={automation.name + " was switched"}
    onYes={() => {
      send(automation);
    }}
    {...{ text, onNo }}
  />
);
