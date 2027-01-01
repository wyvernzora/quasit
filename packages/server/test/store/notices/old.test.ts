import { expect, it } from "vitest";

import { storeDecision } from "../../../src/store/notices/decided.js";
import {
  storeFailure,
  storeRecovery,
  storeRunFailure,
  type SubjectFailure,
} from "../../../src/store/notices/events.js";
import { deleteOldFailures } from "../../../src/store/notices/old.js";
import { applySavedTables } from "../../../src/store/saved/tables.js";
import { withPostgres } from "../../support/store/database.js";
import { savedTables } from "../saved/fixture.js";

import { mail, triage } from "./fixture.js";

const dayMs = 86_400_000;

/** Each failure by its subject, and how many days ago it was decided, if it was. */
const failures = { recovered: 31, "still failing": 31, "decided since": 29, pending: undefined, run: 31 };

withPostgres("the deletion of old failures", url => {
  it("takes those that were decided long ago, and counts on from them", async () => {
    const { session } = await savedTables(url());
    await applySavedTables(session);
    const polled = (id: string): SubjectFailure => ({ kind: "source_failure", id, ...mail });
    const fail = (id: string) => storeFailure(session, polled(id), "provider");
    const age = "UPDATE quasit_notice SET decided_at = decided_at - $1 WHERE subject = $2";
    for (const [id, days] of Object.entries(failures)) {
      const isRun = id === "run";
      const failure = isRun ? await storeRunFailure(session, id, "failed", { task: triage }) : await fail(id);
      if (failure && days !== undefined) {
        await storeDecision(session, failure, { disposition: "suppressed", suppression: "disabled" });
        await session.query(age, [days * dayMs, id]);
      }
    }
    await storeRecovery(session, polled("recovered"));

    const pass = () => deleteOldFailures(session, { keptMs: 30 * dayMs, limit: 1 });
    expect([await pass(), await pass(), await pass()]).toEqual([1, 1, 0]);
    const { rows } = await session.query("SELECT subject FROM quasit_failure_event ORDER BY subject");
    expect(rows).toEqual([{ subject: "decided since" }, { subject: "pending" }, { subject: "run" }]);
    expect(await fail("recovered")).toMatchObject({ episode: "2" });
    expect(await fail("still failing")).toBeUndefined();
  });
});
