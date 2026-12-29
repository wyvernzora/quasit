import { setTimeout as sleep } from "node:timers/promises";

import { expect, it } from "vitest";

import { randomName } from "../../../store-postgres/test/database.js";
import { changed, completions, sentinel, steps, ttlSeconds } from "../support/durable/changing.ts";
import { durableProcess } from "../support/durable/child.ts";
import { allExecuted, executed, hold, release, storedRun } from "../support/durable/recorded.ts";
import { claimsUncommitted, openTransactions } from "../support/durable/sessions.ts";

const patience = { timeout: 10_000 };

/** A process with a new database that lets runs begin. */
async function newServer(database: string) {
  const server = durableProcess();
  await server.ask("open", database);
  await server.ask("ready");
  return server;
}

/** The answer of the run after the next launch, on a new process. */
async function answerAfterRestart(database: string, id: string) {
  const next = durableProcess();
  await next.ask("reopen", database);
  await next.ask("ready");
  return JSON.parse((await next.ask("result", id)) as string) as unknown;
}

interface Claimed {
  claim: { at: number; won: boolean[] };
  set: { at: number };
}

/** The rows of one execution of each change, at the times it answered. */
const rowsOf = ({ claim, set }: Claimed) => ({
  leases: ["a", "b"].map(key => ({ key, expires_at: claim.at + ttlSeconds * 1000 })),
  entries: [{ key: "entry", value: '"value"', expires_at: set.at + ttlSeconds * 1000 }],
});

/** Start the run on a process that is killed around the commit of a change, and answer what the tables hold then. */
async function changedWhenKilled(database: string, change: "claim" | "set", moment: "before" | "after") {
  const server = await newServer(database);
  await server.ask("killIn", change, { moment });
  await server.ask("start", "one", { input: "claimThenSet" });
  await server.ended;
  expect(await storedRun(database, "one")).toMatchObject({ status: "PENDING" });
  return changed(database);
}

it.each(["claim", "set"] as const)(
  "a run killed once its %s is committed gets the answer of that execution and does not repeat it",
  async change => {
    const database = randomName("quasit_test");
    const before = await changedWhenKilled(database, change, "after");
    expect(before.leases).toHaveLength(2);
    expect(before.entries).toHaveLength(change === "set" ? 1 : 0);
    const answer = (await answerAfterRestart(database, "one")) as Claimed;
    expect(await executed(database, "one")).toEqual(["claim", "set"]);
    expect(answer.claim.won).toEqual([true, true]);
    const after = await changed(database);
    expect(after).toEqual(rowsOf(answer));
    expect(after).toMatchObject(change === "set" ? before : { leases: before.leases });
  },
);

it.each([
  ["claim", { leases: 0, entries: 0 }, ["claim", "claim", "set"]],
  ["set", { leases: 2, entries: 0 }, ["claim", "set", "set"]],
] as const)(
  "a run killed before its %s is committed repeats it and stores it once",
  async (change, rows, executions) => {
    const database = randomName("quasit_test");
    const { leases, entries } = await changedWhenKilled(database, change, "before");
    expect({ leases: leases.length, entries: entries.length }).toEqual(rows);
    const answer = (await answerAfterRestart(database, "one")) as Claimed;
    expect(await executed(database, "one")).toEqual(executions);
    expect(answer.claim.won).toEqual([true, true]);
    expect(await changed(database)).toEqual(rowsOf(answer));
  },
);

it("a change of one run is not begun before that of another is committed, so crossing claims do not deadlock", async () => {
  const database = randomName("quasit_test");
  const server = await newServer(database);
  await hold(database, "ab between");
  await server.ask("start", "ab", { input: "claimInOrder" });
  await expect.poll(() => claimsUncommitted(database), patience).toBe(1);
  await server.ask("start", "ba", { input: "claimInOrder" });
  await expect.poll(() => storedRun(database, "ba"), patience).toMatchObject({ status: "PENDING" });
  // Time in which it would begin its change.
  await sleep(500);
  await release(database, "ab between");
  const answerOf = (id: string) => server.ask("result", id).catch(String);
  const answers = [await answerOf("ab"), await answerOf("ba")];
  expect(await allExecuted(database)).toEqual(["ab claim", "ab claimed", "ba claim", "ba claimed"]);
  expect(answers).toEqual(["[true,true]", "[false,false]"]);
  expect((await changed(database)).leases).toHaveLength(2);
  await expect.poll(() => openTransactions(database), patience).toBe(0);
});

it(
  "a change that waits longer for another than for a connection is made once all the same",
  { timeout: 60_000 },
  async () => {
    const database = randomName("quasit_test");
    const server = await newServer(database);
    await hold(database, "one claim");
    await server.ask("start", "one", { input: "claimThenSet" });
    await expect.poll(() => claimsUncommitted(database), patience).toBe(1);
    await server.ask("start", "two", { input: "claimThenSet" });
    // The library logs that the wait for the one session was given up, after 10 s.
    await expect.poll(server.output, { timeout: 30_000 }).toContain("timeout exceeded when trying to connect");
    await release(database, "one claim");
    expect(await server.ask("result", "two").catch(String)).toContain('"won":[false,false]');
    expect(await executed(database, "two")).toEqual(["claim", "set"]);
  },
);

it("a run that makes two changes at once gets the answer of each", async () => {
  const database = randomName("quasit_test");
  const server = await newServer(database);
  await server.ask("start", "one", { input: "claimAndSetAtOnce" });
  const answer = JSON.parse((await server.ask("result", "one")) as string) as Claimed;
  expect(await changed(database)).toEqual(rowsOf(answer));
});

/** All that a failure has. */
const failure = (code: string) => ({ name: "SafeFailure", message: code, code });

