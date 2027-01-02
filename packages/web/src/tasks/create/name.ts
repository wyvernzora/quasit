import type { NamedTask } from "../../saved/members.js";
import { maxLength, namePart, partRule, tooLong } from "../sets.js";

/** What a new task's name must not collide with. */
export type Taken = readonly Pick<NamedTask, "name">[];

export const fullName = (set: string, name: string) => (set === "" ? name : set + "/" + name);

/** Why a new task cannot be named `name` in the set, or none when it can. */
export function nameError(name: string, set: string, taken: Taken) {
  if (name === "") {
    return "Enter a name.";
  }
  if (!namePart.test(name)) {
    return partRule;
  }
  if (name.length > maxLength) {
    return tooLong("The name");
  }
  const whole = fullName(set, name).toLowerCase();
  return taken.some(task => task.name.toLowerCase() === whole)
    ? "A task named " + name + " already exists."
    : undefined;
}
