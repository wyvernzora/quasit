import type { SavedWorkspace } from "@quasit/api/internal";

import type { Usage } from "./entries.js";

/** A task's name without its set. */
export const shortName = (name: string) => name.slice(name.lastIndexOf("/") + 1);

/** The set that a task's name has, or "" for the default set. */
export const setOf = (name: string) => name.slice(0, Math.max(name.lastIndexOf("/"), 0));

export const setText = (set: string) => set || "Default";

/** The set that somebody typed, which no set but the default one can be called `default`. */
export const typedSet = (text: string) => (text.toLowerCase() === "default" ? "" : text);

/** The server's rule for the name of a set, and for that of a task in it. */
const namePart = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/;

/** The most characters that the server takes for either. */
const maxLength = 200;

/** Why the server would not take the name of a set or of a task, which is `what` is named. */
export function partError(text: string, what: string) {
  if (text === "") {
    return "Enter a name.";
  }
  if (!namePart.test(text)) {
    return "Use letters, digits, hyphens, underscores and dots, not starting with a dot.";
  }
  return text.length > maxLength ? what + " is too long. Use at most " + String(maxLength) + " characters." : undefined;
}

/** Why the set with this ID cannot have a name, which only another one can keep from it. */
export function setNameError(name: string, ownId: string, sets: SavedWorkspace["sets"]) {
  const others = sets.filter(({ setId }) => setId !== ownId).map(set => set.name.toLowerCase());
  const isTaken = [...others, "default"].includes(name.toLowerCase());
  return partError(name, "The name of the set") ?? (isTaken ? "There is a set with that name already." : undefined);
}

export const byName = (a: string, b: string) => a.localeCompare(b, "en");

/** The sets that something is in, by name and the default set last, from the set of each thing. */
export function setCounts(sets: readonly string[]) {
  const names = [...new Set(sets)].sort((a, b) => Number(a === "") - Number(b === "") || byName(a, b));
  return names.map(set => ({ set, count: sets.filter(each => each === set).length }));
}

/** A set by its ID, which is null for the default one, whose name is "". */
export interface SetLabel {
  readonly setId: string | null;
  readonly name: string;
}

const defaultSet: SetLabel = { setId: null, name: "" };

/** The set that a list is narrowed to by its address, or nothing for all and where that set is gone. */
export const setAt = (address: string | undefined, sets: SavedWorkspace["sets"]): SetLabel | undefined =>
  address === "" ? defaultSet : sets.find(({ setId }) => setId === address);

/** The heading of a list that is narrowed to a set. */
export const setTitle = (set: SetLabel | undefined) => (set ? "Set " + setText(set.name) : "No such set");

/** Every set by name and the default one last, each with how many things are in it, from the set of each thing. */
export const setRows = (setIds: readonly (string | null)[], sets: SavedWorkspace["sets"]) =>
  [...sets.toSorted((one, other) => byName(one.name, other.name)), defaultSet].map(set => ({
    ...set,
    count: setIds.filter(setId => setId === set.setId).length,
  }));

/** The design's four tile colours. */
const tileColours = ["#8A4500", "#2E6B4F", "#4A525D", "#1F4FD1"] as const;

/** A stable hash of a name, FNV-1a over its UTF-16 code units, so a name gets the same colour on every load. */
function hash(name: string) {
  let value = 0x811c9dc5;
  for (let index = 0; index < name.length; index++) {
    value = Math.imul(value ^ name.charCodeAt(index), 0x01000193);
  }
  return value >>> 0;
}

/** A set's tile: the first two letters of its name, the first in capitals, on a colour chosen by the name. */
export const setTile = (name: string) => ({
  monogram: name.charAt(0).toUpperCase() + name.slice(1, 2),
  colour: tileColours[hash(name) % tileColours.length] ?? tileColours[0],
});

/**
 * Why no task of the set, or of all without one, is shown under the filter: nothing in the set matches; across all tasks
 * only the unused can be none, when every task is in use. Undefined when there is nothing more to say.
 */
export function emptyText(set: string | undefined, usage: Usage) {
  if (set !== undefined) {
    return "Nothing in " + setText(set) + " matches this filter.";
  }
  return usage === "unused" ? "Every task is in use by an automation or another task." : undefined;
}
