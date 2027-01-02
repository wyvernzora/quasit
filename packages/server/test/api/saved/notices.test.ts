import { expect, it, vi } from "vitest";

import type { Sender } from "@quasit/api";
import { dismissNotice, listPendingNotices, lookupReceipt } from "@quasit/api/internal";

import { storeDecision } from "../../../src/store/notices/decided.js";
import type { Telling } from "../../../dist/runs/notices/telling.js";
import { notificationIdOf } from "../../../src/runs/notices/notice.js";
import { type FailureKey, storeFailure, storeRunFailure } from "../../../src/store/notices/events.js";
import { decisions, replace } from "../../support/durable/decisions.js";
import { principal } from "../../support/durable/saves.js";
import { apiOfStarts, apiWorkspace, posted, refusalOf, there } from "../../support/saved/api.js";
import { telling, tellingWith } from "../../support/saved/telling.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const never = () => Promise.resolve(false);
const patience = { timeout: 20_000, interval: 20 };
const connectionKey = { kind: "connection", subject: "c1", episode: "1" } as const;
const runKey = (subject: string) => ({ kind: "run", subject, episode: "1" }) as const;

type Dismissal = Parameters<typeof dismissNotice>[0];

/** What the dismissal is answered, which has to be a decision. */
async function resultOf(request: Dismissal, via: Sender) {
  const answered = await dismissNotice(request, { via });
  return answered.state === "completed" ? answered.result : undefined;
}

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

/** One more than a page, as an earlier release stored them. */
const storeBroken = `INSERT INTO quasit_failure_event (kind, subject, episode, reason, occurred_at, name)
  SELECT 'workflow', 'w' || n, 1, 'provider', n, 'daily' FROM generate_series(1, 51) AS n`;

/** When an operator dismisses a failure while the run that tells of it is being started, and what is decided then. */
const races = [
  { when: "before", isQueueing: false, decided: { disposition: "dismissed" }, queued: [] },
  {
    ...{ when: "as", isQueueing: true },
    decided: { disposition: "admitted", runId: notificationIdOf(connectionKey) },
    queued: [notificationIdOf(connectionKey)],
  },
];

