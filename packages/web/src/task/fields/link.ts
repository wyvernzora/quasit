/** A task that a link can lead to. Its name can change, and another task can take it afterwards. */
export interface LinkTarget {
  readonly id: string;
  readonly name: string;
}

/** A link to a task by its ID: `retained` as it was read, or `selected` by the user. Its name is only shown. */
export interface TaskLink {
  readonly intent: "retained" | "selected";
  readonly targetId: string;
  /** The target's name when the link was read or selected, for when there is no such task any more. */
  readonly name: string;
}

/** What a link can lead to, its own target first when that is gone, and why the link is refused then. */
export function linkOptions(link: TaskLink, targets: readonly LinkTarget[]) {
  if (targets.some(({ id }) => id === link.targetId)) {
    return { options: targets, error: undefined };
  }
  const gone = { id: link.targetId, name: link.name + " (gone)" };
  return { options: [gone, ...targets], error: `The task ${link.name} no longer exists.` };
}

/** The link to the target that the user chose by its ID, none for an ID that is not offered. */
export function selectTarget(targets: readonly LinkTarget[], id: string): TaskLink | undefined {
  const target = targets.find(offered => offered.id === id);
  return target && { intent: "selected", targetId: target.id, name: target.name };
}
