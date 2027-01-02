import { expect, it, onTestFinished, vi } from "vitest";

import { codes } from "@quasit/core";

import {
  storeFailure,
  storeRecovery,
  storeRunFailure,
  type SubjectFailure,
} from "../../../src/store/notices/events.js";
import type { Queryable } from "../../../src/store/queryable.js";

import { mail, type Reporters, triage, withReporters } from "./fixture.js";

vi.setConfig({ testTimeout: 30_000 });

const source: SubjectFailure = { kind: "source_failure", id: "mail", ...mail };
const ofRun = { task: triage };
const row = { kind: "source_failure", subject: "mail" };
const occurredAt = expect.any(Number) as number;

withReporters("the events of failures", (reporters: Reporters) => {
  const { begin, committed, someoneWaits, restart, events, facts, episodes } = reporters;
  const fail = (session: Queryable) => storeFailure(session, source, "provider");
  const recover = (session: Queryable) => storeRecovery(session, source);

  it("stores one event for each episode of a subject that fails twice, recovers and fails again after a restart", async () => {
    const first = await committed(fail);
    expect(first).toEqual({ ...row, episode: "1", reason: "provider", occurredAt });
    expect(await committed(fail)).toBeUndefined();
    await restart();
    expect(await committed(fail)).toBeUndefined();
    expect(await events()).toEqual([first]);

    await committed(recover);
    expect(await episodes()).toEqual([{ ...row, episode: "1", failing: false }]);
    expect(await events()).toEqual([first]);
    await restart();
    const second = await committed(fail);
    expect(second).toEqual({ ...row, episode: "2", reason: "provider", occurredAt });
    expect(await committed(fail)).toBeUndefined();
    expect(await events()).toEqual([first, second]);
    expect(await episodes()).toEqual([{ ...row, episode: "2", failing: true }]);
  });

  it("ends the episode of the subject that recovers, and of no other of its kind", async () => {
    const other: SubjectFailure = { ...source, id: "calendar" };
    await committed(fail);
    await committed(session => storeFailure(session, other, "provider"));
    await committed(recover);
    expect(await committed(session => storeFailure(session, other, "provider"))).toBeUndefined();
    expect(await events()).toHaveLength(2);
  });

  it("keeps a name cut to its length, as text that Postgres takes", async () => {
    const connection: SubjectFailure = { kind: "connection", id: "c1", name: `\0\ud800${"a".repeat(399)}😀😀` };
    await committed(session => storeFailure(session, connection, "provider"));
    const none = { failedTaskId: null, task: null, source: null, automationId: null };
    expect(await facts()).toEqual([{ ...none, name: `\ufffd${"a".repeat(399)}😀` }]);
  });

  it("keeps neither the episode nor its event if the caller rolls back", async () => {
    const session = await begin();
    expect(await fail(session)).toMatchObject({ episode: "1" });
    expect(await storeRunFailure(session, "one", "failed", ofRun)).toMatchObject({ kind: "run" });
    await session.query("ROLLBACK");
    expect(await events()).toEqual([]);
    expect(await episodes()).toEqual([]);
    expect(await committed(fail)).toMatchObject({ episode: "1" });
  });

  it.each([
    { state: "never failed", episode: "1", prepare: () => Promise.resolve() },
    {
      state: "recovered",
      episode: "2",
      prepare: async () => {
        await committed(fail);
        await committed(recover);
      },
    },
  ])("begins one episode when two report a subject that $state at once", async ({ episode, prepare }) => {
    await prepare();
    const before = await events();
    const winner = await begin();
    const rival = await begin();
    const won = await fail(winner);
    const lost = fail(rival);
    await someoneWaits();
    await winner.query("COMMIT");
    expect(await lost).toBeUndefined();
    await rival.query("COMMIT");
    expect(won).toMatchObject({ episode });
    expect(await events()).toEqual([...before, won]);
    expect(await episodes()).toEqual([{ ...row, episode, failing: true }]);
  });

  it("lets the second of two reporters begin the episode if the first rolls back", async () => {
    const first = await begin();
    const second = await begin();
    await fail(first);
    const next = fail(second);
    await someoneWaits();
    await first.query("ROLLBACK");
    expect(await next).toMatchObject({ episode: "1" });
    await second.query("COMMIT");
    expect(await events()).toEqual([await next]);
  });

  it("stores one event when two report the end of a run at once", async () => {
    const first = await begin();
    const second = await begin();
    const event = await storeRunFailure(first, "one", "timeout", ofRun);
    const repeated = storeRunFailure(second, "one", "stopped_unknown", ofRun);
    await someoneWaits();
    await first.query("COMMIT");
    expect(await repeated).toBeUndefined();
    await second.query("COMMIT");
    expect(event).toEqual({ kind: "run", subject: "one", episode: "1", reason: "timeout", occurredAt });
    expect(await events()).toEqual([event]);
  });

  it("takes the time of the failure, not of its transaction, from the database's clock", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 0 });
    onTestFinished(() => void vi.useRealTimers());
    const session = await begin();
    const databaseTime = "SELECT extract(epoch FROM clock_timestamp())::double precision * 1000 AS now";
    const now = async () => ((await session.query(databaseTime)).rows[0] as { now: number }).now;
    await session.query("SELECT pg_sleep(0.05)");
    const earliest = Math.floor(await now());
    const stored = [await fail(session), await storeRunFailure(session, "one", "failed", ofRun)];
    const latest = await now();
    for (const event of stored) {
      expect(event?.occurredAt).toBeGreaterThanOrEqual(earliest);
      expect(event?.occurredAt).toBeLessThanOrEqual(latest);
      expect(event?.occurredAt).toSatisfy(Number.isInteger);
    }
  });
});

it("refuses an ID that the database would not keep as it is, and asks nothing", async () => {
  const query = vi.fn(() => Promise.resolve({ rows: [], rowCount: 0 }));
  const refused = { code: codes.invalid };
  await expect(storeRunFailure({ query }, "\ud800", "failed", ofRun)).rejects.toMatchObject(refused);
  await expect(storeFailure({ query }, { ...source, id: "a\0" }, "tool")).rejects.toMatchObject(refused);
  await expect(storeRecovery({ query }, { ...source, id: "a\0" })).rejects.toMatchObject(refused);
  expect(query).not.toHaveBeenCalled();
});

it("fails as unavailable with a fixed message that does not quote the database", async () => {
  const failing: Queryable = { query: () => Promise.reject(new Error("refused by host")) };
  const unavailable = { code: codes.unavailable, message: "Database request failed" };
  await expect(storeRunFailure(failing, "one", "failed", ofRun)).rejects.toMatchObject(unavailable);
  await expect(storeFailure(failing, source, "tool")).rejects.toMatchObject(unavailable);
  await expect(storeRecovery(failing, source)).rejects.toMatchObject(unavailable);
});
