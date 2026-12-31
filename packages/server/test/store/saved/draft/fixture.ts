import type { Client } from "pg";

import type { Observed } from "../../../../src/saved/save/observed.js";
import { membershipDigest } from "../../../../src/saved/save/membership.js";
import { applyDraftSchema } from "../../../../src/store/saved/draft/schema.js";
import { observe } from "../../../support/saved/saving.js";
import { initialize, savedTables } from "../fixture.js";

export async function draftTables(url: string) {
  const { session, observer } = await savedTables(url);
  const installation = await initialize(session);
  await applyDraftSchema(session);
  return { session, observer, installation };
}

/** Store what `observe` makes of these members as a snapshot of this ID. */
export async function storeSnapshot(session: Client, id: string, given: Parameters<typeof observe>[0]) {
  const { draft, authored }: Observed = observe(given);
  await session.query("INSERT INTO quasit_snapshot VALUES ($1, $2)", [id, membershipDigest(draft)]);
  for (const { id: taskId, version, name, digest } of draft.tasks) {
    await session.query("INSERT INTO quasit_task_version VALUES ($1, $2, $3, 'typescript', $4, $5)", [
      ...[version, taskId, name, authored.get(version), digest],
    ]);
    await session.query("INSERT INTO quasit_snapshot_task VALUES ($1, $2, $3, $4)", [id, taskId, version, name]);
  }
  for (const { id: caseId, taskId, version, digest } of draft.cases) {
    const bytes = authored.get(version);
    await session.query("INSERT INTO quasit_case_version VALUES ($1, $2, $3, $4, $5)", [
      ...[version, caseId, taskId, bytes, digest],
    ]);
    await session.query("INSERT INTO quasit_snapshot_case VALUES ($1, $2, $3, $4)", [id, taskId, caseId, version]);
  }
  return { draft, authored };
}
