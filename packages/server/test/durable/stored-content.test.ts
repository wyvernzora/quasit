import { randomUUID } from "node:crypto";

import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect } from "vitest";

import { bare } from "../support/durable/bare.ts";
import { clearRun, envelopeHead, inTheClear, resultHead, sealed, sealedRun } from "../support/durable/carrying.ts";
import { envelopeOf, outputOf } from "../support/durable/evaluated.ts";
import { storedSteps } from "../support/durable/recorded.ts";
import { durableTest } from "../support/durable/test.ts";
import { columnsHolding, logged } from "../support/durable/traces.ts";

/**
 * Run to the end with a text of its own in all that it handles, and find where that text was left. Other tests look for
 * `sentinel` in the same database, so it is not in this one.
 */
async function traces(workflow: typeof sealedRun, carrier: typeof sealed, database: string) {
  const id = randomUUID();
  const text = `carried-${randomUUID()}`;
  const envelope = await carrier.write(id, envelopeHead, { task: text, input: { text }, ...bare });
  const log = await logged(async () => {
    const handle = await DBOS.startWorkflow(workflow, { workflowID: id })(envelope);
    await expect(handle.getResult()).rejects.toThrow();
  });
  return { id, text, log, columns: await columnsHolding(text, database) };
}

durableTest("a run leaves what it handled in none of the library's tables and logs", async ({ durable }) => {
  const { id, text, log, columns } = await traces(sealedRun, sealed, durable.database);
  expect(columns).toEqual([]);
  // The failure here is of a second copy of our class, so that the library logs it. Of its own copy a server says nothing.
  expect(log).toContain("library error");
  expect(log).not.toContain(text);

  const [stored] = (await DBOS.getWorkflowStatus(id))?.input ?? [];
  expect(await sealed.read(id, envelopeHead, stored)).toEqual({ task: text, input: { text }, ...bare });
  const steps = (await DBOS.listWorkflowSteps(id)) ?? [];
  expect(steps.map(({ name }) => name.replace(/[\w-]{43}$/, "<digest>"))).toEqual([
    "5:5:0/0:result:<digest>",
    "5:5:0/0:result:<digest>",
    "5:5:0/0:result:<digest>",
  ]);
  const [answered, failed, thrown] = steps;
  expect(await sealed.read(id, resultHead, answered?.output)).toMatchObject({ status: "succeeded", output: { text } });
  expect(await sealed.read(id, resultHead, failed?.output)).toMatchObject({ status: "failed", errorText: text });
  expect(thrown?.error).toMatchObject({ name: "SafeFailure", code: "internal" });
});

durableTest("an evaluated run leaves neither its values nor its messages in any of them", async ({ durable }) => {
  const runs = durable.runs();
  runs.ready();
  const text = `carried-${randomUUID()}`;
  const start = async (task: string, limits: { maxBytes?: number } = {}) => {
    const id = randomUUID();
    const input = await envelopeOf(id, task, { text }, limits);
    await runs.start({ id, input, timeoutMs: 600_000, attributes: {} });
    return id;
  };
  const log = await logged(async () => {
    const answered = await start("root");
    expect(await outputOf(answered, await runs.result(answered))).toMatchObject({ text });
    expect(await storedSteps(durable.database, answered)).toHaveLength(13);
    const failed = await start("failing");
    await expect(runs.result(failed)).rejects.toThrow("tool");
    expect(await storedSteps(durable.database, failed)).toHaveLength(6);
    await expect(runs.result(await start("detached"))).rejects.toThrow("internal");
    await expect(runs.result(await start("oversized", { maxBytes: 10_000 }))).rejects.toThrow("record_too_large");
  });
  expect(await columnsHolding(text, durable.database)).toEqual([]);
  // The messages of a failed call and of a failed task.
  expect(await columnsHolding("Tool failed", durable.database)).toEqual([]);
  expect(await columnsHolding("Task failed", durable.database)).toEqual([]);
  for (const code of ["record_outside_run", '"code":"record_too_large"']) {
    expect(log).toContain(code);
  }
  expect(log).not.toContain(text);
});

durableTest("the same run in the clear leaves it in each of the tables, but not in the log", async ({ durable }) => {
  const { text, log, columns } = await traces(clearRun, inTheClear, durable.database);
  expect(columns).toEqual([
    "operation_outputs.error",
    "operation_outputs.function_name",
    "operation_outputs.output",
    "workflow_input.inputs",
    "workflow_output.error",
  ]);
  expect(log).toContain("library error");
  expect(log).not.toContain(text);
});
