import { expect, it } from "vitest";

import type { RunEvent } from "@quasit/core";

import { openPostgres } from "../../../src/store/open/postgres.js";
import { asAdmin, limits, withPostgres } from "../../support/store/database.js";

withPostgres("append order", url => {
  it("stores 200 appends that were not awaited in the order they were made", async () => {
    const db = await openPostgres(url(), limits);
    try {
      const header = { runId: "run-1", task: "example", startedAt: 1 };
      await db.runs.create(header);
      const events = Array.from({ length: 200 }, (_, i): RunEvent => ({
        type: "retry",
        at: 2,
        invocationId: "root",
        reason: `attempt ${String(i)}`,
      }));
      await Promise.all(events.map(event => db.runs.append(header.runId, event)));
      expect((await db.runs.read(header.runId))?.events).toEqual(events);
    } finally {
      await db.close();
    }
  });
});

// A database of its own: on a table this small the server scans rows in stored order rather than by the key.
withPostgres("read order", (url, database) => {
  it("reads events by sequence number, not in the order the table stores them", async () => {
    const db = await openPostgres(url(), limits);
    try {
      const header = { runId: "run-2", task: "example", startedAt: 1 };
      await db.runs.create(header);
      const events = Array.from({ length: 5 }, (_, i): RunEvent => ({
        type: "retry",
        at: 2,
        invocationId: "root",
        reason: `attempt ${String(i)}`,
      }));
      for (const event of events) {
        await db.runs.append(header.runId, event);
      }
      // Rewrite the first event's row at the end of the table, so a scan without an order returns it last.
      const move = `WITH moved AS (DELETE FROM quasit_run_events WHERE run_id = $1 AND seq = 1 RETURNING *)
        INSERT INTO quasit_run_events SELECT * FROM moved`;
      await asAdmin(move, database, [header.runId]);
      const stored = await asAdmin("SELECT seq FROM quasit_run_events WHERE run_id = $1", database, [header.runId]);
      expect(stored.rows.map(row => (row as { seq: number }).seq)).toEqual([2, 3, 4, 5, 1]);
      expect((await db.runs.read(header.runId))?.events).toEqual(events);
    } finally {
      await db.close();
    }
  });
});
