import { setImmediate } from "node:timers/promises";

import { expect, onTestFinished, test, vi } from "vitest";

import { codes, type JsonObject } from "@quasit/core";

import { sample, scrape } from "../support/metrics-workspace.js";
import { fakeTask, itemsOutput, named, triggerFiles, triggerServer, workflowId } from "../support/trigger-workspace.js";

/** Fake the run deadlines too, so a 300 ms timeout passes without real waiting. */
function fakeClocks() {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date", "performance"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
}

const limited = "limits: { timeoutMs: 300 }\n";
const flow = "[{ source: claim, every: 1 }]";

/** The trigger's poll counts on the health port, by outcome, with undefined for an outcome it has no sample of. */
async function polls(port: number | undefined) {
  const { text } = await scrape(port ?? 0);
  const count = (outcome: string) =>
    sample(text, "quasit_trigger_polls_total", { workflow: workflowId("flow#claim"), outcome });
  const [items, failed, polling, running] = ["items", "failed", "skipped_polling", "skipped_running"].map(count);
  return { items, failed, skipped_polling: polling, skipped_running: running };
}

/** Let an execution that was just released finish winding down, without advancing the clocks. */
async function windDown() {
  for (let turn = 0; turn < 5; turn++) {
    await setImmediate();
  }
}

test("a poll that times out holds its trigger until the source execution has stopped", async () => {
  fakeClocks();
  const held = Promise.withResolvers<JsonObject>();
  const files = {
    ...triggerFiles({ flow }),
    "tasks/claim/task.yaml": fakeTask("claim", { output: itemsOutput, extra: limited }),
  };
  const t = await triggerServer(files, {
    healthPort: true,
    handlers: { claim: () => (t.calls("claim") === 1 ? held.promise : { items: [] }) },
  });
  // Registered after the server's own cleanup, so it runs first and the server can close.
  onTestFinished(() => {
    held.resolve({});
  });
  // The first tick is a zero-delay timer, which these fake clocks hold until time zero is run.
  await vi.advanceTimersByTimeAsync(0);
  await t.until(() => t.calls("claim") === 1);
  await vi.advanceTimersByTimeAsync(300);
  await t.until(() => t.count("poll failed") === 1);
  expect(t.entries).toEqual([{ level: "error", msg: "poll failed", ...named("flow#claim"), error: codes.timeout }]);
  await vi.advanceTimersByTimeAsync(700);
  await t.until(() => t.count("tick skipped") === 1);
  await vi.advanceTimersByTimeAsync(1000);
  await t.until(() => t.count("tick skipped") === 2);
  expect(t.entries.slice(1)).toEqual([
    { level: "info", msg: "tick skipped", ...named("flow#claim"), reason: "polling" },
    { level: "info", msg: "tick skipped", ...named("flow#claim"), reason: "polling" },
  ]);
  expect(t.calls("claim")).toBe(1);
  expect(await polls(t.server.healthPort)).toStrictEqual({
    items: undefined,
    failed: 1,
    skipped_polling: 2,
    skipped_running: undefined,
  });
  held.resolve({ items: ["late"] });
  await windDown();
  await vi.advanceTimersByTimeAsync(1000);
  await t.until(() => t.calls("claim") === 2);
  expect(t.calls("flow")).toBe(0);
});

test("a run that times out holds its trigger until the workflow execution has stopped", async () => {
  fakeClocks();
  const held = Promise.withResolvers<JsonObject>();
  const files = triggerFiles({ flow });
  files["tasks/flow/task.yaml"] = String(files["tasks/flow/task.yaml"]) + limited;
  const t = await triggerServer(files, {
    healthPort: true,
    handlers: {
      claim: () => ({ items: [t.calls("claim")] }),
      flow: () => (t.calls("flow") === 1 ? held.promise : {}),
    },
  });
  // Registered after the server's own cleanup, so it runs first and the server can close.
  onTestFinished(() => {
    held.resolve({});
  });
  await vi.advanceTimersByTimeAsync(0);
  await t.until(() => t.calls("flow") === 1);
  await vi.advanceTimersByTimeAsync(300);
  await t.until(() => t.count("run finished") === 1);
  expect(t.entries.at(-1)).toMatchObject({ level: "error", msg: "run finished", outcome: codes.timeout });
  await vi.advanceTimersByTimeAsync(700);
  await t.until(() => t.count("tick skipped") === 1);
  await vi.advanceTimersByTimeAsync(1000);
  await t.until(() => t.count("tick skipped") === 2);
  expect(t.entries.filter(entry => entry.msg === "tick skipped")).toEqual([
    { level: "info", msg: "tick skipped", ...named("flow#claim"), reason: "running" },
    { level: "info", msg: "tick skipped", ...named("flow#claim"), reason: "running" },
  ]);
  expect(t.calls("claim")).toBe(1);
  expect(await polls(t.server.healthPort)).toStrictEqual({
    items: 1,
    failed: undefined,
    skipped_polling: undefined,
    skipped_running: 2,
  });
  expect(t.calls("flow")).toBe(1);
  held.resolve({});
  // The run is recorded, so its execution ends with a history write that takes real I/O.
  const runId = String(t.entries[0]?.runId);
  while ((await t.server.engine.runs.read(runId))?.status === "running") {
    await setImmediate();
  }
  await windDown();
  await vi.advanceTimersByTimeAsync(1000);
  await t.until(() => t.calls("flow") === 2);
  expect(t.calls("claim")).toBe(2);
});
