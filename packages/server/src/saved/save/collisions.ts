import { SaveRefusal } from "../commands/refusal.js";
import type { ObjectId } from "../identity/ids.js";

import type { SavedMembers } from "./membership.js";
import type { FailedPrecondition } from "./preconditions.js";
import type { ProposedDraft } from "./proposed.js";

interface Holder {
  readonly id: string;
  /** What another may not come to: the name of a set, or that of a task or a case among those beside it. */
  readonly key: string;
}

/**
 * Of the first key that something comes to and another has, the one that had it already. Two that both come to it
 * refuse the request. Two that had it before are left alone.
 */
export function earlierHolder(proposed: readonly Holder[], saved: readonly Holder[]) {
  const before = new Map(saved.map(({ id, key }) => [id, key]));
  for (const holders of Map.groupBy(proposed, ({ key }) => key).values()) {
    const earlier = holders.filter(({ id, key }) => before.get(id) === key);
    if (holders.length > 1 && earlier.length < holders.length) {
      if (!earlier[0]) {
        throw new SaveRefusal("duplicate", "/edits");
      }
      return earlier[0].id;
    }
  }
  return undefined;
}

const caseKey = ({ taskId, name }: { readonly taskId: ObjectId; readonly name: string }) =>
  JSON.stringify([taskId, name]);

/** The name of another case that the edits would take. Refuses edits that leave a case without its task. */
export function takenCaseName(proposed: ProposedDraft, draft: SavedMembers): FailedPrecondition | undefined {
  const cases = [...proposed.cases];
  if (cases.some(([, { taskId }]) => !proposed.tasks.has(taskId))) {
    throw new SaveRefusal("ownerless", "/edits");
  }
  const caseId = earlierHolder(
    cases.map(([id, one]) => ({ id, key: caseKey(one) })),
    draft.cases.map(one => ({ id: one.id, key: caseKey(one) })),
  );
  const holder = proposed.cases.get(caseId ?? "");
  return holder && caseId !== undefined
    ? { precondition: "absentCaseName", taskId: holder.taskId, name: holder.name, actual: caseId }
    : undefined;
}
