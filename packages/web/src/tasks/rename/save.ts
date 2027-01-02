import type { SaveRequest } from "@quasit/api/internal";

import { ApiError } from "../../api/client.js";
import type { Ending } from "../../cases/edits.js";
import { failedPrecondition, inTurn, saveToDraft } from "../../draft/save.js";
import { writeFailure } from "../../draft/words.js";
import type { Members, NamedTask } from "../../saved/members.js";
import { placeErrors, type TaskPlace } from "../create/name.js";
import { chosenName, chosenSet } from "../set-choice.js";
import { setText, shortName } from "../sets.js";

/** The command that gives a task or a set another name, or a task another set, by the ID of either. */
export const labelAction = (id: string) => "label/" + id;

/** Why a task cannot be in this place, which one of the others can have. */
export const placeErrorsOf = (taskId: string, place: TaskPlace, tasks: Members["tasks"]) =>
  placeErrors(
    place,
    [...tasks.values()].filter(task => task.taskId !== taskId),
  );

/** The commands that have sent something of which nobody knows whether it was carried out, and no save since. */
const unsure = new Set<string>();

/** Whether what was seen before such a command tells nothing any more of what it gives a name or a set to. */
export const isUnsure = (action: string) => unsure.has(action);

/** What gives a task that was seen so this name and this set, which is nothing where it surely has both. */
export function placeEdits({ taskId, ...seen }: NamedTask, { name, set }: TaskPlace): SaveRequest["edits"] {
  const { setId, edits } = chosenSet(set);
  const isWhole = isUnsure(labelAction(taskId));
  return [
    ...edits,
    ...(isWhole || name !== shortName(seen.name) ? [{ op: "renameTask" as const, taskId, name }] : []),
    ...(isWhole || setId !== seen.setId ? [{ op: "moveTask" as const, taskId, setId }] : []),
  ];
}

/** What a save of these edits gave a task. Nothing is told of the other, which somebody else can have changed. */
export function placeText(edits: SaveRequest["edits"], { name, set }: TaskPlace) {
  const isSent = (op: string) => edits.some(edit => edit.op === op);
  const parts = [
    ...(isSent("renameTask") ? ["is called " + name] : []),
    ...(isSent("moveTask") ? ["is in the set " + setText(chosenName(set))] : []),
  ];
  return "The task " + parts.join(" and ") + " now.";
}

const refusals = new Map<unknown, string>([
  ["absentName", "The set has a task with that name already."],
  ["absentSetName", "There is a set with that name already."],
  ["unknown_task", "The task is not there any more."],
  ["unknown_set", "The set is not there any more."],
  ["set_not_empty", "Something is in the set by now, so it was not deleted."],
]);

function refusalText(error: unknown) {
  const reason = failedPrecondition(error) ?? (error instanceof ApiError ? error.details.reason : undefined);
  return refusals.get(reason) ?? writeFailure(error);
}

/** Save these edits, if there are any, with no regard to what is typed of a task. */
export async function saveLabels(action: string, edits: SaveRequest["edits"]): Promise<Ending> {
  if (edits.length === 0) {
    return "saved";
  }
  const settled = await inTurn(action, () => saveToDraft(action, { edits, versions: [] }));
  if (!settled) {
    unsure.add(action);
    return undefined;
  }
  if (settled.state === "refused") {
    return { refusal: refusalText(settled.error) };
  }
  unsure.delete(action);
  return "saved";
}
