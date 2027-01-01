import type { TaskEntry } from "../entries.js";

/** What a new task's name must not collide with. */
export type Taken = readonly Pick<TaskEntry, "name">[];

export const newTaskLabel = (set: string) => (set === "" ? "New task" : "New task in " + set);

export const fullName = (set: string, name: string) => (set === "" ? name : set + "/" + name);

/** The server's rule for a segment of a task's name. */
const segment = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/;

/** The longest name that the server takes. */
const maxLength = 200;

/** Why a new task cannot be named `name` in the set, or none when it can. */
export function nameError(name: string, set: string, taken: Taken) {
  if (name === "") {
    return "Enter a name.";
  }
  if (!segment.test(name)) {
    return "Use letters, digits, hyphens, underscores and dots, not starting with a dot.";
  }
  const room = maxLength - fullName(set, "").length;
  if (name.length > room) {
    return "The name is too long. Use at most " + String(room) + " characters.";
  }
  return taken.some(task => task.name === fullName(set, name))
    ? "A task named " + name + " already exists."
    : undefined;
}
