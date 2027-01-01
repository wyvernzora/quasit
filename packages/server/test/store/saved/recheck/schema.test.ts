import type { Client } from "pg";
import { expect, it } from "vitest";

import { collectSnapshots } from "../../../../src/store/saved/collect.js";
import { applySavedTables } from "../../../../src/store/saved/tables.js";
import { withPostgres } from "../../../support/store/database.js";
import { insertReview } from "../../../support/store/reviews.js";
import { initialize, inTransaction, savedTables } from "../fixture.js";

const foreignKey = "23503";
const uniqueKey = "23505";
const check = "23514";

/** A row as the server writes it, but for these parts. */
function accept(
  digit: string,
  validationId: string,
  given: { readonly publication?: string; readonly cause?: string } = {},
) {
  const { publication = "published", cause = "publication" } = given;
  return `INSERT INTO quasit_abi_recheck
      (publication_id, cause, snapshot_id, products_digest, validation_id, settings_id)
    SELECT '${publication}', '${cause}', snapshot_id, decode(repeat('${digit}', 64), 'hex'), '${validationId}', settings_id
    FROM quasit_activation WHERE id = '${publication}'`;
}

/** A snapshot of one prepared task that was published, and checks of it that have expired long ago. */
async function publishedTask(session: Client, settingsId: string) {
  const checked = (id: string, scope: string) => `('${id}', 'one task', '${settingsId}', '${scope}', 'checked', 1)`;
  await session.query(`
    INSERT INTO quasit_task_version VALUES ('a1', 'task a', 'a', 'typescript', 'text of a', 'digest a1');
    INSERT INTO quasit_task_outcome (version_id, abi, authored_digest, diagnostic)
      VALUES ('a1', 'one', 'digest a1', 'text');
    INSERT INTO quasit_snapshot VALUES ('one task', 'digest');
    INSERT INTO quasit_snapshot_task VALUES ('one task', 'task a', 'a1', 'a');
    INSERT INTO quasit_validation VALUES ${checked("own", "full")}, ${checked("first", "full")},
      ${checked("second", "full")}, ${checked("test", "test")}`);
  await insertReview(session, "published", "own");
  await session.query(`INSERT INTO quasit_activation
      (id, predecessor, snapshot_id, settings_id, validation_id, cause, actor, review_id, message)
    SELECT 'published', seq, 'one task', settings_id, 'own', 'publication', 'someone', 'published', ''
    FROM quasit_activation`);
}

withPostgres("the accepted checks of a publication", url => {
  it("are one for each set of products of its code, and keep the evidence with all that it is of", async () => {
    const { session, observer } = await savedTables(url());
    const { live } = await initialize(session);
    await applySavedTables(session);
    await publishedTask(session, live.settingsId);
    await session.query(accept("1", "first"));
    const prefix = "quasit_abi_recheck";
    const publication = `${prefix}_publication_id_snapshot_id_cause_fkey`;
    const validation = `${prefix}_validation_id_snapshot_id_settings_id_v_fkey`;
    const started = { publication: live.activationId };
    for (const [statement, code, constraint] of [
      [accept("1", "second"), uniqueKey, `${prefix}_pkey`],
      [accept("2", "first"), uniqueKey, `${prefix}_validation_id_key`],
      // Of other code, and of no more than a test.
      [accept("2", live.validationId), foreignKey, validation],
      [accept("2", "test"), foreignKey, validation],
      // Nothing was published by the activation that an installation starts with.
      [accept("2", live.validationId, { ...started, cause: "start" }), check, `${prefix}_cause_check`],
      [accept("2", live.validationId, started), foreignKey, publication],
      ["DELETE FROM quasit_validation WHERE id = 'first'", foreignKey, validation],
    ] as const) {
      await expect(session.query(statement), statement).rejects.toMatchObject({ code, constraint });
    }
    await session.query("DELETE FROM quasit_validation WHERE id = 'second'");
    await expect(inTransaction(session, () => collectSnapshots(session, 10))).resolves.toMatchObject({ snapshots: 0 });
    const kept = `SELECT abi FROM quasit_abi_recheck JOIN quasit_snapshot_task AS member USING (snapshot_id)
      JOIN quasit_task_outcome USING (version_id)`;
    expect((await observer.query(kept)).rows).toEqual([{ abi: "one" }]);
  });
});
