import { expect, it, vi } from "vitest";

import { listPendingNotices } from "@quasit/api/internal";

import { storeDecision } from "../../../src/store/notices/decided.js";
import type { FailureKey } from "../../../src/store/notices/events.js";
import { decisions } from "../../support/durable/decisions.js";
import { apiWorkspace, refusalOf, there } from "../../support/saved/api.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const runKey = (subject: string): FailureKey => ({ kind: "run", subject, episode: "1" });

/** An ID as long as one can be, which takes more bytes than characters. */
const longest = "a".padEnd(200, "é");

/** More than a page, of which the first ends with the second of four failures of one millisecond. */
const storeMany = `INSERT INTO quasit_failure_event
  (kind, subject, episode, reason, occurred_at, failed_task_id, task, source, workflow_id, name)
  SELECT 'connection', 'c' || n, 1, 'provider', n, NULL, NULL, NULL, NULL, 'mail' FROM generate_series(1, 48) AS n
  UNION ALL VALUES ('connection', 'late', 12, 'provider', 100, NULL, NULL, NULL, NULL, 'mail'),
    ('run', '${longest}', 1, 'timeout', 100, 't1', 'triage', NULL, 'w1', 'daily'),
    ('run', 'second', 1, 'failed', 100, 't1', 'triage', NULL, NULL, NULL),
    ('source_failure', 'w1', 2, 'tool', 100, 't2', 'triage', 'feed', NULL, 'daily')`;

withPostgres("the notices of failures over HTTP", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("lists what is pending in pages, with what blocks it", async () => {
    const { pool, viaOf } = await apiWorkspace(url(), opening);
    await pool.query(storeMany);
    const refused = { code: "missing_secret", kind: "connection", id: "c9" } as const;
    const blockers = ({ subject }: FailureKey) =>
      subject === "second" ? [refused, { ...refused, id: "c8" }] : undefined;
    const via = await viaOf({ mayReadRun: () => Promise.resolve(false), notices: { blockers } });

    const first = await listPendingNotices({}, { via });
    expect(first.notices.slice(0, 48).map(({ subject }) => subject)).toEqual(
      Array.from({ length: 48 }, (_, index) => `c${String(index + 1)}`),
    );
    const at = { occurredAt: 100 };
    expect(first.notices.slice(48)).toEqual([
      { kind: "connection", subject: "late", episode: "12", ...at, reason: "provider" },
      { ...runKey(longest), ...at, reason: "timeout", task: "triage", workflowId: "w1" },
    ]);

    await storeDecision(pool, runKey(longest), { disposition: "suppressed", suppression: "disabled" });
    expect(await listPendingNotices({ after: there(first.next) }, { via })).toEqual({
      notices: [
        { ...runKey("second"), ...at, reason: "failed", task: "triage", blockers: ["missing_secret"] },
        { kind: "source_failure", subject: "w1", episode: "2", ...at, reason: "tool", task: "feed" },
      ],
    });
    for (const place of ['[100,"late"]', '[100,"run","r1","one"]', String.raw`[100,"run","\ud800","1"]`]) {
      const after = Buffer.from(place).toString("base64url");
      expect(await refusalOf(listPendingNotices({ after }, { via }))).toEqual({
        ...{ status: 400, code: "invalid", reason: "malformed" },
      });
    }
  });
});