const failures = {
  "duplicate key": failure("internal"),
  "bad value": failure("internal"),
  coded: failure("limit"),
  plain: failure("internal"),
  "one of three": failure("invalid"),
};

it("what a change throws reaches its run and the library's tables as a code, and nothing is stored", async () => {
  const database = randomName("quasit_test");
  const server = await newServer(database);
  await hold(database, "one claim");
  await server.ask("start", "one", { input: "failThenClaim" });
  await expect.poll(() => executed(database, "one"), patience).toEqual([...Object.keys(failures), "claim"]);
  expect(await changed(database)).toEqual({ leases: [], entries: [] });
  const kept = [...(await completions(database, "one")), ...(await steps(database, "one"))];
  expect(kept).toHaveLength(10);
  expect(kept.filter(row => row.includes(sentinel))).toEqual([]);
  expect(kept.filter(row => row.includes("SafeFailure"))).toHaveLength(10);
  await release(database, "one claim");
  const answer = JSON.parse((await server.ask("result", "one")) as string) as unknown;
  expect(answer).toHaveProperty("failures", failures);
  expect(answer).toHaveProperty("claim.won", [true, true]);
});

it("a run killed once the failure of a change is stored gets the same code and does not repeat the change", async () => {
  const database = randomName("quasit_test");
  const server = await newServer(database);
  await server.ask("killIn", "coded", { moment: "after" });
  await server.ask("start", "one", { input: "failThenClaim" });
  await server.ended;
  // The library has not recorded the third as a step.
  expect(await completions(database, "one")).toHaveLength(3);
  expect(await steps(database, "one")).toHaveLength(2);
  expect(await answerAfterRestart(database, "one")).toHaveProperty("failures", failures);
  expect(await executed(database, "one")).toEqual([...Object.keys(failures), "claim"]);
});

it("the connection of a change that has ended is refused, also while another run's change is open", async () => {
  const database = randomName("quasit_test");
  const server = await newServer(database);
  await hold(database, "one late");
  await hold(database, "two claim");
  await server.ask("start", "one", { input: "useLate" });
  await expect.poll(() => executed(database, "one"), patience).toEqual(["lend"]);
  await server.ask("start", "two", { input: "claimThenSet" });
  await expect.poll(() => claimsUncommitted(database), patience).toBe(1);
  await release(database, "one late");
  const refused = "Error: The local change has ended";
  expect(JSON.parse((await server.ask("result", "one")) as string)).toEqual([refused, refused]);
  await release(database, "two claim");
  const two = JSON.parse((await server.ask("result", "two")) as string) as Claimed;
  expect(await changed(database)).toEqual(rowsOf(two));
});

it("a change that throws what the data source would retry is executed once", async () => {
  const database = randomName("quasit_test");
  const server = await newServer(database);
  await server.ask("start", "one", { input: "failRetryably" });
  await server.ask("result", "one");
  expect(await executed(database, "one")).toEqual(["serialization", "wrapped deadlock", "claim"]);
});

it("a run fails with the code of a change that fails and that it does not catch, and nothing is stored", async () => {
  const database = randomName("quasit_test");
  const server = await newServer(database);
  await server.ask("start", "one", { input: "letFailureEscape" });
  expect(await server.ask("resultRejection", "one")).toBe("rejected: SafeFailure: internal");
  expect(await storedRun(database, "one")).toMatchObject({ status: "ERROR" });
  expect(await changed(database)).toEqual({ leases: [], entries: [] });
  await expect.poll(() => openTransactions(database), patience).toBe(0);
});

it("a change of a run that is cancelled meanwhile is not stored, and the body gets the library's own error", async () => {
  const database = randomName("quasit_test");
  const server = await newServer(database);
  await hold(database, "one claim");
  await server.ask("start", "one", { input: "recordFailure" });
  await expect.poll(() => claimsUncommitted(database), patience).toBe(1);
  expect(await server.ask("cancel", "one")).toMatchObject({ status: "CANCELLED" });
  await release(database, "one claim");
  const ownError = "Error: Workflow one is no longer owned by this execution";
  await expect.poll(() => executed(database, "one"), patience).toHaveLength(2);
  expect(await executed(database, "one")).toEqual(["claim", ownError]);
  await expect.poll(() => openTransactions(database), patience).toBe(0);
  expect(await changed(database)).toEqual({ leases: [], entries: [] });
});

it("the library drops what it keeps of a run's changes when the run ends, but not when it is cancelled", async () => {
  const database = randomName("quasit_test");
  const server = await newServer(database);
  for (const id of ["ended", "cancelled"]) {
    await hold(database, `${id} set`);
    await server.ask("start", id, { input: "claimThenSet" });
    await expect.poll(() => executed(database, id), patience).toEqual(["claim", "set"]);
    expect(await completions(database, id)).toHaveLength(1);
    if (id === "cancelled") {
      await server.ask("cancel", id);
    }
    await release(database, `${id} set`);
    await server.ask("result", id).catch(() => undefined);
    await expect.poll(() => openTransactions(database), patience).toBe(0);
    await server.ask("delete", id);
    expect(await storedRun(database, id)).toBeUndefined();
  }
  expect(await completions(database, "ended")).toEqual([]);
  expect(await completions(database, "cancelled")).toHaveLength(1);
  // Another run under the ID gets the kept answer, so its claim is not executed.
  await server.ask("start", "cancelled", { input: "claimThenSet" });
  await server.ask("result", "cancelled");
  expect(await executed(database, "cancelled")).toEqual(["claim", "set", "set"]);
});

it("a change outside a run is refused", async () => {
  const server = await newServer(randomName("quasit_test"));
  await expect(server.ask("changeOutsideRun")).rejects.toThrow("A local change belongs to a run");
});
