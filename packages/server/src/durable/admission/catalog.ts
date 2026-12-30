import { createHash } from "node:crypto";

import { codes, inMemoryCatalog, QuasitError, type TaskCatalog, type TaskRevision } from "@quasit/core";

import type { TaskRevisionStore } from "../../store/task-revisions/store.js";
import type { EnvelopeBody, TaskPin } from "../frames/kinds.js";

export const digestOf = (text: string) => createHash("sha256").update(text).digest("hex");

/** The tasks a run was admitted with and no others. Rejects unless the text of each is stored as it was then. */
export async function admittedCatalog(
  revisions: Pick<TaskRevisionStore, "read">,
  { snapshot }: Pick<EnvelopeBody, "snapshot">,
): Promise<TaskCatalog> {
  const { tasks: pins, commit, overlayDigest } = snapshot;
  const rows = await revisions.read(pins.map(({ revision }) => revision));
  const stored = new Map(rows.map(({ revision, text }) => [revision, text]));
  // Anyone who writes to the database can change a row, so none is parsed before all are the admitted ones.
  const texts = pins.map(pin => admittedText(pin, stored.get(pin.revision)));
  const tasks = texts.map(text => JSON.parse(text) as TaskRevision);
  if (tasks.some(({ revision }, index) => revision !== pins[index]?.revision)) {
    throw new QuasitError(codes.internal, "An admitted task is of another revision");
  }
  const catalog = inMemoryCatalog(tasks, commit);
  return {
    snapshot: async () => ({ ...(await catalog.snapshot()), ...(overlayDigest !== undefined && { overlayDigest }) }),
  };
}

/** Its failures are not `unavailable`, as for a database that is down: trying again does not help. */
function admittedText({ revision, digest }: TaskPin, text: string | undefined) {
  if (text === undefined) {
    throw new QuasitError(codes.internal, "The admitted revision is not stored: " + revision);
  }
  if (digestOf(text) !== digest) {
    throw new QuasitError(codes.internal, "The stored text is not the admitted one: " + revision);
  }
  return text;
}
