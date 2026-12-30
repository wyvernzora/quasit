import { codes, inMemoryCatalog, QuasitError, type TaskCatalog } from "@quasit/core";

import type { TaskRevisionStore } from "../../store/task-revisions/store.js";
import type { EnvelopeBody } from "../frames/kinds.js";

/** The tasks a run was admitted with and no others, as the workspace held them then. Rejects unless all are stored. */
export async function admittedCatalog(
  revisions: Pick<TaskRevisionStore, "read">,
  { snapshot }: Pick<EnvelopeBody, "snapshot">,
): Promise<TaskCatalog> {
  const { tasks: listed, commit, overlayDigest } = snapshot;
  const tasks = await revisions.read(listed);
  const stored = new Set(tasks.map(({ revision }) => revision));
  const missing = listed.find(revision => !stored.has(revision));
  if (missing !== undefined) {
    // Not `unavailable`, as for a database that is down: nothing deletes a revision, so trying again does not help.
    throw new QuasitError(codes.internal, "The admitted revision is not stored: " + missing);
  }
  const catalog = inMemoryCatalog(tasks, commit);
  return {
    snapshot: async () => ({ ...(await catalog.snapshot()), ...(overlayDigest !== undefined && { overlayDigest }) }),
  };
}
