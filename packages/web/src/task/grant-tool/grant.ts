import { namesApart, shortName } from "../../tasks/sets.js";

import type { Offered } from "./offered.js";

const maxLength = 64;

/** The first of `base`, `base-2`, `base-3` and so on that is not taken, `base` cut so that it is no longer than an alias may be. */
function freeAlias(base: string, taken: ReadonlySet<string>) {
  let alias = base.slice(0, maxLength);
  for (let count = 2; taken.has(alias); count++) {
    const suffix = "-" + String(count);
    alias = base.slice(0, maxLength - suffix.length) + suffix;
  }
  return alias;
}

type Named = Pick<Offered, "name" | "target">;

/**
 * An alias for each target that was picked, for a task that has the aliases `held`: its last segment in the characters
 * that an alias may have. One that is taken, or reserved for a prompt task's answer, gets a number.
 */
export function newAliases(picked: readonly Pick<Offered, "target">[], held: readonly string[]) {
  const taken = new Set(["submit_response", ...held]);
  return picked.map(({ target }) => {
    const alias = freeAlias(shortName(target).replace(/[^a-zA-Z0-9_-]/gu, "-"), taken);
    taken.add(alias);
    return alias;
  });
}

export const grantLabel = (count: number) => (count > 1 ? "Grant " + String(count) + " in draft" : "Grant in draft");

/** What was picked by the names on the cards, in the order picked, in full where two are alike. */
export const namesText = (picked: readonly Named[]) =>
  namesApart(
    picked,
    ({ name }) => name,
    ({ target }) => target,
  ).join(", ");

/** The footer's line: how many were picked and which, in the order picked. */
export const pickedText = (picked: readonly Named[]) =>
  picked.length === 0 ? "Nothing selected" : String(picked.length) + " selected: " + namesText(picked);

/** The toast once the grants are in the draft. */
export const grantedText = (picked: readonly Named[], task: string) =>
  "Granted " + namesText(picked) + " to " + task + " in the draft. It applies when you publish.";
