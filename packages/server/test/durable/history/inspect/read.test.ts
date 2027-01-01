import type { Socket } from "node:net";

import { DBOSClient } from "@dbos-inc/dbos-sdk";
import { DBOSJSON, serializeResError } from "@dbos-inc/dbos-sdk/internal/serialization";
import { Client } from "pg";
import { beforeAll, expect, it, onTestFinished, vi } from "vitest";

import { runTraceReader, traceLimits, type TraceLimits } from "../../../../dist/durable/history/inspect/read.js";
import { openSealedReads, type SealedReadsOptions } from "../../../../dist/durable/history/read-pool.js";
import { engineEpoch } from "../../../../dist/durable/library.js";
import { SafeFailure } from "../../../../dist/durable/safe-failure.js";
import { openDatabase } from "../../../../dist/durable/start-up/database.js";
import { builtRing } from "../../../support/durable/built-ring.ts";
import { type CraftedStep, saveSteps, type Steps, stepsOf } from "../../../support/durable/crafted.ts";
import { envelopeOf, outputOf } from "../../../support/durable/evaluated.ts";
import { durableTest } from "../../../support/durable/test.ts";
import { asAdmin, databaseUrl, randomName, withPostgres } from "../../../support/store/database.js";

type Crafting = (steps: Steps) => Readonly<Record<number, CraftedStep>>;

const epoch = "engine-retained";
const mayRead = () => Promise.resolve(true);

/** A reader on sessions of its own. */
async function open(url: string, limits: Partial<TraceLimits> = {}, options: Partial<SealedReadsOptions> = {}) {
  const sessions = await openSealedReads({ url, ...options });
  onTestFinished(() => sessions.close());
  return runTraceReader({ sessions, keys: builtRing }, { ...traceLimits, ...limits });
}

type Around = (select: () => Promise<unknown>, text: string, session: Client) => Promise<unknown>;

/**
 * Called around each query that selects on this database, until the test finishes. On others the library of this
 * process, which other tests launch, looks for work all the time.
 */
function aroundSelects(database: string, around: Around) {
  // eslint-disable-next-line @typescript-eslint/unbound-method -- called with its session below
  const query = Client.prototype.query as (...given: unknown[]) => Promise<unknown>;
  const spy = vi.spyOn(Client.prototype, "query") as unknown as ReturnType<typeof vi.fn>;
  onTestFinished(() => {
    spy.mockRestore();
  });
  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- a session answers a promise too
  spy.mockImplementation(function (this: Client, ...given: unknown[]) {
    const select = () => query.apply(this, given);
    const [text] = given;
    const isSelect = this.database === database && typeof text === "string" && text.startsWith("SELECT");
    return isSelect ? around(select, text, this) : select();
  });
}

const socketOf = (session: Client) => (session as unknown as { connection: { stream: Socket } }).connection.stream;

const entered: Crafting = ({ task, enter }) => ({ 1: task("0"), 2: enter("0") });
const answered: Crafting = steps => ({ ...entered(steps), 3: steps.call("0/0"), 4: steps.result("0/0", {}) });
const ended: Crafting = steps => ({ ...answered(steps), 5: steps.close("0", {}) });

