import { expect, onTestFinished, vi } from "vitest";

import type { Sender } from "@quasit/api";
import type { TaskDriver } from "@quasit/core";

import { openSealedReads } from "../../../dist/durable/history/read-pool.js";
import { runTraceReader } from "../../../dist/durable/history/inspect/read.js";
import { engineEpoch } from "../../../dist/durable/library.js";
import { sealed } from "../../../dist/saved/check/run/evidence.js";
import { evidenceCodec } from "../../../dist/saved/check/run/stored-evidence.js";
import { digestOfSubject } from "../../../dist/saved/check/run/subject.js";
import type { SavedServerConfig } from "../../../dist/server/saved/config.js";
import { openSavedServer } from "../../../dist/server/saved/open.js";
import type { Queryable } from "../../../dist/store/queryable.js";
import { builtRing } from "../durable/built-ring.js";
import { fakeKey } from "../fake-key.js";
import { listening } from "../saved/api.js";
import { asAdmin, createDatabase, databaseUrl, randomName } from "../store/database.js";

export type Line = Readonly<Record<string, unknown>>;

/** How many runs one server carries out at once. */
export const placesOfRuns = 10;

/** A database of one test, with what asks it from a session that ends with each statement. */
export async function ownDatabase() {
  const database = randomName("quasit_server");
  const drop = await createDatabase(database);
  onTestFinished(async () => {
    await drop();
  });
  const db: Queryable = { query: (text, values) => asAdmin(text, database, values) };
  return { database, db, url: databaseUrl(database) };
}

/** End the session of this database alone that holds the lock of its server. */
export const endLockSession = `SELECT pg_terminate_backend(pid) FROM pg_locks
  WHERE locktype = 'advisory' AND (classid::bigint << 32 | objid::bigint) = 124748960065908
    AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;

/** End every session of this database but that one and the one that asks. */
export const endOtherSessions = `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
  WHERE datname = current_database() AND pid <> pg_backend_pid() AND pid NOT IN (
    SELECT pid FROM pg_locks WHERE locktype = 'advisory'
      AND (classid::bigint << 32 | objid::bigint) = 124748960065908)`;

/** An inference driver that is asked for nothing but its limit and its close. */
export const quietInference = () => ({
  versions: [1],
  open: () => Promise.reject(new Error("No task asks a model")),
  close: vi.fn<TaskDriver["close"]>(() => Promise.resolve()),
  setMaxSessions: vi.fn<(maxSessions?: number) => void>(),
});

const ofLibrary = new Set<unknown>(["library warning", "library error"]);

/** What a server is opened with, and what its log has by now, but for the lines of the library: when it warns is its own. */
export function configured(url: string, given: Partial<SavedServerConfig> = {}) {
  const log: Line[] = [];
  const config: SavedServerConfig = {
    ...{ url, receiptKey: fakeKey(7), secretKey: fakeKey(9), graceMs: 20_000 },
    runKeys: { current: "fake", keys: { fake: fakeKey(1) } },
    log: entry => ofLibrary.has(entry.msg) || log.push(entry),
    inference: () => Promise.resolve(quietInference()),
    ...given,
  };
  return { config, log };
}

/** Open a server and serve its API on loopback, until the test ends or closes it. */
export async function openedServer(url: string, given: Partial<SavedServerConfig> = {}) {
  const { config, log } = configured(url, given);
  const server = await openSavedServer(config);
  onTestFinished(async () => {
    void server.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  });
  /** Until the log has this line. */
  const told = (line: Line, timeout = 20_000) =>
    vi.waitFor(
      () => {
        expect(log).toContainEqual(expect.objectContaining(line));
      },
      { timeout, interval: 50 },
    );
  const via: Sender = await listening(server.api);
  return { server, log, told, via };
}

/** Claim each task version for this release, as a server leaves it that dies while it prepares them. */
export const claimedByAnother = (db: Queryable) =>
  db.query(
    `INSERT INTO quasit_task_attempt (version_id, abi, attempt_id, expires_at, failures)
      SELECT version_id, abi, 'of another', 9e15, 0 FROM quasit_task_outcome`,
  );
/** Have those claims run out after so long. */
export const claimedFor = (db: Queryable, ms: number) =>
  db.query("UPDATE quasit_task_attempt SET expires_at = extract(epoch FROM clock_timestamp()) * 1000 + $1", [ms]);

/** Have them fail instead, as where the heap was used up, and not be tried again for so long. */
export const exhaustedFor = (db: Queryable, ms: number) =>
  db.query(
    `UPDATE quasit_task_attempt SET attempt_id = NULL, expires_at = NULL, failures = 1, reason = 'out_of_memory',
      retry_at = extract(epoch FROM clock_timestamp()) * 1000 + $1`,
    [ms],
  );

/** Leave what is stored as an earlier release does that prepares tasks otherwise. */
export async function asOfEarlierRelease(db: Queryable) {
  const abi = "of an earlier release";
  await db.query("UPDATE quasit_task_outcome SET abi = $1", [abi]);
  const { rows } = await db.query("SELECT id, evidence FROM quasit_validation WHERE scope = 'full' AND evidence <> ''");
  for (const { id, evidence } of rows as { readonly id: string; readonly evidence: Uint8Array }[]) {
    const { subject: made, ...others } = evidenceCodec.decode(evidence);
    const subject = { ...made, tasks: made.tasks.map(task => ({ ...task, abi })) };
    const bytes = evidenceCodec.encode(sealed({ ...others, subject, subjectDigest: digestOfSubject(subject) }));
    await db.query("UPDATE quasit_validation SET evidence = $2 WHERE id = $1", [id, bytes]);
  }
}

/** How a run ended, and what each of its calls and its root came to. */
export async function endOf(url: string, id: string) {
  const sessions = await openSealedReads({ url });
  const read = runTraceReader({ sessions, keys: builtRing });
  try {
    return await vi.waitFor(
      async () => {
        const answer = await read({ id, epoch: engineEpoch }, () => Promise.resolve(true));
        const trace = "trace" in answer ? answer.trace : undefined;
        expect(trace?.status).toMatch(/SUCCESS|ERROR/);
        const closed = trace?.steps.find(step => step.tag === "task-close" && step.path === "0");
        return { status: trace?.status, root: closed && "body" in closed ? closed.body : undefined };
      },
      { timeout: 20_000, interval: 50 },
    );
  } finally {
    await sessions.close();
  }
}
