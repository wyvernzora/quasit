/** What a task is called, and the set that it was put in, or null for the default set. */
export interface TaskLabel {
  readonly name: string;
  readonly setId: string | null;
}

/** What everything was last called. Nothing that ever had a label is missing. */
export interface Labels {
  /** By the IDs of the sets. Null for one that was deleted. */
  readonly sets: ReadonlyMap<string, string | null>;
  readonly tasks: ReadonlyMap<string, TaskLabel>;
}

/** A label that somebody gives. A set without a name is deleted. */
export type LabelChange =
  | { readonly kind: "set"; readonly id: string; readonly name: string | null }
  | ({ readonly kind: "task"; readonly id: string } & TaskLabel);

/** The set, or null for the default set, which is also that of whatever names one that is not there. */
export const presentSet = ({ sets }: Pick<Labels, "sets">, setId: string | null) =>
  setId !== null && typeof sets.get(setId) === "string" ? setId : null;

/** What people are shown of a task: `<set>/<name>`, or `<name>` for one in the default set. */
export function shownName({ sets }: Pick<Labels, "sets">, { name, setId }: TaskLabel) {
  const set = setId === null ? null : (sets.get(setId) ?? null);
  return set === null ? name : `${set}/${name}`;
}
