import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

import { codes } from "@quasit/core";

import type { AttemptKey, Execution } from "../../../src/store/spend/attempt.js";
import type { SpendLimits } from "../../../src/store/spend/reserve.js";
import { spendSchema } from "../../../src/store/spend/schema.js";
import { settleModelSpend } from "../../../src/store/spend/settle.js";
import { openPool, withPostgres } from "../../support/store/database.js";

import {
  begin,
  grant,
  guardTables,
  lockAndReserve,
  processId,
  reserve,
  startExecution,
  totals,
  untilBlocked,
} from "./sessions.js";

const soft: SpendLimits = { maxRequests: 10, maxTokens: 100, tokenCeiling: "soft" };
const hard: SpendLimits = { ...soft, tokenCeiling: "hard" };
const spent = { code: codes.limit, message: "The model grant for this request is spent" };
const unproven = { code: codes.unavailable, message: "A hard token limit needs a proven bound on every request" };
const unaffordable = {
  code: codes.limit,
  message: "The request can use more tokens than its model grant has left",
};
const reservedOtherwise = {
  code: codes.invalid,
  message: "The attempt is already reserved for another request",
};
const settledOtherwise = {
  code: codes.invalid,
  message: "The attempt is already settled with another usage",
};

withPostgres("the spend of model requests", url => {
  let pool: Pool;
  let run: Execution;
  let key: (attempt: number, path?: string) => AttemptKey;

  beforeAll(async () => {
    pool = openPool(url());
    await pool.query(spendSchema);
    await pool.query(spendSchema);
    await pool.query(guardTables);
  });

  afterAll(() => pool.end());

  beforeEach(async () => {
    run = { kind: "run", id: randomUUID() };
    key = await startExecution(pool, run);
  });

  /** Two transactions that want the last request. The second waits for the first, which has it but has not ended. */
  async function raceForLast() {
    const limits = { ...soft, maxRequests: 1 };
    const first = await begin(pool);
    const second = await begin(pool);
    const pid = await processId(second);
    expect(await lockAndReserve(first, { key: key(0), grant, limits })).toEqual({ outcome: "fresh" });
    const reserving = lockAndReserve(second, { key: key(1), grant, limits });
    // Settled at once, so that a refusal that comes before it is awaited does not end the process.
    const waiting = Promise.allSettled([reserving]).then(([result]) => result);
    await untilBlocked(pool, pid);
    return { first, second, waiting };
  }

  it("gives the last request to the other transaction when the first is rolled back", async () => {
    const { first, second, waiting } = await raceForLast();
    await first.query("ROLLBACK");
    expect(await waiting).toEqual({ status: "fulfilled", value: { outcome: "fresh" } });
    await second.query("COMMIT");
    expect(await totals(pool, run)).toEqual({ requests: 1, used: 0, outstanding: 1 });
  });

  it("debits a repeated attempt and its repeated usage once, and refuses other facts of either", async () => {
    const request = { key: key(0), grant, limits: { ...soft, maxRequests: 1 }, boundTokens: 60 };
    expect(await reserve(pool, request)).toEqual({ outcome: "fresh" });
    expect(await reserve(pool, request)).toEqual({ outcome: "existing" });
    await expect(reserve(pool, { ...request, boundTokens: 61 })).rejects.toMatchObject(reservedOtherwise);
    await expect(reserve(pool, { ...request, boundTokens: undefined })).rejects.toMatchObject(reservedOtherwise);

    expect(await settleModelSpend(pool, key(0), 40)).toEqual({ outcome: "settled" });
    expect(await settleModelSpend(pool, key(0), 40)).toEqual({ outcome: "existing" });
    await expect(settleModelSpend(pool, key(0), 41)).rejects.toMatchObject(settledOtherwise);
    expect(await reserve(pool, request)).toEqual({ outcome: "existing" });
    await expect(reserve(pool, { ...request, key: key(1) })).rejects.toMatchObject(spent);
    expect(await totals(pool, run)).toEqual({ requests: 1, used: 40, outstanding: 0 });
  });

  it.each(["task", "revision", "provider", "model"] as const)(
    "refuses an attempt again under another %s, which has an allowance of its own",
    async name => {
      const other = { ...grant, [name]: "other" };
      const limits = { ...soft, maxRequests: 1 };
      expect(await reserve(pool, { key: key(0), grant, limits })).toEqual({ outcome: "fresh" });
      await expect(reserve(pool, { key: key(0), grant: other, limits })).rejects.toMatchObject(reservedOtherwise);
      expect(await reserve(pool, { key: key(1), grant: other, limits })).toEqual({ outcome: "fresh" });
    },
  );

  it("refuses a usage that is no count or of no reservation, and any request once all tokens are held", async () => {
    await reserve(pool, { key: key(0), grant, limits: hard, boundTokens: hard.maxTokens });
    for (const missing of [undefined, Number.NaN, -1, 0.5] as unknown[]) {
      await expect(settleModelSpend(pool, key(0), missing as number)).rejects.toMatchObject({ code: codes.invalid });
    }
    await expect(settleModelSpend(pool, key(1), 7)).rejects.toMatchObject({
      code: codes.invalid,
      message: "The attempt was never reserved",
    });
    await expect(reserve(pool, { key: key(1), grant, limits: hard, boundTokens: 0 })).rejects.toMatchObject(spent);
  });

  it("refuses a request under a hard limit while its own bound or that of one under way is not proven", async () => {
    await expect(reserve(pool, { key: key(0), grant, limits: hard })).rejects.toMatchObject(unproven);
    await reserve(pool, { key: key(0), grant, limits: soft });
    const bounded = { key: key(1), grant, limits: hard, boundTokens: 1 };
    await expect(reserve(pool, bounded)).rejects.toMatchObject(unproven);
    await settleModelSpend(pool, key(0), 99);
    expect(await reserve(pool, bounded)).toEqual({ outcome: "fresh" });
  });

  it("knows a repeated attempt without a bound, and refuses it with one", async () => {
    const unbounded = { key: key(0), grant, limits: soft };
    await reserve(pool, unbounded);
    await expect(reserve(pool, unbounded)).resolves.toEqual({ outcome: "existing" });
    await expect(reserve(pool, { ...unbounded, boundTokens: 1 })).rejects.toMatchObject(reservedOtherwise);
  });

  it("records usage over its bound as it is, and counts it", async () => {
    const bounded = (attempt: number, boundTokens: number) => ({ key: key(attempt), grant, limits: hard, boundTokens });
    await reserve(pool, bounded(0, 60));
    expect(await settleModelSpend(pool, key(0), 90)).toEqual({ outcome: "settled" });
    expect(await totals(pool, run)).toEqual({ requests: 1, used: 90, outstanding: 0 });
    await expect(reserve(pool, bounded(1, 11))).rejects.toMatchObject(unaffordable);
    expect(await reserve(pool, bounded(1, 10))).toEqual({ outcome: "fresh" });
  });

  it("takes a token ceiling of an unknown kind for a hard one", async () => {
    const limits = { ...soft, tokenCeiling: "unknown" as string as "soft" };
    await expect(reserve(pool, { key: key(0), grant, limits })).rejects.toMatchObject(unproven);
  });

  it("keeps the first of two usages that are told at once", async () => {
    await reserve(pool, { key: key(0), grant, limits: soft });
    const first = await begin(pool);
    const second = await begin(pool);
    const pid = await processId(second);
    expect(await settleModelSpend(first, key(0), 40)).toEqual({ outcome: "settled" });
    const waiting = Promise.allSettled([settleModelSpend(second, key(0), 41)]);
    await untilBlocked(pool, pid);
    await first.query("COMMIT");
    expect(await waiting).toMatchObject([{ status: "rejected", reason: settledOtherwise }]);
    await second.query("COMMIT");
    expect(await totals(pool, run)).toEqual({ requests: 1, used: 40, outstanding: 0 });
  });
});
