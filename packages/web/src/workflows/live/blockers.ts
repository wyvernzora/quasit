import type { SavedWorkflowState } from "@quasit/api/internal";

import { counted } from "../../notifications/words.js";
import { type Open, openAt } from "../../notifications/rows.js";
import { connectionHash, taskHash } from "../../routes/hashes.js";
import { sentence } from "../change/faults.js";

type Blocker = SavedWorkflowState["blockers"][number];

/** What a live task, a workflow or a connection is called, by its ID. */
export type NameOf = (id: string) => string | undefined;

/** One thing that is wrong, and where it is repaired if that is not with the workflow itself. */
export interface Reason {
  readonly text: string;
  readonly open?: Open | undefined;
}

const passing: readonly string[] = ["closed", "changed"];

/** Whether somebody has to do something about it. The rest passes by itself. */
export const isLasting = (code: string) => !passing.includes(code);

/** Whether the server may be about to end it, as after a new version of it. It is told all the same, as it can fail. */
export const canPass = (code: string) => !isLasting(code) || ["unprepared_task", "not_checked"].includes(code);

/** Whether it is wrong in the workflow: what it gives its task, or that it names something that is gone. */
const isOfWorkflow = (code: string) =>
  code.startsWith("input_") || ["unrecordable", "unknown_task", "unknown_connection"].includes(code);

/** The page of the connection or the task at fault, unless the fault is in the workflow. */
export function pageOf({ kind, id, code }: Pick<Blocker, "kind" | "id" | "code">, nameOf: NameOf): Open | undefined {
  const text = nameOf(id) ?? kind;
  const pages = { connection: openAt(text, connectionHash(id)), task: openAt(text, taskHash(id)) };
  return isOfWorkflow(code) ? undefined : pages[kind as keyof typeof pages];
}

/** A reason about something of this kind that has no name here. */
export const unnamedText = (code: string, kind: string, tool?: string) =>
  sentence(code, "a " + kind, tool).replace(/^a /, "A ");

const textOf = ({ code, kind, tool }: Blocker, name: string | undefined) =>
  name === undefined ? unnamedText(code, kind, tool) : sentence(code, name, tool);

/** Why a workflow cannot be started or polled, each reason once. What passes by itself is no reason. */
export function reasonsFor(
  { workflowId, blockers, omitted }: Pick<SavedWorkflowState, "workflowId" | "blockers" | "omitted">,
  nameOf: NameOf,
): readonly Reason[] {
  const reasons = blockers
    .filter(({ code }) => isLasting(code))
    .map((one): Reason => ({
      text: textOf(one, one.id === workflowId ? "It" : nameOf(one.id)),
      open: pageOf(one, nameOf),
    }));
  // The same can be found in the settings and in what a start would be given.
  const distinct = [...new Map(reasons.map(reason => [reason.text, reason])).values()];
  return distinct.length > 0 && omitted > 0
    ? [...distinct, { text: counted(omitted, "more thing blocks it.", "more things block it.") }]
    : distinct;
}
