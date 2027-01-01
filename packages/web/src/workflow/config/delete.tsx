import { useState } from "react";

import { useSay } from "../../controls/toast.js";
import { settings } from "../../saved/settings.js";
import { changeEntry, type EntryChanged } from "../../workflows/change/entry.js";
import { reasonsOf } from "../../workflows/change/faults.js";
import { Question } from "../../workflows/change/question.js";
import { useFormCommand } from "../../workflows/change/use-form.js";
import type { LiveWorkflow } from "../../workflows/live/entries.js";

import { sameJson } from "./conflict.js";
import { goFrom } from "./save.js";

/** Delete a workflow as it was shown. */
export const deleteWorkflow = (shown: LiveWorkflow, action: string) =>
  changeEntry(action, ({ workflows }) => {
    const { workflowId } = shown;
    const now = workflows.find(one => one.workflowId === workflowId);
    return sameJson(now, shown) ? { intent: "restrict", changes: [{ op: "removeWorkflow", workflowId }] } : undefined;
  });

/** What the question is about, and why it was not done. */
interface Asked {
  readonly asked: LiveWorkflow;
  readonly why?: string;
}

/** Why a workflow was not deleted and what to ask about then, or nothing if it was deleted. */
export function notDeleted(settled: EntryChanged | undefined, asked: LiveWorkflow): Asked | undefined {
  const { workflowId } = asked;
  if (settled?.state === "refused") {
    return { asked, why: "It was not deleted. " + reasonsOf(settled.error, workflowId) };
  }
  if (settled?.state === "conflict") {
    const stored = settings.snapshot().value?.workflows.find(one => one.workflowId === workflowId);
    return stored
      ? { asked: stored, why: "It changed on the server, so it was not deleted. Look at it, then delete it again." }
      : { asked, why: "It is not there any more." };
  }
  return settled ? undefined : { asked, why: "It is not known whether it was deleted." };
}

interface Props {
  /** The workflow as it is when the question is asked, which is the one that is deleted. */
  readonly workflow: LiveWorkflow;
  readonly onKeep: () => void;
  readonly onDeleted: () => void;
}

/** The question before a workflow is deleted, whose yes opens the list and says so, or tells why it was not. */
export function DeleteConfirm({ workflow, onKeep, onDeleted }: Props) {
  const say = useSay();
  const [{ asked, why }, setShown] = useState<Asked>({ asked: workflow });
  const { workflowId, name } = asked;
  const { action, send } = useFormCommand("delete", workflowId);
  const remove = async () => {
    const from = location.hash;
    const left = notDeleted(await send(() => deleteWorkflow(asked, action)), asked);
    if (left) {
      setShown(left);
      say("Workflow " + name + ": " + (left.why ?? ""), "info");
    } else {
      onDeleted();
      goFrom(from, "#workflows");
      say("Deleted workflow " + name + ". Its runs stay in Runs. Its task is unchanged.");
    }
  };
  return (
    <Question
      isRemoval
      title={"Delete " + name + "?"}
      text={why ?? "It stops at once. Its runs stay in Runs, and its task is not changed."}
      yes="Delete workflow"
      no="Keep it"
      what={name + " was deleted"}
      onYes={() => void remove()}
      onNo={onKeep}
      action={action}
    />
  );
}
