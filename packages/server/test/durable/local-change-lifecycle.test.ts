import { setTimeout as sleep } from "node:timers/promises";

import { expect, it } from "vitest";

import { asAdmin, randomName } from "../../../store-postgres/test/database.js";
import { changed } from "../support/durable/changing.ts";
import { durableProcess } from "../support/durable/child.ts";
import { executed, hold, release, storedRun } from "../support/durable/recorded.ts";
import { claimsUncommitted, sessions } from "../support/durable/sessions.ts";

const patience = { timeout: 10_000 };

const nothing = { leases: [], entries: [] };

const once = { leases: [{ key: "a" }, { key: "b" }], entries: [{ key: "entry" }] };

async function changeIn(server: ReturnType<typeof durableProcess>, id: string) {
  await server.ask("ready");
  await server.ask("start", id, { input: "claimThenSet" });
  return JSON.parse((await server.ask("result", id)) as string) as unknown;
}

it("a process that closes and opens again makes local changes in the database it then opens", async () => {
  const first = randomName("quasit_test");
  const second = randomName("quasit_test");
  const other = durableProcess();
  await other.ask("open", second);
  await other.ask("closeRuns", "0");
  const server = durableProcess();
  await server.ask("open", first);
  expect(await changeIn(server, "one")).toMatchObject({ claim: { won: [true, true] } });
  await server.ask("closeRuns", "0");
  await server.ask("launch");
  expect(await changeIn(server, "two")).toMatchObject({ claim: { won: [false, false] } });
  await server.ask("closeRuns", "0");
  expect(await changed(second)).toEqual(nothing);
  await server.ask("reopen", second);
  expect(await changeIn(server, "one")).toMatchObject({ claim: { won: [true, true] } });
  expect(await changed(second)).toMatchObject(once);
});

/** A process with a run whose claim is executed and not committed. */
async function serverWithOpenChange(database: string) {
  const server = durableProcess();
  await server.ask("open", database);
  await server.ask("ready");
  await hold(database, "one claim");
  await server.ask("start", "one", { input: "claimThenSet" });
  await expect.poll(() => claimsUncommitted(database), patience).toBe(1);
  return server;
}

it("a close lets a local change that ends within the grace be stored", async () => {
  const database = randomName("quasit_test");
  const server = await serverWithOpenChange(database);
  const closed = server.ask("closeRuns", "20000");
  await sleep(200);
  await release(database, "one claim");
  await closed;
  expect(await storedRun(database, "one")).toMatchObject({ status: "SUCCESS" });
  expect(await changed(database)).toMatchObject(once);
});

it("a close waits beyond the grace for a local change to end, which is then not stored but made by the next launch", async () => {
  const database = randomName("quasit_test");
  const server = await serverWithOpenChange(database);
  const closed = server.ask("closeRuns", "100").then(() => "closed");
  expect(await Promise.race([closed, sleep(1_500, "waiting")])).toBe("waiting");
  await release(database, "one claim");
  expect(await closed).toBe("closed");
  expect(await storedRun(database, "one")).toMatchObject({ status: "PENDING" });
  expect(await changed(database)).toEqual(nothing);
  await server.ask("launch");
  await server.ask("ready");
  await server.ask("result", "one");
  expect(await changed(database)).toMatchObject(once);
  expect(await executed(database, "one")).toEqual(["claim", "claim", "set"]);
});

const completionTable = "SELECT to_regclass('dbos.transaction_completion') IS NOT NULL AS exists";

it("held runs open no session for local changes nor create their table, and the next launch does", async () => {
  const database = randomName("quasit_test");
  const held = durableProcess();
  await held.ask("open", database, { hold: true });
  expect((await asAdmin(completionTable, database)).rows).toEqual([{ exists: false }]);
  await held.ask("closeRuns", "0");
  await expect.poll(() => sessions(database), { timeout: 5_000 }).toBe(0);
  await held.ask("launch");
  expect((await asAdmin(completionTable, database)).rows).toEqual([{ exists: false }]);
  await held.ask("closeRuns", "0");
  const next = durableProcess();
  await next.ask("reopen", database);
  expect((await asAdmin(completionTable, database)).rows).toEqual([{ exists: true }]);
});

it("a launch that fails once local changes have their sessions leaves none behind", async () => {
  const database = randomName("quasit_test");
  const first = durableProcess();
  await first.ask("open", database);
  await first.ask("closeRuns", "0");
  await asAdmin(
    `CREATE FUNCTION refuse_for_test() RETURNS trigger LANGUAGE plpgsql AS
       $$ BEGIN RAISE EXCEPTION 'No queue for the test'; END $$;
     CREATE TRIGGER refuse_for_test BEFORE INSERT OR UPDATE ON dbos.queues
       FOR EACH ROW EXECUTE FUNCTION refuse_for_test()`,
    database,
  );
  await expect(first.ask("launch")).rejects.toThrow("No queue for the test");
  // The pools end an idle session only after 10 s.
  await expect.poll(() => sessions(database), { timeout: 5_000 }).toBe(0);
});

it(
  "a connection attempt of local changes that gets no answer is given up, and the launch with it",
  { timeout: 60_000 },
  async () => {
    const database = randomName("quasit_test");
    const server = durableProcess();
    await server.ask("open", database);
    await server.ask("closeRuns", "0");
    const launched = server.ask("openStalled", database).catch(String);
    expect(await Promise.race([launched, sleep(40_000, "waiting")])).toContain("due to connection timeout");
  },
);
