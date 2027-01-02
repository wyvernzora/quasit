import type { Usage } from "./entries.js";

/** A task's name without its set. */
export const shortName = (name: string) => name.slice(name.lastIndexOf("/") + 1);

/** The name of each of `items`: its `short` one, or its `full` one where another of them has the same short one. */
export function namesApart<T>(items: readonly T[], short: (item: T) => string, full: (item: T) => string) {
  const names = items.map(short);
  return items.map((item, index) => {
    const name = short(item);
    return names.indexOf(name) === index && names.lastIndexOf(name) === index ? name : full(item);
  });
}

/** The set that a task's name has, or "" for the default set. */
export const setOf = (name: string) => name.slice(0, Math.max(name.lastIndexOf("/"), 0));

export const setText = (set: string) => set || "Default";

/** The set that somebody typed, which no set but the default one can be called `default`. */
export const typedSet = (text: string) => (text.toLowerCase() === "default" ? "" : text);

/** The server's rule for the name of a set, and for that of a task in it. */
export const namePart = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/;

export const partRule = "Use letters, digits, hyphens, underscores and dots, not starting with a dot.";

/** The most characters that the server takes for a set, and for the name of a task with its set. */
export const maxLength = 200;

export const tooLong = (what: string) => what + " is too long. Use at most " + String(maxLength) + " characters.";

export function setError(text: string) {
  if (text !== "" && !namePart.test(text)) {
    return partRule;
  }
  return text.length > maxLength ? tooLong("The name of the set") : undefined;
}

export const byName = (a: string, b: string) => a.localeCompare(b, "en");

/** The sets that something is in, by name and the default set last, from the set of each thing. */
export function setCounts(sets: readonly string[]) {
  const names = [...new Set(sets)].sort((a, b) => Number(a === "") - Number(b === "") || byName(a, b));
  return names.map(set => ({ set, count: sets.filter(each => each === set).length }));
}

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
 * Why the list is empty under the set and the filter: in a set, nothing in it matches; across all tasks only the unused
 * can be none, when every task is in use. Undefined when there is nothing more to say.
 */
export function emptyText(set: string | undefined, usage: Usage) {
  if (set !== undefined) {
    return "Nothing in " + setText(set) + " matches this filter.";
  }
  return usage === "unused" ? "Every task is in use by a workflow or another task." : undefined;
}
