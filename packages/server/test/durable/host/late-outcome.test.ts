import { Error as LibraryError } from "@dbos-inc/dbos-sdk";
import { expect, onTestFinished, vi } from "vitest";

import type { HostTool, JsonObject } from "@quasit/core";

import { runsTime } from "../../support/durable/clock.ts";
import { longGraceMs, promptly } from "../../support/durable/closing.ts";
import { toolOf } from "../../support/durable/graph.ts";
import { admitted, hostedDatabase, outline, patience, scriptOf, statusOf } from "../../support/durable/hosted.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { startHere } from "../../support/durable/started-here.ts";
import { durableTest } from "../../support/durable/test.ts";
import { logged } from "../../support/durable/traces.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import { repository } from "../../support/ref-workspace.js";

const wholeMs = 600_000;
const call = "await tools.first({});";
const caught = "try { await tools.first({}); } catch { return {}; }";

/** Start a run of this task, whose one tool does this, with so much of its time gone as its tasks are read. */
async function started(durable: DurableWorker, body: string, execute: HostTool["execute"], goneMs = 0) {
  onTestFinished(runsTime.reset);
  const stored = await hostedDatabase();
  const { connections } = scripted({ desk: [toolOf("desk/first", { execute })] });
  const files = await repository(scriptOf("jobs/root", body, { first: "desk/first" }));
  const given = { identity: connections.identity, limits: { maxToolCalls: 1 } };
  const run = await admitted(stored, files, given);
  let leftToGoMs = goneMs;
  const read: typeof stored.revisions.read = asked => {
    runsTime.block(leftToGoMs);
    leftToGoMs = 0;
    return stored.revisions.read(asked);
  };
  await startHere(durable, run, { revisions: { read }, connections });
  return run.id;
}

const answer = () => Promise.resolve({});

durableTest.for<[string, string, () => Promise<JsonObject>]>([
  ["answers", `${call} return {};`, answer],
  ["breaks its contract", `${caught} return {};`, () => Promise.resolve("no object" as unknown as JsonObject)],
  ["answers before a call that is refused", `${call} ${caught} return {};`, answer],
  [
    "fails as the library does",
    `${caught} return {};`,
    () => Promise.reject(new LibraryError.DBOSWorkflowConflictError("x")),
  ],
  ["fails, which its task does not catch", `${call} return {};`, () => Promise.reject(new Error("away"))],
])("a run whose time ends as its tool %s ends as that, also in a busy process", async ([, body, end], { durable }) => {
  const execute = vi.fn(() => {
    runsTime.block(wholeMs);
    return end();
  });
  const log = await logged(async () => {
    const id = await started(durable, body, execute);
    await expect(
      durable
        .runs()
        .result(id)
        .then(() => "a success", String),
    ).resolves.toContain("timeout");
    expect(await statusOf(durable.database, id)).toBe("ERROR");
    // No timer has run, so all that came late is stored.
    const steps = await outline(durable.database, id);
    expect(steps).toContain("4 4:4:0/0:result");
    expect(steps.at(-1)).toMatch(/ 4:4:0:close$/);
  });
  expect(execute).toHaveBeenCalledOnce();
  expect(log).not.toContain('"level":"error"');
});

/** Goes on until it is stopped. */
const endless = () =>
  vi.fn<HostTool["execute"]>(
    (_, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          reject(new Error("stopped"));
        });
      }),
  );

durableTest("a run whose tool never answers ends with its time, whatever its task catches", async ({ durable }) => {
  const execute = endless();
  // The rest passes for real, since the timer of the evaluation is the process's own.
  const id = await started(durable, `${caught} return {};`, execute, wholeMs - 5_000);
  await expect.poll(() => execute.mock.calls, patience).toHaveLength(1);
  expect(await statusOf(durable.database, id)).toBe("PENDING");
  await expect.poll(() => statusOf(durable.database, id), patience).toBe("ERROR");
  await expect(durable.runs().result(id)).rejects.toThrow("timeout");
  expect((await outline(durable.database, id)).slice(4)).toEqual(["4 4:4:0/0:result", "5 4:4:0:close"]);
});

durableTest("a run whose time ends in the grace of a close ends as that", async ({ durable }) => {
  let end: () => void = () => undefined;
  const execute = vi.fn<HostTool["execute"]>(
    () =>
      new Promise(resolve => {
        end = () => {
          resolve({});
        };
      }),
  );
  const id = await started(durable, `${call} return {};`, execute);
  await expect.poll(() => execute.mock.calls, patience).toHaveLength(1);
  const closed = durable.runs().close(longGraceMs);
  runsTime.skip(wholeMs);
  end();
  expect(await promptly(closed)).toEqual({ status: "stopped" });
  expect(await statusOf(durable.database, id)).toBe("ERROR");
  await durable.launch();
  durable.runs().ready();
  await expect(durable.runs().result(id)).rejects.toThrow("timeout");
});
