import { draft, live, type Members, type NamedTask } from "../saved/members.js";
import type { Read } from "../saved/store.js";

type Sets = Pick<Members, "tasks" | "cases">;

/** All of a version but its ID, since a text that was typed back makes another version of the same, and no label. */
const contentOf = (task: NamedTask) =>
  JSON.stringify({ ...task, versionId: undefined, name: undefined, setId: undefined });

const isSame = (one: NamedTask | undefined, other: NamedTask | undefined) =>
  one !== undefined &&
  other !== undefined &&
  (one.versionId === other.versionId || contentOf(one) === contentOf(other));

/** The owners of the cases that only the first set has in their version. */
function ownersOfOthers(cases: Members["cases"], than: Members["cases"]) {
  const versions = new Set(than.map(({ versionId }) => versionId));
  return cases.filter(({ versionId }) => !versions.has(versionId)).map(({ taskId }) => taskId);
}

/** How many tasks the Draft changes of what is live, with those of which only a case is another. */
function countChanged(saved: Sets, published: Sets) {
  const ids = [...new Set([...saved.tasks.keys(), ...published.tasks.keys()])];
  const changed = ids.filter(id => !isSame(saved.tasks.get(id), published.tasks.get(id)));
  const owners = [...ownersOfOthers(saved.cases, published.cases), ...ownersOfOthers(published.cases, saved.cases)];
  return new Set([...changed, ...owners]).size;
}

/** The count by what was read last, and why it can be another by now. */
export function changesBetween(saved: Read<Sets>, published: Read<Sets>): Read<number> {
  const error = saved.error ?? published.error;
  return {
    ...(saved.value && published.value && { value: countChanged(saved.value, published.value) }),
    ...(error !== undefined && { error }),
  };
}

export const useChangedTasks = () => changesBetween(draft.useSnapshot(), live.useSnapshot());
