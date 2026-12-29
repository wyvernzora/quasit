import { expect, it } from "vitest";

import { randomName } from "../../../../store-postgres/test/database.js";
import { durableProcess } from "../../support/durable/child.ts";
import { storedRun } from "../../support/durable/recorded.ts";

const requested = { status: "held", reason: "requested", runs: [] };

it("a server asked to hold lists and cancels runs, and refuses to start one or wait for one", async () => {
  const database = randomName("quasit_test");
  const empty = durableProcess();
  // There is nothing in the database yet.
  await empty.ask("open", database, { hold: true });
  expect(await empty.ask("state")).toEqual(requested);
  expect(await empty.ask("list")).toEqual([]);
  await empty.ask("closeRuns", "0");

  const first = durableProcess();
  await first.ask("reopen", database, { epoch: "old" });
  await first.ask("start", "other");
  await first.ask("closeRuns", "0");
  const second = durableProcess();
  await second.ask("reopen", database);
  await second.ask("start", "one", { attributes: { task: "a" } });
  await second.ask("start", "two", { attributes: { task: "b" } });
  await second.ask("closeRuns", "0");

  const held = durableProcess();
  await held.ask("reopen", database, { hold: true });
  expect(await held.ask("state")).toEqual(requested);
  const refusal = "The durable runs are held: they were asked to be";
  await expect(held.ask("start", "late")).rejects.toThrow(refusal);
  expect(await held.ask("resultRejection", "one")).toBe(`rejected: Error: ${refusal}`);
  expect(await storedRun(database, "late")).toBeUndefined();
  expect(await held.ask("list", "", { attributes: { task: "a" } })).toMatchObject([{ id: "one" }]);
  expect(await held.ask("listOtherEpochs")).toMatchObject([{ id: "other", epoch: "old" }]);
  expect(await held.ask("cancel", "one")).toMatchObject({ id: "one", status: "CANCELLED" });
  expect(await storedRun(database, "one")).toMatchObject({ status: "CANCELLED" });
  await held.ask("closeRuns", "0");
  await expect(held.ask("list")).rejects.toThrow("The durable runs are closed");
  await expect(held.ask("cancel", "two")).rejects.toThrow("The durable runs are closed");
  await expect(held.ask("start", "late")).rejects.toThrow("The durable runs are closed");
});

it("a server asked to hold after two failed launches lets the next one launch", async () => {
  const database = randomName("quasit_test");
  for (const command of ["open", "reopen"] as const) {
    const killed = durableProcess();
    await killed.ask(command, database);
    await killed.kill();
  }
  const held = durableProcess();
  await held.ask("reopen", database, { hold: true });
  expect(await held.ask("state")).toEqual(requested);
  await held.kill();
  const next = durableProcess();
  await next.ask("reopen", database);
  expect(await next.ask("state")).toEqual({ status: "running" });
});
