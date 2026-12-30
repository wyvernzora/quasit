import { expect, it } from "vitest";

import { asAdmin, randomName } from "../support/store/database.js";
import { durableProcess } from "../support/durable/child.ts";
import { holdLock } from "../support/durable/lock.ts";
import { executed, hold, release, storedRun } from "../support/durable/recorded.ts";

/** The next launch completes the run the last one left pending. */
async function expectRecovered(database: string) {
  const next = durableProcess();
  await next.ask("reopen", database);
  await next.ask("ready");
  expect(await next.ask("result", "one")).toBe("one 1 2");
}

/** A process with one run held in its second step. */
async function serverWithRun(database: string) {
  const server = durableProcess();
  await server.ask("open", database);
  await server.ask("ready");
  await hold(database, "one");
  await server.ask("start", "one");
  await expect.poll(() => executed(database, "one"), { timeout: 10_000 }).toEqual(["first", "second"]);
  return server;
}

it("a run still running when the grace ends is pending afterwards and completed by the next launch", async () => {
  const database = randomName("quasit_test");
  const server = await serverWithRun(database);
  expect(await server.ask("closeRuns", "100")).toEqual({ status: "abandoned", count: 1 });
  expect(await storedRun(database, "one")).toMatchObject({ status: "PENDING", completed_at: null });
  await expect(server.ask("start", "late")).rejects.toThrow("The durable runs are closed");
  expect(await storedRun(database, "late")).toBeUndefined();
  await server.kill();
  await release(database, "one");
  await expectRecovered(database);
});

it.each(["20000", "Infinity"])("a close lets a run that ends within a grace of %s ms end", async graceMs => {
  const database = randomName("quasit_test");
  const server = await serverWithRun(database);
  const closed = server.ask("closeRuns", graceMs);
  await new Promise(resolve => setTimeout(resolve, 200));
  await release(database, "one");
  expect(await closed).toEqual({ status: "stopped" });
  expect(await storedRun(database, "one")).toMatchObject({ status: "SUCCESS" });
});

it.each(["NaN", "-1"])(
  "a grace of %s waits for nothing, and the process launches again once the run has stopped",
  async graceMs => {
    const database = randomName("quasit_test");
    const server = await serverWithRun(database);
    await server.ask("closeRuns", graceMs);
    expect(await storedRun(database, "one")).toMatchObject({ status: "PENDING" });
    const launched = () => server.ask("launch").then(() => "launched", String);
    expect(await launched()).toContain("This process already has durable runs open");
    await release(database, "one");
    await expect.poll(launched, { timeout: 10_000 }).toBe("launched");
    await server.ask("ready");
    expect(await server.ask("result", "one")).toBe("one 1 2");
  },
);

it("two closes give one promise and shut the library down once, after which results and lists are refused", async () => {
  const server = durableProcess();
  await server.ask("open", randomName("quasit_test"));
  await server.ask("ready");
  expect(await server.ask("closeTwice")).toEqual({ same: true, shutDowns: 1, closes: ["fulfilled", "fulfilled"] });
  expect(await server.ask("resultRejection", "one")).toBe("rejected: Error: The durable runs are closed");
  await expect(server.ask("list")).rejects.toThrow("The durable runs are closed");
  await expect(server.ask("listOtherEpochs")).rejects.toThrow("The durable runs are closed");
  await expect(server.ask("cancel", "one")).rejects.toThrow("The durable runs are closed");
});

it("a close that fails leaves the durable runs open", async () => {
  const server = durableProcess();
  await server.ask("open", randomName("quasit_test"));
  await expect(server.ask("closeFailing")).rejects.toThrow("The library did not shut down");
  await expect(server.ask("launch")).rejects.toThrow("This process already has durable runs open");
});

/** Hold up every write that takes a run off the queue until the function returned is called. */
async function holdUpDequeues(database: string) {
  await asAdmin(
    `CREATE FUNCTION wait_for_test() RETURNS trigger LANGUAGE plpgsql AS
       $$ BEGIN PERFORM pg_advisory_xact_lock(1); RETURN NEW; END $$;
     CREATE TRIGGER wait_for_test BEFORE UPDATE ON dbos.workflow_status
       FOR EACH ROW WHEN (OLD.status = 'ENQUEUED' AND NEW.status = 'PENDING') EXECUTE FUNCTION wait_for_test()`,
    database,
  );
  return holdLock(database, "SELECT pg_advisory_lock(1)");
}

async function dequeuesHeldUp(database: string) {
  const waiting = "SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'advisory'";
  return (await asAdmin(waiting, database)).rowCount;
}

it("a run taken off the queue once a close has begun does not begin and is completed by the next launch", async () => {
  const database = randomName("quasit_test");
  const server = durableProcess();
  await server.ask("open", database);
  await server.ask("ready");
  const letDequeuesGo = await holdUpDequeues(database);
  await server.ask("start", "one");
  await expect.poll(() => dequeuesHeldUp(database), { timeout: 10_000 }).toBe(1);
  const closed = server.ask("closeRuns", "0");
  // Answered after the close was asked for, so that has begun.
  expect(await server.ask("begun")).toEqual([]);
  await letDequeuesGo();
  await closed;
  expect(await storedRun(database, "one")).toMatchObject({ status: "PENDING", recovery_attempts: "1" });
  expect(await server.ask("begun")).toEqual([]);
  await expectRecovered(database);
});

/** Hold up every read and write of the library's runs until the function returned is called. */
const lockRuns = (database: string) => holdLock(database, "BEGIN; LOCK TABLE dbos.workflow_status");

it("a run asking whether it was cancelled as a close begins does not begin and is completed by the next launch", async () => {
  const database = randomName("quasit_test");
  const server = durableProcess();
  await server.ask("open", database);
  await server.ask("start", "one");
  await expect.poll(() => storedRun(database, "one"), { timeout: 10_000 }).toMatchObject({ status: "PENDING" });
  const unlockRuns = await lockRuns(database);
  // The run asks at once, and gets no answer while the table is locked.
  await server.ask("ready");
  const closed = server.ask("closeRuns", "0");
  expect(await server.ask("begun")).toEqual([]);
  await unlockRuns();
  await closed;
  expect(await server.ask("begun")).toEqual([]);
  await expectRecovered(database);
});
