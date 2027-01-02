import type { NamedTask } from "../../saved/members.js";
import { choiceError, chosenName, type SetChoice } from "../set-choice.js";
import { partError } from "../sets.js";

/** What a task's name must not collide with. */
export type Taken = readonly Pick<NamedTask, "name">[];

/** What a task is to be called, and the set that it is to be in. */
export interface TaskPlace {
  readonly name: string;
  readonly set: SetChoice;
}

const fullName = (set: string, name: string) => (set === "" ? name : set + "/" + name);

/** The whole name of a task in this place. */
export const placeName = ({ name, set }: TaskPlace) => fullName(chosenName(set), name);

/** Why a task cannot be named `name` in the set, or none when it can. */
export function nameError(name: string, set: string, taken: Taken) {
  const whole = fullName(set, name).toLowerCase();
  const isTaken = taken.some(task => task.name.toLowerCase() === whole);
  return partError(name, "The name") ?? (isTaken ? "A task named " + name + " already exists." : undefined);
}

/** Why a task cannot be in this place, by its fields. */
export const placeErrors = ({ name, set }: TaskPlace, taken: Taken) => ({
  name: nameError(name, chosenName(set), taken),
  set: choiceError(set),
});
