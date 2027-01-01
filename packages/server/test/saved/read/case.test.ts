import { randomUUID } from "node:crypto";

import { expect, it } from "vitest";

import { readCase } from "../../../dist/saved/read/case.js";
import { caseDigest } from "../../../dist/saved/save/authored.js";
import type { SelectedCase } from "../../../src/durable/admission/selectors.js";
import type { Digest, VersionId } from "../../../src/saved/identity/ids.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { decisions } from "../../support/durable/decisions.js";
import { startingWorkspace } from "../../support/saved/starting.js";
import { provenTest } from "../../support/saved/test-starts.js";
import { withPostgres } from "../../support/store/database.js";

withPostgres("the case that a run is a test of", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("is read by itself, and is the version of the case and the owner that were admitted or none", async () => {
    const workspace = await startingWorkspace(url(), opening);
    const { pool, prepared, taskOf } = workspace;
    const { admission } = await prepared(await provenTest(workspace));
    const { basis } = admission.selectors;
    const selected = (basis as { case: SelectedCase }).case;
    /** Of the longest value that any statement answered. */
    let longest = 0;
    const db: Queryable = {
      query: async (text, values) => {
        const answer = await pool.query(text, values);
        const found = (answer.rows as object[]).flatMap(row => Object.values(row) as unknown[]);
        longest = Math.max(longest, ...found.map(value => (Buffer.isBuffer(value) ? value.length : 0)));
        return answer;
      },
    };
    const reading = (changed: Partial<SelectedCase> = {}) =>
      readCase(db, { basis: { ...basis, case: { ...selected, ...changed } } as typeof basis });
    expect(await reading()).toMatchObject({ selected, written: { name: "one", inputText: '{"asked":1}' } });
    const rows: Record<string, Partial<SelectedCase>> = {
      "another case": { id: randomUUID() },
      "another owner": { taskId: taskOf("greet") },
      "a version that is gone": { version: "gone" as VersionId },
      "other bytes": { digest: "f".repeat(64) as Digest },
    };
    for (const [name, changed] of Object.entries(rows)) {
      await expect(reading(changed), name).rejects.toMatchObject({ damage: "damaged_record" });
    }
    const write = (bytes: Uint8Array) =>
      pool.query("UPDATE quasit_case_version SET authored = $2 WHERE id = $1", [selected.version, bytes]);
    const other = Buffer.from("other");
    await write(other);
    await expect(reading({ digest: caseDigest(other) }), "another form").rejects.toMatchObject({
      damage: "damaged_record",
    });
    longest = 0;
    const padded =
      "UPDATE quasit_case_version SET authored = authored || decode(repeat('00', $2), 'hex') WHERE id = $1";
    await pool.query(padded, [selected.version, 32 * 1024 * 1024]);
    await expect(reading()).rejects.toMatchObject({ damage: "damaged_record" });
    expect(longest).toBe(0);
    await expect(readCase(db, { basis: { ...basis, case: null } as typeof basis })).resolves.toBeNull();
  });
});
