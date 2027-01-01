import { expect, it } from "vitest";

import type { TaskLimits } from "@quasit/core";

import { asAdmin } from "../../support/store/admin.ts";
import {
  admitted,
  hostedDatabase,
  hostedOutput,
  outline,
  patience,
  scriptOf,
  statusOf,
} from "../../support/durable/hosted.ts";
import { shortGraceMs } from "../../support/durable/closing.ts";
import { waitingWith } from "../../support/durable/local-changes.ts";
import { createWriteTables, dispatched, revoke, written } from "../../support/durable/local-writes.ts";
import type { Opening } from "../../support/durable/local-writes-host.ts";
import { localWritesProcess } from "../../support/durable/local-writes-process.ts";
import { holdLock } from "../../support/durable/lock.ts";
import { storedRun } from "../../support/durable/recorded.ts";
import { repository } from "../../support/ref-workspace.js";

const inNotes = "with: { namespace: notes }";

/** Goes on to its second write whatever its first ends with. */
const files = scriptOf(
  "jobs/root",
  `const end = (call: Promise<unknown>) => call.then(() => "answered", ({ code }: any) => code);
  return { first: await end(tools.first({ key: "one", value: 1 })), second: await end(tools.second({ key: "two", value: 2 })) };`,
  { first: ["kv/set", inNotes], second: ["kv/set", inNotes] },
);

const opened = ["0 4", "1 4:4:0:open", "2 4:4:0:enter", "3 4:4:0/0:call"];

async function started(limits: Partial<TaskLimits> = {}, options: Opening = {}) {
  const { database, revisions, keyValues } = await hostedDatabase();
  await createWriteTables(database);
  await keyValues.set("notes", "one", "before");
  const run = await admitted({ revisions }, await repository(files), { limits });
  const host = await localWritesProcess(database, options);
  const start = () => host.start(run);
  return { database, id: run.id, host, start };
}

const lockEntry = (database: string) => holdLock(database, "BEGIN; SELECT FROM quasit_kv WHERE key = 'one' FOR UPDATE");

/** A run whose first write waits for the lock of its entry. */
async function queued(limits?: Partial<TaskLimits>) {
  const world = await started(limits);
  const unlock = await lockEntry(world.database);
  await world.start();
  await expect.poll(() => waitingWith(world.database, "INSERT INTO quasit_kv"), patience).toBe(1);
  return { ...world, unlock };
}

/** Let the lock go, and wait until no transaction that waited for it is left. */
async function settledAfter(database: string, unlock: () => Promise<void>) {
  await unlock();
  const query = "SELECT FROM pg_locks WHERE relation = 'quasit_kv'::regclass";
  await expect.poll(async () => (await asAdmin(query, database)).rowCount, patience).toBe(0);
}

it("a write that waits as its run is cancelled is not made, nor is any after it", async () => {
  const { database, id, host, unlock } = await queued();
  await host.cancel(id);
  await settledAfter(database, unlock);
  await host.close();
  expect(await written(database)).toEqual([]);
  expect(await dispatched(database)).toBe(1);
  expect(await statusOf(database, id)).toBe("CANCELLED");
  expect(await outline(database, id)).toEqual(opened);
});

it("a write that waits as another server takes its run over is not made, nor is any after it", async () => {
  const { database, id, host, unlock } = await queued();
  const { owner_xid: before } = (await storedRun(database, id)) ?? {};
  const next = await localWritesProcess(database);
  await expect(next.result(id)).rejects.toThrow("run_interrupted");
  expect((await storedRun(database, id))?.owner_xid).not.toBe(before);
  await settledAfter(database, unlock);
  await host.close();
  expect(await written(database)).toEqual([]);
  expect(await dispatched(database)).toBe(1);
  expect(await outline(database, id)).toEqual(opened);
});

it("a write that waits as its binding is revoked is refused, and its run goes on", async () => {
  const { database, id, host, unlock } = await queued();
  await revoke(database, "first");
  await unlock();
  const ask = () => host.result(id);
  await expect(hostedOutput({ ask } as never, id)).resolves.toEqual({ first: "tool", second: "answered" });
  expect(await written(database)).toEqual(["notes two 2"]);
});

it("a close cuts a run off whose write waits for a lock, and leaves it pending without that write", async () => {
  const { database, id, host, unlock } = await queued();
  await expect(host.close(shortGraceMs)).resolves.toEqual({ status: "stopped" });
  expect(await statusOf(database, id)).toBe("PENDING");
  await settledAfter(database, unlock);
  expect(await written(database)).toEqual([]);
  expect(await outline(database, id)).toEqual(opened);
});

it("a run whose time ends as its write waits ends then, without that write", async () => {
  const { database, id, host, unlock } = await queued({ timeoutMs: 5_000 });
  await expect(host.result(id)).rejects.toThrow("SafeFailure: timeout");
  await settledAfter(database, unlock);
  expect(await written(database)).toEqual([]);
  expect(await dispatched(database)).toBe(1);
});

it.each([
  { what: "is lost with its connection", lost: "fails", limits: {} },
  { what: "never comes", lost: "never comes", limits: { timeoutMs: 5_000 } },
] as const)("a run stops when the answer to a commit $what, and writes nothing twice or after it", async given => {
  const { database, id, host, start } = await started(given.limits, { lost: given.lost });
  await start();
  await expect(host.result(id)).rejects.toThrow("SafeFailure: internal");
  expect(await written(database)).toEqual(["notes one 1"]);
  await host.close();
  const next = await localWritesProcess(database);
  await expect(next.result(id)).rejects.toThrow("SafeFailure: internal");
  expect(await written(database)).toEqual(["notes one 1"]);
  expect(await dispatched(database)).toBe(1);
  expect(await outline(database, id)).toEqual(opened);
});
