import { DBOSClient, type GetWorkflowsInput, type WorkflowStatus } from "@dbos-inc/dbos-sdk";
import { DBOSJSON } from "@dbos-inc/dbos-sdk/internal/serialization";
import { Pool } from "pg";
import { beforeAll, expect, it, onTestFinished, vi } from "vitest";

import { digestOf } from "../../../dist/durable/admission/catalog.js";
import { type AdmittedRun, sealedInputReader } from "../../../dist/durable/history/input.js";
import { sealRecord } from "../../../dist/durable/sealed-record.js";
import { openDatabase } from "../../../dist/durable/start-up/database.js";
import { builtRing } from "../../support/durable/built-ring.ts";
import { holdLock } from "../../support/durable/lock.ts";
import { randomName, withPostgres } from "../../support/store/database.js";

const statementTimeoutMs = 1_500;
const patient = { maxConcurrent: 1, timeoutMs: 20_000 };
const retained = "engine-retained";

withPostgres("the sealed argument of an admitted run", (url, database) => {
  let pool: Pool;
  let client: DBOSClient;
  let sealed: string;

  beforeAll(async () => {
    const library = await openDatabase({ url: url(), sessions: 2 });
    await library.createTables();
    await library.close();
    pool = new Pool({ connectionString: url(), max: 2, statement_timeout: statementTimeoutMs });
    pool.on("error", () => undefined);
    client = await DBOSClient.create({
      systemDatabaseUrl: url(),
      systemDatabasePool: pool,
      applicationName: "quasit",
    });
    const place = { lineage: "run", path: "0", kind: "envelope", version: 1 };
    sealed = await sealRecord('{"text":"\\"é 😀\\n"}', place, { keys: builtRing, maxBytes: 1_000 });
    return async () => {
      await client.destroy();
      await pool.end();
    };
  });

  /** Put a run on a queue that nothing receives, and answer what its admission knows of it. */
  async function admit(input = sealed): Promise<AdmittedRun> {
    const id = randomName("run");
    const options = { workflowName: "run", workflowID: id, queueName: "never-received", appVersion: retained };
    await client.enqueue(options, input);
    return { id, epoch: retained, digest: digestOf(input) };
  }

  /** Have the database hold this text as the run's input. */
  async function storeInput({ id }: AdmittedRun, text: string | null) {
    const { rowCount } = await pool.query("UPDATE dbos.workflow_input SET inputs = $2 WHERE workflow_uuid = $1", [
      id,
      text,
    ]);
    expect(rowCount).toBe(1);
  }

  const read = (run: AdmittedRun) => sealedInputReader(client, patient)(run);

  it.each([
    ["as it was sealed", () => sealed],
    ["with escapes", () => '"\\ \n\t\u0001  é 😀 \\u0041 </script>'],
  ])("reads the exact string of a run of a retained epoch, %s", async (_, input) => {
    const run = await admit(input());
    expect(await read(run)).toEqual({ sealed: input() });
  });

  it("asks for the input of one run and for no output", async () => {
    const run = await admit();
    const listings: GetWorkflowsInput[] = [];
    const listWorkflows = (options: GetWorkflowsInput = {}) => {
      // Copied, since the library writes its defaults into them.
      listings.push({ ...options });
      return client.listWorkflows(options);
    };
    await sealedInputReader({ listWorkflows }, patient)(run);
    expect(listings).toEqual([
      {
        applicationName: "quasit",
        applicationVersion: retained,
        workflowName: "run",
        workflowIDs: [run.id],
        loadInput: true,
        loadOutput: false,
      },
    ]);
  });

  it("refuses a raw text that the library could not decode, also one that would pass as a list of one", async () => {
    const run = await admit();
    await storeInput(run, "x");
    expect((await client.listWorkflows({ workflowIDs: [run.id] }))[0]?.input).toBe("x");
    expect(await read({ ...run, digest: digestOf("x") })).toEqual({ failure: "invalid_shape" });
  });

  it.each<[string, () => unknown, string]>([
    ["an input of null", () => null, "missing_input"],
    ["no argument", () => [], "invalid_shape"],
    ["two arguments", () => [sealed, sealed], "invalid_shape"],
    ["an argument that is no string", () => [1], "invalid_shape"],
    ["a list in its argument", () => [[sealed]], "invalid_shape"],
    ["one more space in its argument", () => [`${sealed} `], "digest_mismatch"],
  ])("tells what is wrong with a run that has %s", async (_, input, failure) => {
    const run = await admit();
    // The library decodes only what its own serializer wrote.
    await storeInput(run, DBOSJSON.stringify(input()));
    expect((await client.listWorkflows({ workflowIDs: [run.id] }))[0]?.input).toEqual(input());
    expect(await read(run)).toEqual({ failure });
  });

  it("tells that a run has no input", async () => {
    const run = await admit();
    await storeInput(run, null);
    expect(await read(run)).toEqual({ failure: "missing_input" });
  });

  it("tells a run that is not there, or only in another epoch, from one of no application", async () => {
    const run = await admit();
    expect(await read({ ...run, id: "unknown" })).toEqual({ failure: "missing_status" });
    expect(await read({ ...run, epoch: "engine-other" })).toEqual({ failure: "missing_status" });
    await pool.query("UPDATE dbos.workflow_status SET application_name = NULL WHERE workflow_uuid = $1", [run.id]);
    expect(await read(run)).toEqual({ failure: "wrong_scope" });
  });

  it.each<[string, (row: WorkflowStatus) => WorkflowStatus[]]>([
    ["another epoch", row => [{ ...row, applicationVersion: "engine-other" }]],
    ["another ID", row => [{ ...row, workflowID: "other" }]],
    ["another application", row => [{ ...row, applicationName: "other" }]],
    ["another workflow", row => [{ ...row, workflowName: "other" }]],
    ["a second row", row => [row, row]],
  ])("refuses an answer with %s despite the filter", async (_, answer) => {
    const run = await admit();
    const listWorkflows = async (options: GetWorkflowsInput = {}) =>
      (await client.listWorkflows(options)).flatMap(row => answer(row));
    expect(await sealedInputReader({ listWorkflows }, patient)(run)).toEqual({ failure: "wrong_scope" });
  });

  it.each<[string, () => Promise<never>]>([
    ["rejects", () => Promise.reject(new Error("refused"))],
    [
      "throws",
      () => {
        throw new Error("refused");
      },
    ],
  ])("is unavailable to a caller that still waits when the library %s, which frees the place", async (_, fail) => {
    const run = await admit();
    const listWorkflows = vi.fn((options?: GetWorkflowsInput) => client.listWorkflows(options ?? {}));
    const reader = sealedInputReader({ listWorkflows: listWorkflows.mockImplementationOnce(fail) }, patient);
    await expect(reader(run)).resolves.toEqual({ failure: "unavailable" });
    expect(await reader(run)).toEqual({ sealed });
  });

  it.each(["fulfilled", "rejected"])("keeps the place of a query until it is %s, after its caller left", async end => {
    const run = await admit();
    const rows = await client.listWorkflows({ workflowIDs: [run.id] });
    const held = Promise.withResolvers<WorkflowStatus[]>();
    const listWorkflows = vi.fn(() => Promise.resolve(rows)).mockReturnValueOnce(held.promise);
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    onTestFinished(() => void process.off("unhandledRejection", unhandled));
    const reader = sealedInputReader({ listWorkflows }, { maxConcurrent: 1, timeoutMs: 20 });
    expect(await reader(run)).toEqual({ failure: "unavailable" });
    expect(await reader(run)).toEqual({ failure: "unavailable" });
    expect(listWorkflows).toHaveBeenCalledTimes(1);
    if (end === "fulfilled") {
      held.resolve(rows);
    } else {
      held.reject(new Error("late"));
    }
    // An unhandled rejection is told of before the next turn.
    await new Promise(setImmediate);
    expect(await reader(run)).toEqual({ sealed });
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("has as many queries under way as its limit allows, and takes another once one has settled", async () => {
    const run = await admit();
    const rows = await client.listWorkflows({ workflowIDs: [run.id] });
    const first = Promise.withResolvers<WorkflowStatus[]>();
    const second = Promise.withResolvers<WorkflowStatus[]>();
    const listWorkflows = vi.fn(() => Promise.resolve(rows));
    listWorkflows.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const reader = sealedInputReader({ listWorkflows }, { ...patient, maxConcurrent: 2 });
    const waiting = [reader(run), reader(run)];
    expect(listWorkflows).toHaveBeenCalledTimes(2);
    expect(await reader(run)).toEqual({ failure: "unavailable" });
    expect(listWorkflows).toHaveBeenCalledTimes(2);
    first.resolve(rows);
    expect(await waiting[0]).toEqual({ sealed });
    expect(await reader(run)).toEqual({ sealed });
    second.resolve(rows);
    expect(await waiting[1]).toEqual({ sealed });
  });

  it("frees the place of a blocked query once the database's statement timeout has ended it", async () => {
    const run = await admit();
    const queries: Promise<WorkflowStatus[]>[] = [];
    const settled = vi.fn();
    const listWorkflows = (options: GetWorkflowsInput = {}) => {
      const query = client.listWorkflows(options);
      queries.push(query);
      query.then(settled, settled);
      return query;
    };
    const reader = sealedInputReader({ listWorkflows }, { maxConcurrent: 1, timeoutMs: 100 });
    const unlock = await holdLock(database, "BEGIN; LOCK TABLE dbos.workflow_status");
    try {
      expect(await reader(run)).toEqual({ failure: "unavailable" });
      expect(settled).not.toHaveBeenCalled();
      // 57014 is the server's own, so the query has ended there although the lock is still held.
      const cancelled = { code: "57014", message: "canceling statement due to statement timeout" };
      await expect(queries[0]).rejects.toMatchObject(cancelled);
      expect(await reader(run)).toEqual({ failure: "unavailable" });
      expect(queries).toHaveLength(2);
      expect(settled).toHaveBeenCalledTimes(1);
      await expect(queries[1]).rejects.toMatchObject(cancelled);
    } finally {
      await unlock();
    }
    expect(await sealedInputReader(client, patient)(run)).toEqual({ sealed });
  });
});
