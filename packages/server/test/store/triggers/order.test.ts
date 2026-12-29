import { expect, it } from "vitest";

import { QuasitError } from "@quasit/core";

import type { Queryable } from "../../../src/store/queryable.js";
import { postgresTriggerStore } from "../../../src/store/triggers/store.js";

it("still makes the next write for a trigger when the one before it fails", async () => {
  const written: unknown[] = [];
  let calls = 0;
  const db: Queryable = {
    query(_text, values) {
      calls++;
      if (calls === 1) {
        return Promise.reject(new Error("connection reset"));
      }
      written.push(values?.[1]);
      return Promise.resolve({ rows: [], rowCount: 1 });
    },
  };
  const store = postgresTriggerStore(db);
  const [first, second] = await Promise.allSettled([
    store.set("flow#claim", { polledAt: 1 }),
    store.set("flow#claim", { polledAt: 2 }),
  ]);
  expect(first).toMatchObject({ status: "rejected", reason: expect.any(QuasitError) as unknown });
  expect(second).toEqual({ status: "fulfilled", value: undefined });
  expect(written).toEqual([JSON.stringify({ polledAt: 2 })]);
});
