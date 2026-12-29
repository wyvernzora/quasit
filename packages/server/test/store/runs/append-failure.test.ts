import { expect, it } from "vitest";

import { codes, QuasitError, type RunEvent } from "@quasit/core";

import type { Queryable } from "../../../src/store/queryable.js";
import { postgresRunStore } from "../../../src/store/runs/store.js";

const retry = (reason: string): RunEvent => ({ type: "retry", at: 1, invocationId: "root", reason });

it("fails the appends queued behind a failed one without sending them, and makes a later append", async () => {
  const sent: unknown[] = [];
  const db: Queryable = {
    query(_text, values) {
      sent.push(values?.[1]);
      if (sent.length === 1) {
        return Promise.reject(new Error("connection reset"));
      }
      return Promise.resolve({ rows: [], rowCount: 1 });
    },
  };
  const store = postgresRunStore(db);
  const appends = await Promise.allSettled(["a", "b", "c"].map(reason => store.append("run-1", retry(reason))));
  for (const append of appends) {
    expect(append.status).toBe("rejected");
    const reason: unknown = (append as PromiseRejectedResult).reason;
    expect(reason).toBeInstanceOf(QuasitError);
    expect(reason).toMatchObject({ code: codes.unavailable });
  }
  expect(sent).toEqual([JSON.stringify(retry("a"))]);
  // Once the queue has drained, an append to the same run is sent again.
  await store.append("run-1", retry("d"));
  expect(sent).toEqual([JSON.stringify(retry("a")), JSON.stringify(retry("d"))]);
});
