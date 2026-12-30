import { addGrants, grantsIn, type NewGrant } from "../../manifest/new-grants.js";
import { namesApart, shortName } from "../../tasks/sets.js";

import { isNamespace, namespaceRule } from "./namespace.js";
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

type Picked = Pick<Offered, "target" | "namespaced">;

/**
 * The grants of what was picked, for a file that has the aliases `held`. Each alias is its target's last segment in the
 * characters an alias may have; one that is taken, or reserved for a prompt task's answer, gets a number.
 */
export function newGrants(picked: readonly Picked[], held: readonly string[], namespace: string): NewGrant[] {
  const taken = new Set(["submit_response", ...held]);
  return picked.map(({ target, namespaced }) => {
    const alias = freeAlias(shortName(target).replace(/[^a-zA-Z0-9_-]/gu, "-"), taken);
    taken.add(alias);
    return { alias, target, ...(namespaced && { with: { namespace } }) };
  });
}

/** The button that grants what was picked: its words, and the `task.yaml` with the grants when it can be used. */
export interface GrantControl {
  readonly label: string;
  /** Why it cannot be used: the file does not take them, or the server not the namespace. */
  readonly title?: string;
  readonly text?: string;
}

export const grantLabel = (count: number) => (count > 1 ? "Grant " + String(count) + " in draft" : "Grant in draft");

/** The button for what was picked, off while that is nothing or needs another namespace, for the file `source`. */
export function grantControl(picked: readonly Picked[], namespace: string, source: string): GrantControl {
  const label = grantLabel(picked.length);
  const pinned = namespace.trim();
  if (picked.length === 0) {
    return { label };
  }
  if (needsNamespace(picked) && !isNamespace(pinned)) {
    return { label, title: namespaceRule };
  }
  const held = (grantsIn(source) ?? []).map(({ alias }) => alias);
  const edited = addGrants(source, newGrants(picked, held, pinned));
  return "text" in edited ? { label, text: edited.text } : { label, title: edited.refusal };
}

export const needsNamespace = (picked: readonly Picked[]) => picked.some(({ namespaced }) => namespaced);

type Named = Pick<Offered, "name" | "target">;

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

/** The toast once the grants are in the draft's `task.yaml` of `task`, `started` when that began the draft. */
export const grantedText = (picked: readonly Named[], task: string, started: boolean) =>
  (started ? "Started a draft. " : "") +
  ("Granted " + namesText(picked) + " to " + task + " in the draft. It applies when you publish.");
