import { expect, it } from "vitest";

import {
  admitted,
  deskOf,
  hostedDatabase,
  hostedOutput,
  hostedProcess,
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

it("each task has the time it was called, also after its own calls", async () => {
  const stored = await hostedDatabase();
  const { database } = stored;
  const { connections } = await deskOf({ first: "1" });
  const run = await admitted(stored, await repository(files), { connections });
  const server = await hostedProcess(database, { connections });
  await startRun(server, run);
  const answer = await hostedOutput(server, run.id);
  const root = await recordedStep(database, run.id, 1, { kind: "open", path: "0" });
  const step = await recordedStep(database, run.id, 3, { kind: "open", path: "0/0" });
  expect(answer).toEqual({ now: root.at, step: { before: step.at, after: step.at } });
});
