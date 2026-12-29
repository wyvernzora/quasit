import { expect, it } from "vitest";

import { asAdmin, randomName } from "../../../store-postgres/test/database.js";
import { engineEpoch } from "../../dist/durable/library.js";
import { durableProcess } from "../support/durable/child.ts";
import { holdLock } from "../support/durable/lock.ts";
import { executed, storedRun } from "../support/durable/recorded.ts";
import { durableTest } from "../support/durable/test.ts";

/** Keep every run from being written until the function returned is called. */
const lockRuns = (database: string) => holdLock(database, "BEGIN; LOCK TABLE dbos.workflow_status IN SHARE MODE");

durableTest("a start resolves once the run is stored, with everything it was given", async ({ durable }) => {
  const run = { id: "stored", input: "x", timeoutMs: 123_000, attributes: { task: "a", test: true, tries: 2 } };
  const release = await lockRuns(durable.database);
  let answer: string | undefined;
  const started = durable.runs().start(run);
  void started.then(given => {
    answer = given;
  });
  // Time in which a start that waits for no commit answers.
  await new Promise(resolve => setTimeout(resolve, 300));
  expect(answer).toBeUndefined();
  await release();
  expect(await started).toBe("started");
  expect(await storedRun(durable.database, run.id)).toMatchObject({
    name: "run",
    queue_name: "runs",
    application_name: "quasit",
    application_version: engineEpoch,
    workflow_timeout_ms: "123000",
    attributes: run.attributes,
  });
});

durableTest("a second start under one ID answers that it exists and starts nothing", async ({ durable }) => {
  const runs = durable.runs();
  runs.ready();
  const run = { id: "twice", input: "x", timeoutMs: 600_000, attributes: { given: "first" } };
  expect(await runs.start(run)).toBe("started");
  const again = { ...run, input: "y", attributes: { given: "second" } };
  expect(await runs.start(again)).toBe("existing");
  expect(await runs.result(run.id)).toBe("x 1 2");
  expect(await runs.start(again)).toBe("existing");
  expect(await runs.list({ id: run.id })).toMatchObject([{ attributes: { given: "first" }, attempts: 1 }]);
  expect(await executed(durable.database, run.id)).toEqual(["first", "second"]);
});

durableTest("a start with an empty ID is refused", async ({ durable }) => {
  const run = { id: "", input: "x", timeoutMs: 600_000, attributes: {} };
  await expect(durable.runs().start(run)).rejects.toThrow("Invalid workflow ID");
});

it("runs are listed by attribute without reading an input or a result", async () => {
  const database = randomName("quasit_test");
  const server = durableProcess();
  await server.ask("open", database);
  await server.ask("ready");
  await server.ask("start", "one", { attributes: { task: "a", test: true } });
  await server.ask("start", "two", { attributes: { task: "a", test: false } });
  await server.ask("start", "three", { attributes: { task: "b", test: true } });
  for (const id of ["one", "two", "three"]) {
    await server.ask("result", id);
  }
  // A listing that read either would fail.
  await asAdmin("ALTER TABLE dbos.workflow_input RENAME TO hidden_input", database);
  await asAdmin("ALTER TABLE dbos.workflow_output RENAME TO hidden_output", database);
  const ended = { epoch: engineEpoch, status: "SUCCESS", attempts: 1 };
  expect(await server.ask("list", "", { attributes: { task: "a" } })).toEqual([
    { ...ended, id: "one", attributes: { task: "a", test: true } },
    { ...ended, id: "two", attributes: { task: "a", test: false } },
  ]);
  expect(await server.ask("list", "", { attributes: { task: "a", test: true } })).toMatchObject([{ id: "one" }]);
  expect(await server.ask("listOtherEpochs")).toEqual([]);
});
