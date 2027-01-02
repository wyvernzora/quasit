import { SaveRefusal } from "../commands/refusal.js";
import type { ObjectId } from "../identity/ids.js";

import type { SavedMembers } from "./membership.js";
import type { FailedPrecondition } from "./preconditions.js";
import type { ProposedDraft } from "./proposed.js";

interface Holder<Id extends string> {
  readonly id: Id;
  /** What nothing else may have: a task's name, or a case's among those of its task. */
  readonly key: string;
}

const caseKey = ({ taskId, name }: { readonly taskId: ObjectId; readonly name: string }) =>
  JSON.stringify([taskId, name]);

/** Of the first name that two would have, the one that had it already. Two that both come to it refuse the request. */
function earlierHolder<Id extends string>(proposed: readonly Holder<Id>[], saved: readonly Holder<Id>[]) {
  const holders = new Map<string, Id>();
  for (const { id, key } of proposed) {
    const other = holders.get(key);
    if (other !== undefined) {
      const earlier = saved.find(member => member.key === key && (member.id === id || member.id === other));
      if (!earlier) {
        throw new SaveRefusal("duplicate", "/edits");
      }
      return earlier.id;
    }
    holders.set(key, id);
  }
  return undefined;
}

/** Another's name that the edits would take. Refuses edits that give one name twice or leave a case without its task. */
export function takenName(proposed: ProposedDraft, draft: SavedMembers): FailedPrecondition | undefined {
  const cases = [...proposed.cases];
  if (cases.some(([, { taskId }]) => !proposed.tasks.has(taskId))) {
    throw new SaveRefusal("ownerless", "/edits");
  }
  const task = earlierHolder(
    Array.from(proposed.tasks, ([id, { name }]) => ({ id, key: name })),
    draft.tasks.map(({ id, name }) => ({ id, key: name })),
  );
  if (task !== undefined) {
    return { precondition: "absentName", name: proposed.tasks.get(task)?.name ?? "", actual: task };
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
