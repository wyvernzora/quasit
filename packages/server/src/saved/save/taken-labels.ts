import { SaveRefusal } from "../commands/refusal.js";
import { type LabelChange, type Labels, presentSet, type TaskLabel } from "../labels/labels.js";

import { earlierHolder } from "./collisions.js";
import type { FailedPrecondition } from "./preconditions.js";

/** The labels before the edits and after them, and what is there to have one. */
interface Relabelled {
  readonly before: Labels;
  readonly after: Labels;
  /** Every task of the draft that the edits make, and of Live. */
  readonly taskIds: ReadonlySet<string>;
  /** The sets that the automations are put in. */
  readonly automationSets: readonly (string | null)[];
}

const isOther = (before: TaskLabel | undefined, { name, setId }: TaskLabel) =>
  before?.name !== name || before.setId !== setId;

/** The labels that the edits give, in which nothing is that stays as it was. */
export const labelChanges = ({ before, after }: Pick<Relabelled, "before" | "after">): LabelChange[] => [
  ...Array.from(after.sets, ([id, name]) => ({ kind: "set" as const, id, name })).filter(
    ({ id, name }) => before.sets.get(id) !== name,
  ),
  ...Array.from(after.tasks, ([id, label]) => ({ kind: "task" as const, id, ...label })).filter(label =>
    isOther(before.tasks.get(label.id), label),
  ),
];

/** People take two names for one that differ in the case of letters alone. */
const nameKey = (name: string) => name.toLowerCase();

const setKeys = ({ sets }: Labels) =>
  Array.from(sets, ([id, name]) => ({ id, key: name })).flatMap(({ id, key }) =>
    key === null ? [] : [{ id, key: nameKey(key) }],
  );

const taskKeys = (labels: Labels, taskIds: ReadonlySet<string>) =>
  [...taskIds].flatMap(id => {
    const label = labels.tasks.get(id);
    return label ? [{ id, key: JSON.stringify([presentSet(labels, label.setId), nameKey(label.name)]) }] : [];
  });

function refuseSets(relabelled: Relabelled) {
  const { before, after, taskIds, automationSets } = relabelled;
  const used = new Set([...[...taskIds].map(id => after.tasks.get(id)?.setId), ...automationSets]);
  const changes = labelChanges(relabelled);
  if (changes.some(({ kind, id, name }) => kind === "set" && name === null && used.has(id))) {
    throw new SaveRefusal("set_not_empty", "/edits");
  }
  const given = changes.flatMap(change => (change.kind === "task" ? [change] : []));
  const isMoved = ({ id, setId }: (typeof given)[number]) => before.tasks.get(id)?.setId !== setId;
  if (given.some(task => isMoved(task) && presentSet(after, task.setId) !== task.setId)) {
    throw new SaveRefusal("unknown_set", "/edits");
  }
}

/** Another's name that the edits would take. Refuses edits that give one name twice, and sets in use or not there. */
export function takenLabel(relabelled: Relabelled): FailedPrecondition | undefined {
  const { before, after, taskIds } = relabelled;
  refuseSets(relabelled);
  const setId = earlierHolder(setKeys(after), setKeys(before));
  if (setId !== undefined) {
    return { precondition: "absentSetName", name: after.sets.get(setId) ?? "", actual: setId };
  }
  const taskId = earlierHolder(taskKeys(after, taskIds), taskKeys(before, taskIds));
  return taskId === undefined
    ? undefined
    : { precondition: "absentName", name: after.tasks.get(taskId)?.name ?? "", actual: taskId };
}
