import { expect, it } from "vitest";

import { preparationAbis } from "../../../../src/saved/prepare/product.js";
import { claimAttempt, expireClaim, releaseClaim, retireClaim } from "../../../../src/store/saved/products/attempts.js";
import { applyProductsSchema } from "../../../../src/store/saved/products/schema.js";
import { withPostgres } from "../../../support/store/database.js";
import { draftTables, storeSnapshot } from "../draft/fixture.js";

withPostgres("the attempts of preparation", url => {
  it("end as a failure at the time their claim did, and wait from there unless it was the last", async () => {
    const { session } = await draftTables(url());
    await applyProductsSchema(session);
    const { draft } = await storeSnapshot(session, "d1", { tasks: [{ id: "a", name: "one" }] });
    const [task] = draft.tasks;
    if (!task) {
      throw new Error("Nothing was stored");
    }
    const key = {
      versionId: task.version,
      abi: preparationAbis.typescript,
      driver: "typescript",
      authoredDigest: task.digest,
    } as const;
    const other = { ...key, abi: "typescript-0" };
    const rowOf = async ({ abi }: typeof other) =>
      (
        await session.query(
          `SELECT attempt_id AS id, expires_at::float8 AS until, failures, reason, retry_at::float8 AS retry
          FROM quasit_task_attempt WHERE abi = $1`,
          [abi],
        )
      ).rows[0] as Record<string, unknown>;
    await claimAttempt(session, other, { attemptId: "other", failures: 0, reason: null }, 0);
    const untouched = await rowOf(other);

    for (const [failures, delay] of [10, 20, undefined].entries()) {
      const claim = { attemptId: "one", failures, reason: failures === 0 ? null : ("exited" as const) };
      await claimAttempt(session, key, claim, 60_000);
      const holding = await rowOf(key);
      await expireClaim(session, key, [10, 20]);
      expect(await rowOf(key)).toEqual(holding);

      await claimAttempt(session, key, claim, 0);
      const { until } = await rowOf(key);
      // Nobody has ended it yet, and its owner can do nothing with it all the same.
      expect(await retireClaim(session, key, "one")).toBe(false);
      expect(await releaseClaim(session, key, claim, undefined)).toBeUndefined();
      await expireClaim(session, key, [10, 20]);
      const ended = {
        id: null,
        until: null,
        failures: failures + 1,
        reason: "abandoned",
        retry: delay === undefined ? null : Number(until) + delay,
      };
      expect(await rowOf(key)).toEqual(ended);
      await expireClaim(session, key, [10, 20]);
      expect(await rowOf(key)).toEqual(ended);
    }
    expect(await rowOf(other)).toEqual(untouched);
  });
});
