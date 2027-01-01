import { expect, it } from "vitest";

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
import { atCommit, createWriteTables, dispatched, written } from "../../support/durable/local-writes.ts";
import type { Held } from "../../support/durable/local-writes-host.ts";
import { localWritesProcess } from "../../support/durable/local-writes-process.ts";
import { interruptions } from "../../support/durable/recorded.ts";
import { repository } from "../../support/ref-workspace.js";

const inNotes = "with: { namespace: notes }";

/** Makes the write, and another once that has its result. */
const writing = (call: string) =>
  scriptOf(
    "jobs/root",
    `const answer = await ${call};
    await tools.set({ key: "suffix", value: 1 });
    return { answer };`,
    { set: ["kv/set", inNotes], claim: "lease/claim" },
  );

const writes = [
  { what: "a set", call: `tools.set({ key: "one", value: 1, ttlSeconds: 600 })`, noted: "notes one 1" },
  { what: "a claim", call: `tools.claim({ entries: [{ key: "one" }], ttlSeconds: 600 })`, noted: "lease one" },
];

/** The entries and leases that there are, with the ID and the expiry of each. */
async function stored(database: string) {
  const query = `SELECT key, value, expires_at FROM quasit_kv UNION ALL
    SELECT key, id, expires_at FROM quasit_lease_acquisitions ORDER BY 1`;
  return (await asAdmin(query, database)).rows as unknown[];
}

/** A run that makes the write on a host that stops there, and what it takes to be sure that the host has come to it. */
async function begun(call: string, held: Held) {
  const { database, revisions } = await hostedDatabase();
  await createWriteTables(database);
  const run = await admitted({ revisions }, await repository(writing(call)));
  const host = await localWritesProcess(database, { held });
  await host.start(run);
  return { database, id: run.id, host };
}

const opened = ["0 5", "1 5:5:0:open", "2 5:5:0:enter", "3 5:5:0/0:call"];

/** Have two hosts take the run up in turn, neither of which may do anything for it but end it. */
async function takenUpTwice(database: string, id: string) {
  for (const nth of ["first", "second"]) {
    const next = await localWritesProcess(database);
    await expect(next.result(id), nth).rejects.toThrow("SafeFailure: run_interrupted");
    // A second launch in a row that ended without a close would hold the runs.
    await next.close();
  }
  expect(await statusOf(database, id)).toBe("ERROR");
}

it.each(writes)("$what is made once when the host dies after its commit, before its result is stored", async write => {
  const { database, id, host } = await begun(write.call, { at: "before", step: 4 });
  await expect.poll(() => written(database), patience).toEqual([write.noted]);
  const before = await stored(database);
  expect(before).toHaveLength(1);
  await host.kill();
  expect(await outline(database, id)).toEqual(opened);

  await takenUpTwice(database, id);
  expect(await written(database)).toEqual([write.noted]);
  expect(await dispatched(database)).toBe(1);
  expect(await stored(database)).toEqual(before);
  expect(await outline(database, id)).toEqual(opened);
  expect(await interruptions(database, id)).toEqual([
    { reason: "unanswered_call", position: 3, path: "0/0", count: 1 },
  ]);
});

/** How many sessions have a transaction open in which they have written. */
const unfinished = async (database: string) => {
  const query = `SELECT FROM pg_stat_activity
    WHERE datname = current_database() AND state = 'idle in transaction' AND backend_xid IS NOT NULL`;
  return (await asAdmin(query, database)).rowCount;
};

it.each(writes)("$what is not made when the host dies before its commit, nor when it is taken up", async write => {
  const { database, id, host } = await begun(write.call, { at: "commit" });
  await expect.poll(() => host.output(), patience).toContain(atCommit);
  expect(await unfinished(database)).toBe(1);
  await host.kill();

  await takenUpTwice(database, id);
  expect(await written(database)).toEqual([]);
  expect(await stored(database)).toEqual([]);
  expect(await dispatched(database)).toBe(1);
  expect(await outline(database, id)).toEqual(opened);
  expect(await interruptions(database, id)).toEqual([
    { reason: "unanswered_call", position: 3, path: "0/0", count: 1 },
  ]);
});

it.each(writes)("$what is not repeated when the host dies after its result is stored", async write => {
  const { database, id, host } = await begun(write.call, { at: "after", step: 4 });
  const answered = [...opened, "4 5:5:0/0:result"];
  await expect.poll(() => outline(database, id), patience).toEqual(answered);
  const before = await stored(database);
  await host.kill();

  await takenUpTwice(database, id);
  expect(await written(database)).toEqual([write.noted]);
  expect(await dispatched(database)).toBe(1);
  expect(await stored(database)).toEqual(before);
  expect(await outline(database, id)).toEqual(answered);
  expect(await interruptions(database, id)).toMatchObject([{ reason: "ambiguous_stop", count: 1 }]);
});

it("a run that nothing stops makes each of its writes, and tells its task no private field", async () => {
  const { database, revisions } = await hostedDatabase();
  await createWriteTables(database);
  const call = `tools.claim({ entries: [{ key: "one", value: null }, { key: "two" }], ttlSeconds: 600 })`;
  const run = await admitted({ revisions }, await repository(writing(call)));
  const host = await localWritesProcess(database);
  await host.start(run);
  const ask = () => host.result(run.id);
  await expect(hostedOutput({ ask } as never, run.id)).resolves.toEqual({ answer: { claimed: [null, "two"] } });
  expect((await written(database)).sort()).toEqual(["lease one", "lease two", "notes suffix 1"]);
  expect(host.output()).toBe("");
});
