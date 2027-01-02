import { useState } from "react";

import { useSay } from "../../controls/toast.js";
import { settings } from "../../saved/settings.js";
import { changeEntry, type EntryChanged } from "../../automations/change/entry.js";
import { reasonsOf } from "../../automations/change/faults.js";
import { Question } from "../../automations/change/question.js";
import { useFormCommand } from "../../automations/change/use-form.js";
import type { LiveAutomation } from "../../automations/live/entries.js";

import { sameJson } from "./conflict.js";
import { goFrom } from "./save.js";

/** Delete an automation as it was shown. */
export const deleteAutomation = (shown: LiveAutomation, action: string) =>
  changeEntry(action, ({ automations }) => {
    const { automationId } = shown;
    const now = automations.find(one => one.automationId === automationId);
    return sameJson(now, shown)
      ? { intent: "restrict", changes: [{ op: "removeAutomation", automationId }] }
      : undefined;
  });

/** What the question is about, and why it was not done. */
interface Asked {
  readonly asked: LiveAutomation;
  readonly why?: string;
}

/** Why an automation was not deleted and what to ask about then, or nothing if it was deleted. */
export function notDeleted(settled: EntryChanged | undefined, asked: LiveAutomation): Asked | undefined {
  const { automationId } = asked;
  if (settled?.state === "refused") {
    return { asked, why: "It was not deleted. " + reasonsOf(settled.error, automationId) };
  }
  if (settled?.state === "conflict") {
    const stored = settings.snapshot().value?.automations.find(one => one.automationId === automationId);
    return stored
      ? { asked: stored, why: "It changed on the server, so it was not deleted. Look at it, then delete it again." }
      : { asked, why: "It is not there any more." };
  }
  return settled ? undefined : { asked, why: "It is not known whether it was deleted." };
}

interface Props {
  /** The automation as it is when the question is asked, which is the one that is deleted. */
  readonly automation: LiveAutomation;
  readonly onKeep: () => void;
  readonly onDeleted: () => void;
}

/** The question before an automation is deleted, whose yes opens the list and says so, or tells why it was not. */
export function DeleteConfirm({ automation, onKeep, onDeleted }: Props) {
  const say = useSay();
  const [{ asked, why }, setShown] = useState<Asked>({ asked: automation });
  const { automationId, name } = asked;
  const { action, send } = useFormCommand("delete", automationId);
  const remove = async () => {
    const from = location.hash;
    const left = notDeleted(await send(() => deleteAutomation(asked, action)), asked);
    if (left) {
      setShown(left);
      say("Automation " + name + ": " + (left.why ?? ""), "info");
    } else {
      onDeleted();
      goFrom(from, "#automations");
      say("Deleted automation " + name + ". Its runs stay in Runs. Its task is unchanged.");
    }
  };
  return (
    <Question
      isRemoval
      title={"Delete " + name + "?"}
      text={why ?? "It stops at once. Its runs stay in Runs, and its task is not changed."}
      yes="Delete automation"
      no="Keep it"
      what={name + " was deleted"}
      onYes={() => void remove()}
      onNo={onKeep}
      action={action}
    />
  );
}
