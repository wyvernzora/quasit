import { randomUUID } from "node:crypto";
import { inspect } from "node:util";

import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect, vi } from "vitest";

import { limitsFor } from "@quasit/core";

import { asAdmin } from "../support/store/database.js";
import { clearRun, envelopeHead, inTheClear, resultHead, sealed, sealedRun } from "../support/durable/carrying.ts";
import { envelopeOf, outputOf } from "../support/durable/evaluated.ts";
import { storedSteps } from "../support/durable/recorded.ts";
import { durableTest } from "../support/durable/test.ts";

/** The columns of the library's schema, whatever their type, that hold the text in any row. */
async function columnsHolding(text: string, database: string) {
  const listed = await asAdmin(
    `SELECT format('%I.%I', table_name, column_name) AS place, format('%I.%I', table_schema, table_name) AS source,
       data_type,
       quote_ident(column_name) AS field
     FROM information_schema.columns JOIN information_schema.tables USING (table_schema, table_name)
     WHERE table_schema = 'dbos' AND table_type = 'BASE TABLE' ORDER BY place`,
    database,
  );
  const columns = listed.rows as { place: string; source: string; data_type: string; field: string }[];
  // Its text is hexadecimal, so the search would not see what it holds.
  expect(columns.filter(column => column.data_type === "bytea")).toEqual([]);
  // One statement: every column of every table, each cast to text.
  const holding = columns.map(
    ({ place, source, field }) =>
      `SELECT '${place}' AS place WHERE EXISTS (SELECT FROM ${source} WHERE strpos(${field}::text, $1) > 0)`,
  );
  const { rows } = await asAdmin(holding.join(" UNION ALL "), database, [text]);
  return (rows as { place: string }[]).map(({ place }) => place).sort();
}

/** What the process writes through the console, which is where the library logs, while `work` runs. */
async function logged(work: () => Promise<void>) {
  const methods = ["debug", "log", "info", "warn", "error"] as const;
  const spies = methods.map(method => vi.spyOn(console, method).mockImplementation(() => undefined));
  try {
    await work();
    return inspect(
      spies.flatMap(spy => spy.mock.calls),
      { depth: 20, showHidden: true, maxStringLength: null, maxArrayLength: null },
    );
  } finally {
    for (const spy of spies) {
      spy.mockRestore();
    }
  }
}

const admitted = { limits: limitsFor(), snapshot: { tasks: [] } };

/** Run to the end with a text of its own in all that it handles, and find where that text was left. */
async function traces(workflow: typeof sealedRun, carrier: typeof sealed, database: string) {
  const id = randomUUID();
  const text = `sentinel-${randomUUID()}`;
  const envelope = await carrier.write(id, envelopeHead, { task: text, input: { text }, ...admitted });
  const log = await logged(async () => {
    const handle = await DBOS.startWorkflow(workflow, { workflowID: id })(envelope);
    await expect(handle.getResult()).rejects.toThrow();
  });
  return { id, text, log, columns: await columnsHolding(text, database) };
}

durableTest("a run leaves what it handled in none of the library's tables and logs", async ({ durable }) => {
  const { id, text, log, columns } = await traces(sealedRun, sealed, durable.database);
  expect(columns).toEqual([]);
  // The library did log the failure.
  expect(log).toContain("internal");
  expect(log).not.toContain(text);

  const [stored] = (await DBOS.getWorkflowStatus(id))?.input ?? [];
  expect(await sealed.read(id, envelopeHead, stored)).toEqual({ task: text, input: { text }, ...admitted });
  const steps = (await DBOS.listWorkflowSteps(id)) ?? [];
  expect(steps.map(({ name }) => name.replace(/[\w-]{43}$/, "<digest>"))).toEqual([
    "1:1:0/0:result:<digest>",
    "1:1:0/0:result:<digest>",
    "1:1:0/0:result:<digest>",
  ]);
  const [answered, failed, thrown] = steps;
  expect(await sealed.read(id, resultHead, answered?.output)).toMatchObject({ status: "succeeded", output: { text } });
  expect(await sealed.read(id, resultHead, failed?.output)).toMatchObject({ status: "failed", errorText: text });
  expect(thrown?.error).toMatchObject({ name: "SafeFailure", code: "internal" });
});

durableTest("an evaluated run leaves neither its values nor its messages in any of them", async ({ durable }) => {
  const runs = durable.runs();
  runs.ready();
  const text = `sentinel-${randomUUID()}`;
  const start = async (task: string, limits: { maxBytes?: number } = {}) => {
    const id = randomUUID();
    const input = await envelopeOf(id, task, { text, ...limits });
    await runs.start({ id, input, timeoutMs: 600_000, attributes: {} });
    return id;
  };
  const log = await logged(async () => {
    const answered = await start("root");
    expect(await outputOf(answered, await runs.result(answered))).toMatchObject({ text });
    expect(await storedSteps(durable.database, answered)).toHaveLength(11);
    const failed = await start("failing");
    await expect(runs.result(failed)).rejects.toThrow("tool");
    expect(await storedSteps(durable.database, failed)).toHaveLength(5);
    await expect(runs.result(await start("detached"))).rejects.toThrow("internal");
    await expect(runs.result(await start("oversized", { maxBytes: 10_000 }))).rejects.toThrow("record_too_large");
  });
  expect(await columnsHolding(text, durable.database)).toEqual([]);
  // The messages of a failed call and of a failed task.
  expect(await columnsHolding("Tool failed", durable.database)).toEqual([]);
  expect(await columnsHolding("Task failed", durable.database)).toEqual([]);
  for (const code of ["tool", "record_outside_run", '"code":"record_too_large"']) {
    expect(log).toContain(code);
  }
  expect(log).not.toContain(text);
});

durableTest("the same run in the clear leaves it in each of them", async ({ durable }) => {
  const { text, log, columns } = await traces(clearRun, inTheClear, durable.database);
  expect(columns).toEqual([
    "operation_outputs.error",
    "operation_outputs.function_name",
    "operation_outputs.output",
    "workflow_input.inputs",
    "workflow_output.error",
  ]);
  expect(log).toContain(text);
});