withPostgres("the saved steps of one run", (url, database) => {
  let client: DBOSClient;

  beforeAll(async () => {
    const library = await openDatabase({ url: url(), sessions: 2 });
    await library.createTables();
    await library.close();
    client = await DBOSClient.create({ systemDatabaseUrl: url(), applicationName: "quasit" });
    return () => client.destroy();
  });

  /** A run that has this status and has saved these steps. */
  async function saved(status: string, crafting: Crafting) {
    const id = randomName("run");
    const options = { workflowName: "run", workflowID: id, queueName: "never-received", appVersion: epoch };
    await client.enqueue(options, "sealed");
    await asAdmin("UPDATE dbos.workflow_status SET status = $2 WHERE workflow_uuid = $1", database, [id, status]);
    await saveSteps(database, id, crafting(stepsOf({ target: "root", revision: "root", input: {} })));
    return { id, epoch };
  }

  const change = (id: string, position: number, changed: string, ...values: unknown[]) =>
    asAdmin(`UPDATE dbos.operation_outputs SET ${changed} WHERE workflow_uuid = $1 AND function_id = $2`, database, [
      id,
      position,
      ...values,
    ]);

  it("shows each step once when an earlier one is saved while the run is read", async () => {
    const run = await saved("PENDING", ({ task, enter }) => ({
      ...{ 1: task("0"), 2: enter("0"), 3: task("0/0"), 4: task("0/1") },
    }));
    const taken = "DELETE FROM dbos.operation_outputs WHERE workflow_uuid = $1 AND function_id = 3 RETURNING *";
    const [late] = (await asAdmin(taken, database, [run.id])).rows as unknown[];
    const insert =
      "INSERT INTO dbos.operation_outputs SELECT * FROM json_populate_record(NULL::dbos.operation_outputs, $1)";
    const read = await open(url());
    let mode: unknown;
    aroundSelects(database, async (select, _, session) => {
      const answer = await select();
      if (!mode) {
        mode = (await session.query("SHOW transaction_read_only")).rows;
        await asAdmin(insert, database, [JSON.stringify(late)]);
      }
      return answer;
    });
    const shown = async () => {
      const answer = await read(run, mayRead);
      const { steps = [], incomplete } = "trace" in answer ? answer.trace : {};
      return { positions: steps.map(({ position }) => position), incomplete };
    };
    expect(await shown()).toEqual({ positions: [0, 1, 2, 4], incomplete: ["active"] });
    expect(mode).toEqual([{ transaction_read_only: "on" }]);
    expect(await shown()).toEqual({ positions: [0, 1, 2, 3, 4], incomplete: ["active"] });
  });

  it("reads nothing of a run for a caller who is denied", async () => {
    const run = await saved("SUCCESS", ended);
    const read = await open(url());
    const selects: string[] = [];
    aroundSelects(database, (select, text) => {
      selects.push(text);
      return select();
    });
    const asked = vi.fn(() => Promise.resolve(false));
    expect(await read(run, asked)).toEqual({ failure: "denied" });
    expect(asked.mock.calls).toEqual([[run.id]]);
    expect(selects).toEqual([]);
  });

  it("reads the run that it asked about, and has a place for it while other checks are not settled", async () => {
    const run = await saved("SUCCESS", ended);
    const other = await saved("PENDING", entered);
    const read = await open(url(), { maxConcurrent: 1, timeoutMs: 2_000 });
    const unsettled = read(run, () => new Promise(() => undefined));
    const failed = read(run, () => {
      throw new Error("Nobody can tell");
    });
    const asked = { ...run };
    const answer = read(asked, () => {
      asked.id = other.id;
      return Promise.resolve(true);
    });
    expect(await answer).toMatchObject({ trace: { status: "SUCCESS", incomplete: [] } });
    expect(await Promise.all([unsettled, failed])).toEqual([{ failure: "unavailable" }, { failure: "unavailable" }]);
  });

  it("does not fetch a value that is over the limit", async () => {
    const run = await saved("PENDING", answered);
    await change(run.id, 4, "output = repeat('x', 5000000)");
    const read = await open(url(), { encodedBytes: 1_000_000 });
    let socket: Socket | undefined;
    aroundSelects(database, (select, _, session) => {
      socket = socketOf(session);
      return select();
    });
    const answer = await read(run, mayRead);
    expect(socket?.bytesRead).toBeLessThan(1_000_000);
    expect(answer).toMatchObject({
      trace: {
        steps: [{ position: 0 }, { position: 1 }, { position: 2 }, { position: 3 }],
        incomplete: ["active", "limit"],
      },
    });
  });

  it.each<[string, Partial<TraceLimits>, number]>([
    ["steps", { rows: 3 }, 3],
    ["bytes once they are open", { decodedBytes: 1_000 }, 2],
  ])("shows the beginning of a run that has more %s than the limit", async (_, limits, shown) => {
    const read = await open(url(), limits);
    const answer = await read(await saved("SUCCESS", ended), mayRead);
    expect(answer).toMatchObject({ trace: { incomplete: ["limit"] } });
    expect("trace" in answer && answer.trace.steps).toHaveLength(shown);
  });

  it("gives up a query that hangs, and goes on with other reads meanwhile", async () => {
    const run = await saved("SUCCESS", ended);
    const read = await open(url(), { timeoutMs: 1_000 }, { sessions: 2, statementTimeoutMs: 3_000 });
    let hanging: { readonly session: Client; readonly end: Promise<unknown> } | undefined;
    const users: Client[] = [];
    aroundSelects(database, (select, text, session) => {
      if (!hanging && text.includes("operation_outputs")) {
        const end = session.query("DO 'BEGIN PERFORM pg_sleep(60); END'");
        hanging = { session, end };
        return end;
      }
      users.push(session);
      return select();
    });
    const unavailable = { failure: "unavailable" };
    const complete = { trace: { status: "SUCCESS", incomplete: [] } };
    expect(await read(run, mayRead)).toEqual(unavailable);
    const [first, second] = await Promise.all([read(run, mayRead), read(run, mayRead)]);
    expect(first).toMatchObject(complete);
    // The place of the read that hangs is not free yet.
    expect(second).toEqual(unavailable);
    users.length = 0;
    await expect(hanging?.end).rejects.toMatchObject({ code: "57014" });
    expect(await Promise.all([read(run, mayRead), read(run, mayRead)])).toMatchObject([complete, complete]);
    expect(users.length).toBeGreaterThan(0);
    expect(users).not.toContain(hanging?.session);
  });

  it("is unavailable, and ends nothing else, when the connection of a read breaks", async () => {
    const run = await saved("SUCCESS", ended);
    const read = await open(url(), {}, { sessions: 1 });
    let isBroken = false;
    aroundSelects(database, (select, _, session) => {
      const answer = select();
      if (!isBroken) {
        isBroken = true;
        socketOf(session).destroy();
      }
      return answer;
    });
    expect(await read(run, mayRead)).toEqual({ failure: "unavailable" });
    expect(await read(run, mayRead)).toMatchObject({ trace: { incomplete: [] } });
  });

  it.each<[string, string, Crafting, string[]]>([
    ["a run of a status that is not known", "NEWER", ended, ["active"]],
    ["a run that was stopped once its root had ended", "CANCELLED", ended, []],
    ["a run that succeeded without the end of its root", "SUCCESS", answered, ["missing_end"]],
    ["a run that failed before its root", "ERROR", () => ({}), ["missing_end"]],
    [
      "a run with a call that was not answered",
      "ERROR",
      steps => ({ ...entered(steps), 3: steps.call("0/0"), 5: steps.close("0", "timeout") }),
      ["missing_end"],
    ],
    [
      "a run that succeeded though its root failed",
      "SUCCESS",
      s => ({ ...entered(s), 3: s.close("0", "provider") }),
      ["contradiction"],
    ],
    ["a run that failed though its root succeeded", "ERROR", ended, ["contradiction"]],
    ["a run without one of its steps", "SUCCESS", s => ({ ...entered(s), 4: s.close("0", {}) }), ["contradiction"]],
    ["steps of no one run", "PENDING", s => ({ ...entered(s), 3: s.enter("0") }), ["active", "contradiction"]],
  ])("says of %s why it is not complete", async (_, status, crafting, incomplete) => {
    const read = await open(url());
    expect(await read(await saved(status, crafting), mayRead)).toMatchObject({ trace: { status, incomplete } });
  });

  it("shows the code of a step that could not be recorded", async () => {
    const run = await saved("ERROR", answered);
    const { serializedValue } = await serializeResError(new SafeFailure("record_too_large"), DBOSJSON, undefined);
    await change(run.id, 4, "output = NULL, error = $3", serializedValue);
    const read = await open(url());
    const failed = { position: 4, path: "0/0", tag: "leaf-result", failure: "record_too_large" };
    const answer = await read(run, mayRead);
    expect(answer).toMatchObject({ trace: { incomplete: ["missing_end"] } });
    expect("trace" in answer && answer.trace.steps.at(-1)).toEqual(failed);
  });

  it("tells a run that is not there, one of another scope and one that is damaged from an empty one", async () => {
    const read = await open(url());
    const run = await saved("ENQUEUED", entered);
    await asAdmin("DELETE FROM dbos.operation_outputs WHERE workflow_uuid = $1", database, [run.id]);
    expect(await read(run, mayRead)).toEqual({ trace: { status: "ENQUEUED", steps: [], incomplete: ["active"] } });
    expect(await read({ ...run, id: "unknown" }, mayRead)).toEqual({ failure: "missing_status" });
    expect(await read({ ...run, epoch: "engine-other" }, mayRead)).toEqual({ failure: "wrong_scope" });
    for (const column of ["application_name", "name"]) {
      const foreign = await saved("SUCCESS", ended);
      const moved = `UPDATE dbos.workflow_status SET ${column} = 'another' WHERE workflow_uuid = $1`;
      await asAdmin(moved, database, [foreign.id]);
      expect(await read(foreign, mayRead)).toEqual({ failure: "wrong_scope" });
    }
    const damaged = await saved("SUCCESS", ended);
    // Sealed for another place.
    await change(
      damaged.id,
      4,
      "output = (SELECT output FROM dbos.operation_outputs WHERE workflow_uuid = $1 AND function_id = 3)",
    );
    expect(await read(damaged, mayRead)).toEqual({ failure: "damaged", code: "record_unreadable" });
  });
});

durableTest("a run that the library stored is shown whole", async ({ durable }) => {
  durable.runs().ready();
  const id = "shown whole";
  const text = "é 😀";
  const input = await envelopeOf(id, "nested", { text });
  await durable.runs().start({ id, input, timeoutMs: 60_000, attributes: {} });
  const output = await outputOf(id, await durable.runs().result(id));
  const read = await open(databaseUrl(durable.database));
  const answer = await read({ id, epoch: engineEpoch }, mayRead);
  expect(answer).toMatchObject({ trace: { status: "SUCCESS", incomplete: [] } });
  const steps =
    "trace" in answer ? answer.trace.steps.map(step => `${String(step.position)} ${step.tag} ${step.path}`) : [];
  expect(steps).toEqual([
    ...["0 discovery 0", "1 task-open 0", "2 task-enter 0", "3 leaf-open 0/0", "4 leaf-result 0/0", "5 task-close 0"],
  ]);
  expect("trace" in answer && answer.trace.steps.at(-1)).toMatchObject({ body: { status: "succeeded", output } });
});
