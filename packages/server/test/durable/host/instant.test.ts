import { expect, it } from "vitest";

import { asAdmin } from "../../support/store/admin.ts";
import {
  admitted,
  deskOf,
  hostedDatabase,
  hostedOutput,
  hostedProcess,
  outline,
  patience,
  recordedStep,
  scriptOf,
  startRun,
} from "../../support/durable/hosted.ts";
import { repository } from "../../support/ref-workspace.js";

/** A child that reads its clock before and after its call, and a root that does after its child. */
const files = {
  ...scriptOf(
    "jobs/root",
    `const step = await tools.step({});
    return { now: Date.now(), step };`,
    { step: "jobs/step" },
  ),
  ...scriptOf(
    "jobs/step",
    `const before = Date.now();
    await tools.first({});
    return { before, after: Date.now() };`,
    { first: "desk/first" },
  ),
};

const storedRows = async (database: string, id: string) =>
  (await asAdmin("SELECT * FROM dbos.operation_outputs WHERE workflow_uuid = $1 ORDER BY function_id", database, [id]))
    .rows as object[];

it("a run taken up by another process keeps its tasks' entries, and each task the time it was called", async () => {
  const stored = await hostedDatabase();
  const { database } = stored;
  const { connections } = await deskOf({ first: "1" });
  const run = await admitted(stored, await repository(files), { connections });
  const server = await hostedProcess(database, { connections, holdsBefore: "first" });
  await startRun(server, run);
  const entered = ["0 3", "1 3:4:0:open", "2 3:4:0:enter", "3 3:4:0/0:open", "4 3:4:0/0:enter"];
  await expect.poll(() => outline(database, run.id), patience).toEqual(entered);
  await server.kill();
  const saved = await storedRows(database, run.id);

  const next = await hostedProcess(database, { connections });
  const root = await recordedStep(database, run.id, 1, { kind: "open", path: "0" });
  const step = await recordedStep(database, run.id, 3, { kind: "open", path: "0/0" });
  const output = { now: root.at, step: { before: step.at, after: step.at } };
  await expect(hostedOutput(next, run.id)).resolves.toEqual(output);
  expect((await storedRows(database, run.id)).slice(0, saved.length)).toEqual(saved);
});