withPostgres("the notices of failures over HTTP", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("lists what is pending in pages, with what blocks it", async () => {
    const { pool, viaOf } = await apiWorkspace(url(), opening);
    await pool.query(storeMany);
    const refused = { code: "missing_secret", kind: "connection", id: "c9" } as const;
    const blockers = ({ subject }: FailureKey) =>
      subject === "second" ? [refused, { ...refused, id: "c8" }] : undefined;
    const via = await viaOf({ mayReadRun: never, notices: { blockers } });

    const first = await listPendingNotices({}, { via });
    expect(first.notices.slice(0, 48).map(({ subject }) => subject)).toEqual(
      Array.from({ length: 48 }, (_, index) => `c${String(index + 1)}`),
    );
    const at = { occurredAt: 100 };
    expect(first.notices.slice(48)).toEqual([
      { kind: "connection", subject: "late", episode: "12", ...at, reason: "provider" },
      { ...runKey(longest), ...at, reason: "timeout", task: "triage", automationId: "w1" },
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

  /** An installation whose failure task can be started, with a connection and a run that failed. */
  async function failing() {
    const workspace = await apiOfStarts(url(), opening);
    // A run that tells of the same failure in another test has the same ID.
    await workspace.pool.query("TRUNCATE dbos.workflow_status, dbos.workflow_input CASCADE");
    await workspace.stores.decide(async ({ db }) => {
      await storeFailure(db, { kind: "connection", id: "c1", name: "mail" }, "internal");
      await storeRunFailure(db, "r1", "failed", { task: { id: "t1", name: "triage" } });
    });
    const requestOf = async (failure: Dismissal["failure"] = connectionKey, reason = "known") => {
      const { requestId } = await workspace.stamp();
      return { requestId, failure, reason };
    };
    const pending = async (via: Sender) => (await listPendingNotices({}, { via })).notices.map(one => one.subject);
    return { ...workspace, requestOf, pending };
  }

  it.each(races)("decides once if dismissed $when the run that tells of it is queued", async race => {
    const { viaOf, requesting, requestOf, runs } = await failing();
    const via = await viaOf({ mayReadRun: never });
    const request = await requestOf();
    const answered = Promise.withResolvers<unknown>();
    const dismissed = () => {
      answered.resolve(dismissNotice(request, { via }));
      return answered.promise;
    };
    const given = tellingWith(requesting, opening.library());
    const prepare: Telling["prepare"] = async asked => {
      const prepared = await given.prepare(asked);
      if (asked.notice.event !== "connection broken" || !("admit" in prepared)) {
        return prepared;
      }
      await (!race.isQueueing && dismissed());
      return {
        admit: transaction => {
          void (race.isQueueing && dismissed());
          return prepared.admit(transaction);
        },
      };
    };
    const { log } = telling({ ...given, prepare });
    const result = { ...race.decided, decidedAt: expect.any(Number) as number };
    expect(await answered.promise).toMatchObject({ state: "completed", requestId: request.requestId, result });
    await expect
      .poll(() => log, patience)
      .toMatchObject([
        { kind: "connection", disposition: race.decided.disposition },
        { kind: "run", disposition: "admitted" },
      ]);
    expect((await runs()).map(({ id }) => id)).toEqual([...race.queued, notificationIdOf(runKey("r1"))]);
  });

  it("answers the first result again, also by another server after the first answer was lost", async () => {
    const { via, viaOf, services, session, takeOver, requestOf, pool, pending } = await failing();
    const request = await requestOf(connectionKey, "é".repeat(2_048));
    replace(session, "COMMIT", async query => {
      await query("COMMIT");
      throw new Error("Query read timeout");
    });
    expect(await refusalOf(dismissNotice(request, { via }))).toEqual({ status: 503, code: "unavailable" });
    await opening.terminate(session);
    const { stores } = await takeOver();
    const next = await viaOf({ operating: { ...services.operating, decide: stores.decide } });

    const first = await dismissNotice(request, { via: next });
    expect(first).toMatchObject({ state: "completed", requestId: request.requestId });
    const { rows } = await pool.query(
      `SELECT disposition, actor, reason, decided_at AS "decidedAt" FROM quasit_notice`,
    );
    const { decidedAt, ...decision } = rows[0] as { decidedAt: number };
    expect(decision).toEqual({ disposition: "dismissed", actor: principal, reason: request.reason });
    const result = { disposition: "dismissed", decidedAt };
    expect(await resultOf(request, next)).toEqual(result);
    expect(await lookupReceipt({ requestId: request.requestId }, { via: next })).toEqual(first);
    expect(await resultOf(await requestOf(connectionKey, "another reason"), next)).toEqual(result);
    const reused = dismissNotice({ ...request, reason: "another reason" }, { via: next });
    expect(await refusalOf(reused)).toEqual({ status: 409, code: "conflict", reason: "reused" });
    expect(await pending(next)).toEqual(["r1"]);
  });

  it("dismisses nothing that never failed or is hidden, nor without a reason that can be kept", async () => {
    const { via, viaOf, appWith, requestOf, pending } = await failing();
    const hidden = await viaOf({ mayReadRun: never });
    const missing = { status: 404, code: "not_found" };
    const unfailed = await requestOf({ ...connectionKey, episode: "2" });
    expect(await refusalOf(dismissNotice(unfailed, { via }))).toEqual(missing);
    expect(await refusalOf(dismissNotice(await requestOf(runKey("r1")), { via: hidden }))).toEqual(missing);
    for (const [reason, why] of [
      [" \n", "malformed"],
      ["a\0b", "malformed"],
      ["é".repeat(2_048) + "e", "message_too_long"],
    ] as const) {
      const text = JSON.stringify(await requestOf(connectionKey, reason));
      const { status, body } = await posted(appWith(), "/v2/notices/dismiss", [text]);
      expect([status, body]).toEqual([400, { code: "invalid", reason: why, pointer: "/reason" }]);
    }
    expect(await pending(via)).toEqual(["c1", "r1"]);
  });

  it("tells of a broken automation by its kind, pages from it and takes that back, however the kind is stored", async () => {
    const { via, pool, requestOf, pending } = await failing();
    await pool.query("DELETE FROM quasit_failure_event");
    await pool.query(storeBroken);
    const first = await listPendingNotices({}, { via });
    const key = { kind: "automation", subject: "w50", episode: "1" } as const;
    expect(first.notices.at(-1)).toMatchObject(key);
    const second = await listPendingNotices({ after: there(first.next) }, { via });
    expect(second.notices.map(({ subject }) => subject)).toEqual(["w51"]);

    expect(await resultOf(await requestOf(key), via)).toMatchObject({ disposition: "dismissed" });
    expect((await pool.query("SELECT kind, subject FROM quasit_notice")).rows).toEqual([
      { kind: "workflow", subject: "w50" },
    ]);
    expect(await pending(via)).not.toContain("w50");
  });

  it("dismisses nothing for an operator who loses the right before the decision", async () => {
    const { via, viaOf, services, requestOf, pending } = await failing();
    const request = await requestOf();
    const mayOperate = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    const losing = await viaOf({ operating: { ...services.operating, mayOperate } });
    expect(await refusalOf(dismissNotice(request, { via: losing }))).toEqual({ status: 403, code: "forbidden" });
    expect(await pending(via)).toEqual(["c1", "r1"]);
    expect(await lookupReceipt({ requestId: request.requestId }, { via })).toMatchObject({ state: "unseen" });
  });
});
