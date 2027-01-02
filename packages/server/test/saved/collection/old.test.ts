import { expect, it, onTestFinished, vi } from "vitest";

import { wholeDocument } from "@quasit/api/internal";

import { historyMs, keepCollecting } from "../../../src/saved/collection/keep.js";
import type { LogEntry } from "../../../src/server/log-sink.js";
import { decisions } from "../../support/durable/decisions.js";
import { polledInstallation } from "../../support/saved/polling.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const age = `INSERT INTO quasit_notice (kind, subject, episode, disposition, decided_at, suppression)
  SELECT kind, subject, episode, 'suppressed', 0, 'disabled' FROM quasit_failure_event;
UPDATE quasit_poll_attempt SET decided_at = 0;
UPDATE quasit_workflow_occupancy SET start_at = 0, end_at = 0`;

withPostgres("the collection of what polls leave", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("is kept for longer than any interval", () => {
    const everyMs = { maximum: expect.toSatisfy((longest: number) => longest < historyMs) as number };
    expect(wholeDocument).toMatchObject({ components: { schemas: { PollProducer: { properties: { everyMs } } } } });
  });

  it("goes once it is old, which the log counts", async () => {
    const { polled, pool, stored } = await polledInstallation(url(), opening, { does: { ends: "throws" } });
    await polled();
    await pool.query(age);
    const log: LogEntry[] = [];
    const collecting = keepCollecting(pool, entry => log.push(entry));
    onTestFinished(collecting.close);
    const counts = { evidence: 0, snapshots: 0, receipts: 0, failures: 1, polls: 1 };
    await expect.poll(() => log).toMatchObject([{ level: "info", msg: "saved records collected", ...counts }]);
    expect(await stored()).toEqual([]);
  });
});
