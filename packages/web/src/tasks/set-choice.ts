import { setFor, setNameOf } from "../saved/sets.js";
import { workspace } from "../saved/workspace.js";

import { partError, typedSet } from "./sets.js";

/** A set that somebody chose: one that is there by its ID, null for the default one, or a new one as it is typed. */
export type SetChoice = { readonly setId: string | null } | { readonly newName: string };

/** The ID of the chosen set, and the edits that create it if there is none of the typed name. */
export const chosenSet = (choice: SetChoice): ReturnType<typeof setFor> =>
  "newName" in choice ? setFor(typedSet(choice.newName) || null) : { setId: choice.setId, edits: [] };

/** What the chosen set is called now, "" for the default one. */
export function chosenName(choice: SetChoice) {
  if ("newName" in choice) {
    return typedSet(choice.newName);
  }
  return setNameOf(choice.setId, { sets: workspace.snapshot().value?.sets ?? [] }) ?? "";
}

/** Why a new set cannot be called as it is typed, or that the chosen one is gone, as far as the page knows. */
export function choiceError(choice: SetChoice) {
  if ("newName" in choice) {
    return partError(choice.newName, "The name of the set");
  }
  const sets = workspace.snapshot().value?.sets;
  const isGone = choice.setId !== null && sets?.every(({ setId }) => setId !== choice.setId);
  return isGone ? "The set is not there any more." : undefined;
}

/** The same while it is typed: that nothing is yet is not told as an error. */
export const typedError = (choice: SetChoice) =>
  "newName" in choice && choice.newName === "" ? undefined : choiceError(choice);
