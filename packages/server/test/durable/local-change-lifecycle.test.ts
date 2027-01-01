import { setTimeout as sleep } from "node:timers/promises";

import { expect, it } from "vitest";

import { randomName } from "../support/store/database.js";
import { changed } from "../support/durable/changing.ts";
import { durableProcess } from "../support/durable/child.ts";
import { executed, hold, release, storedRun } from "../support/durable/recorded.ts";
import { claimsUncommitted } from "../support/durable/sessions.ts";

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
