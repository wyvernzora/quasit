import { expect, it, onTestFinished } from "vitest";

import { hourMs, tokenHours } from "../../../src/engine/token-counts.js";
import { spentHours } from "../../../src/store/spend/hours.js";
import { spendSchema } from "../../../src/store/spend/schema.js";
import { openPool, withPostgres } from "../../support/store/database.js";

const to = Date.parse("2026-12-27T09:00:00.000Z");
const from = to - tokenHours * hourMs;

/** When each request was charged, by which task, and what it used if that is known. */
const requests: [at: number, task: string, used: number | null, kind?: "run" | "poll"][] = [
  [from - 1, "sort", 1_000],
  [from, "sort", 1],
  [to - hourMs - 0.5, "sort", 2],
  [to - hourMs, "sort", 10],
  [to - hourMs, "__proto__", 0],
  [to - 1, "sort", null],
  [to - 1, "sort", 20, "poll"],
  [to - 1, "ask", null],
  [to, "sort", 2_000],
];

withPostgres("the tokens of an hour", url => {
  it("are those of the requests charged in it, by task, apart from what nobody knows", async () => {
    const pool = openPool(url());
    onTestFinished(() => pool.end());
    await pool.query(spendSchema);
    for (const [n, [at, task, used, kind = "run"]] of requests.entries()) {
      const insert = "INSERT INTO quasit_model_spend VALUES ($1, 'id', '0', $2, $3, 'r', 'p', 'm', NULL, $4, $5)";
      await pool.query(insert, [kind, n, task, used, at]);
    }
    const hourAt = (start: number) => new Date(start).toISOString();
    expect(await spentHours(pool, from, to)).toEqual([
      { from: hourAt(from), tokens: { sort: 1 } },
      { from: hourAt(to - 2 * hourMs), tokens: { sort: 2 } },
      { from: hourAt(to - hourMs), tokens: { ["__proto__"]: 0, sort: 30 }, unknown: { sort: 1, ask: 1 } },
    ]);
    for (const [start, end] of [
      [from - hourMs, to],
      [from + 1, to],
      [from, to - 1],
      [to, to],
    ] as const) {
      await expect(spentHours(pool, start, end)).rejects.toMatchObject({ code: "invalid" });
    }
  });
});
