import type { SavedWorkspace, SaveRequest } from "@quasit/api/internal";

import { workspace } from "./workspace.js";

/** What a set is called, or null for the default one, as which one that is not there reads. */
export const setNameOf = (setId: string | null, { sets }: Pick<SavedWorkspace, "sets">) =>
  sets.find(set => set.setId === setId)?.name ?? null;

export const useSets = (): SavedWorkspace["sets"] => workspace.useSnapshot().value?.sets ?? [];

/** The set with the name that somebody gave, null for the default one, and the edits that create it if it is new. */
export function setFor(given: string | null): { readonly setId: string | null; readonly edits: SaveRequest["edits"] } {
  const isGiven = ({ name }: { readonly name: string }) => name.toLowerCase() === given?.toLowerCase();
  const known = workspace.snapshot().value?.sets.find(isGiven);
  if (given === null || known) {
    return { setId: known?.setId ?? null, edits: [] };
  }
  const setId = crypto.randomUUID();
  return { setId, edits: [{ op: "createSet", setId, name: given }] };
}
